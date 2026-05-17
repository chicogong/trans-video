/**
 * Mock 模式端到端测试
 *
 * 在 config.mockServices = true 下跑完整的 7 步流水线：
 * 真实 ffmpeg 处理 + 本地模拟的 ASR / MT / TTS，
 * 验证在没有任何真实 API 密钥时也能离线产出视频 / 音频 / 字幕。
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

const config = require('../src/config');

// ==================== 辅助函数 ====================

/**
 * 用 ffmpeg lavfi 生成一段带音轨的测试视频
 */
function makeTestVideo(outPath, durationSec) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc=size=320x240:rate=15:d=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
      outPath,
    ];
    const ff = spawn(ffmpegPath, args);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    ff.on('error', reject);
  });
}

// ==================== 测试 ====================

let tmpDir;

before(() => {
  config.mockServices = true;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-mock-'));
});

after(() => {
  config.mockServices = false;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('mock 模式下流水线离线跑通并产出真实文件', async () => {
  const videoPath = path.join(tmpDir, 'input.mp4');
  await makeTestVideo(videoPath, 8);

  const { runTranslatePipeline } = require('../src/services/pipeline');
  const steps = [];

  const result = await runTranslatePipeline({
    jobId: 'mock-e2e',
    workDir: tmpDir,
    inputVideoPath: videoPath,
    sourceLang: 'zh',
    targetLang: 'en',
    voiceId: 'en-female',
    onProgress: (p) => steps.push(p.step),
  });

  // 进度回调按序上报 7 步
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7]);

  // mock ASR 应产出多个带时间戳的片段
  const srcLines = result.textSrc.split('\n').filter(Boolean);
  assert.ok(srcLines.length >= 2, 'mock ASR 应产出多个片段');

  // mock MT 译文应带 [en] 标记
  const tgtLines = result.textTgt.split('\n').filter(Boolean);
  assert.equal(tgtLines.length, srcLines.length);
  assert.ok(
    tgtLines.every((l) => l.startsWith('[en] ')),
    'mock MT 译文应带目标语言标记'
  );

  // 真实产物：视频 / 音轨 / 字幕
  assert.ok(fs.statSync(result.outputVideoPath).size > 0, '产出视频应非空');
  assert.ok(fs.statSync(result.dubbedWavPath).size > 0, '产出音轨应非空');
  const srt = fs.readFileSync(result.subtitlePath, 'utf8');
  assert.ok(srt.includes('-->'), 'SRT 应包含时间轴');
});
