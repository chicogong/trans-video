/**
 * ffmpeg 服务集成测试（使用真实 ffmpeg 二进制，完全离线）
 *
 * @author chico
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { extractAudio, buildTimeline, muxVideo, probeDuration } = require('../src/services/ffmpeg');

// ==================== 测试夹具 ====================

// ffmpeg 操作较慢，所有用例给予较宽松的超时
const TEST_TIMEOUT = 60000;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-ffmpeg-'));
const testVideoPath = path.join(tmpDir, 'sample.mp4');

/**
 * 直接运行 ffmpeg（仅供测试夹具生成素材使用）
 *
 * @param {string[]} args - ffmpeg 参数
 * @returns {Promise<void>}
 */
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, args);
    let stderr = '';
    ff.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    ff.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
      }
    });
    ff.on('error', (err) => reject(err));
  });
}

/**
 * 生成一段指定时长、指定频率的 WAV 正弦波
 *
 * @param {string} outPath - 输出路径
 * @param {number} durationSec - 时长（秒）
 * @param {number} freq - 频率（Hz）
 * @returns {Promise<void>}
 */
function makeSineWav(outPath, durationSec, freq) {
  return runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', `sine=frequency=${freq}:duration=${durationSec}`,
    '-ar', '16000',
    '-ac', '1',
    '-acodec', 'pcm_s16le',
    outPath,
  ]);
}

// 在所有用例前生成一段约 2 秒的测试视频（testsrc + sine）
test.before(async () => {
  await runFfmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', 'testsrc=duration=2:size=320x240:rate=25',
    '-f', 'lavfi',
    '-i', 'sine=frequency=440:duration=2',
    '-pix_fmt', 'yuv420p',
    '-c:v', 'libx264',
    '-c:a', 'aac',
    '-shortest',
    testVideoPath,
  ]);
});

// 全部用例结束后清理临时目录
test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ==================== 测试用例 ====================

test('extractAudio produces a non-empty wav', { timeout: TEST_TIMEOUT }, async () => {
  const wavPath = path.join(tmpDir, 'extracted.wav');
  await extractAudio(testVideoPath, wavPath);

  assert.ok(fs.existsSync(wavPath), 'extracted wav should exist');
  assert.ok(fs.statSync(wavPath).size > 0, 'extracted wav should be non-empty');
});

test('probeDuration returns ~2s for the test video', { timeout: TEST_TIMEOUT }, async () => {
  const duration = await probeDuration(testVideoPath);
  assert.ok(Math.abs(duration - 2) <= 0.5, `expected ~2s, got ${duration}`);
});

test('probeDuration returns ~2s for extracted audio', { timeout: TEST_TIMEOUT }, async () => {
  const wavPath = path.join(tmpDir, 'extracted-for-probe.wav');
  await extractAudio(testVideoPath, wavPath);

  const duration = await probeDuration(wavPath);
  assert.ok(Math.abs(duration - 2) <= 0.5, `expected ~2s, got ${duration}`);
});

test('probeDuration throws on a non-media file', { timeout: TEST_TIMEOUT }, async () => {
  const bogusPath = path.join(tmpDir, 'not-media.txt');
  fs.writeFileSync(bogusPath, 'this is not a media file');

  await assert.rejects(probeDuration(bogusPath), /duration/i);
});

test('buildTimeline mixes two segments with offsets', { timeout: TEST_TIMEOUT }, async () => {
  const segA = path.join(tmpDir, 'seg-a.wav');
  const segB = path.join(tmpDir, 'seg-b.wav');
  await makeSineWav(segA, 1, 440);
  await makeSineWav(segB, 1, 880);

  const ttsSegments = [
    { id: 1, start: 0, end: 1, audio_path: segA, tts_duration: 1, tgt_text: 'a' },
    { id: 2, start: 2, end: 3, audio_path: segB, tts_duration: 1, tgt_text: 'b' },
  ];
  const totalDurationSec = 3;
  const outPath = path.join(tmpDir, 'timeline.wav');

  await buildTimeline(ttsSegments, totalDurationSec, outPath);

  assert.ok(fs.existsSync(outPath), 'timeline wav should exist');
  assert.ok(fs.statSync(outPath).size > 0, 'timeline wav should be non-empty');

  // buildTimeline 内部按 totalDurationSec + 1 截断，因此预期约 4 秒
  const duration = await probeDuration(outPath);
  assert.ok(duration > 2.5, `timeline duration ${duration} seems too short`);
  assert.ok(duration <= 5, `timeline duration ${duration} seems too long`);
});

test('buildTimeline throws on empty segments', { timeout: TEST_TIMEOUT }, async () => {
  await assert.rejects(
    buildTimeline([], 3, path.join(tmpDir, 'empty-timeline.wav')),
    /No TTS segments/
  );
});

test('muxVideo produces a non-empty mp4', { timeout: TEST_TIMEOUT }, async () => {
  const dubbedWav = path.join(tmpDir, 'dubbed.wav');
  await makeSineWav(dubbedWav, 2, 330);

  const outPath = path.join(tmpDir, 'muxed.mp4');
  await muxVideo(testVideoPath, dubbedWav, outPath);

  assert.ok(fs.existsSync(outPath), 'muxed mp4 should exist');
  assert.ok(fs.statSync(outPath).size > 0, 'muxed mp4 should be non-empty');
});
