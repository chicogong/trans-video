/**
 * TTS 服务测试（离线，对 callTtsApi 打桩）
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
const config = require('../src/config');
const tts = require('../src/services/tts');

// ==================== 测试夹具 ====================

// 涉及真实 ffmpeg 合成与时长探测，给予较宽松的超时
const TEST_TIMEOUT = 60000;

// 桩函数写入音频的已知时长（秒）
const FAKE_DURATION = 0.5;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-tts-'));

/**
 * 用真实 ffmpeg 写出一段已知时长的静音 WAV
 *
 * @param {string} outPath - 输出路径
 * @param {number} durationSec - 时长（秒）
 * @returns {Promise<void>}
 */
function writeSilentWav(outPath, durationSec) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-f', 'lavfi',
      '-i', 'anullsrc=r=16000:cl=mono',
      '-t', String(durationSec),
      '-acodec', 'pcm_s16le',
      outPath,
    ];
    const ff = spawn(ffmpegPath, args);
    ff.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg silent wav failed with code ${code}`));
      }
    });
    ff.on('error', (err) => reject(err));
  });
}

// 全部用例结束后清理临时目录
test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ==================== 测试用例 ====================

test(
  'ttsSegments returns ordered segments with probed durations',
  { timeout: TEST_TIMEOUT },
  async (t) => {
    const workDir = fs.mkdtempSync(path.join(tmpDir, 'work-'));

    // 桩：写出一段已知时长的真实静音 WAV，供真实 probeDuration 探测
    t.mock.method(tts, 'callTtsApi', async (_text, _lang, _voiceId, outputPath) => {
      await writeSilentWav(outputPath, FAKE_DURATION);
    });

    const mtSegments = [
      { id: 1, start: 0, end: 2, src_text: 'hello', tgt_text: '你好' },
      { id: 2, start: 2, end: 5, src_text: 'world', tgt_text: '世界' },
      { id: 3, start: 5, end: 9, src_text: 'again', tgt_text: '再次' },
    ];

    const result = await tts.ttsSegments(mtSegments, 'zh', 'zh-female', workDir);

    // 顺序应与输入一致
    assert.deepEqual(
      result.segments.map((s) => s.id),
      [1, 2, 3]
    );

    // totalDurationSec 取最大 end
    assert.equal(result.totalDurationSec, 9);

    // 每段都有真实存在的音频文件与 ≈0.5s 的 tts_duration
    for (const seg of result.segments) {
      assert.ok(fs.existsSync(seg.audio_path), `audio file should exist: ${seg.audio_path}`);
      assert.equal(typeof seg.tts_duration, 'number');
      assert.ok(
        Math.abs(seg.tts_duration - FAKE_DURATION) <= 0.2,
        `tts_duration ${seg.tts_duration} should be ~${FAKE_DURATION}`
      );
    }

    // 原始片段字段应被保留
    assert.equal(result.segments[0].start, 0);
    assert.equal(result.segments[2].end, 9);
    assert.equal(result.segments[1].tgt_text, '世界');
  }
);

test(
  'ttsSegments bounds concurrency by config.minimax.concurrency',
  { timeout: TEST_TIMEOUT },
  async (t) => {
    const workDir = fs.mkdtempSync(path.join(tmpDir, 'work-conc-'));
    const limit = config.minimax.concurrency;

    let inFlight = 0;
    let observedMax = 0;

    // 桩：进入时计数，短暂等待后写出真实静音音频
    t.mock.method(tts, 'callTtsApi', async (_text, _lang, _voiceId, outputPath) => {
      inFlight += 1;
      if (inFlight > observedMax) {
        observedMax = inFlight;
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      await writeSilentWav(outputPath, FAKE_DURATION);
      inFlight -= 1;
    });

    // 片段数明显多于并发上限，确保能观察到饱和
    const mtSegments = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      start: i,
      end: i + 1,
      src_text: `s${i}`,
      tgt_text: `t${i}`,
    }));

    const result = await tts.ttsSegments(mtSegments, 'en', 'en-male', workDir);

    assert.equal(result.segments.length, 12);
    assert.deepEqual(
      result.segments.map((s) => s.id),
      mtSegments.map((s) => s.id)
    );
    assert.ok(
      observedMax <= limit,
      `observed concurrency ${observedMax} exceeded limit ${limit}`
    );
    assert.ok(observedMax > 1, 'expected parallel synthesis to occur');
  }
);

test('ttsSegments handles empty segment list', { timeout: TEST_TIMEOUT }, async (t) => {
  const workDir = fs.mkdtempSync(path.join(tmpDir, 'work-empty-'));

  t.mock.method(tts, 'callTtsApi', async (_text, _lang, _voiceId, outputPath) => {
    await writeSilentWav(outputPath, FAKE_DURATION);
  });

  const result = await tts.ttsSegments([], 'zh', 'zh-female', workDir);
  assert.deepEqual(result.segments, []);
  assert.equal(result.totalDurationSec, 0);
});

test(
  'ttsSegments passes empty tgt_text through to callTtsApi',
  { timeout: TEST_TIMEOUT },
  async (t) => {
    const workDir = fs.mkdtempSync(path.join(tmpDir, 'work-blank-'));
    const seenTexts = [];

    t.mock.method(tts, 'callTtsApi', async (text, _lang, _voiceId, outputPath) => {
      seenTexts.push(text);
      await writeSilentWav(outputPath, FAKE_DURATION);
    });

    const mtSegments = [
      { id: 1, start: 0, end: 1, src_text: 'hi', tgt_text: '' },
      { id: 2, start: 1, end: 2, src_text: 'there' }, // 缺失 tgt_text
    ];

    const result = await tts.ttsSegments(mtSegments, 'zh', 'zh-female', workDir);

    // 缺失或为空的 tgt_text 都应规整为空字符串
    assert.deepEqual(seenTexts, ['', '']);
    assert.equal(result.segments[0].tgt_text, '');
    assert.equal(result.segments[1].tgt_text, '');
  }
);
