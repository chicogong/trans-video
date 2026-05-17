/**
 * pipeline 单元测试
 *
 * 通过 mock.method 替换 asr / mt / tts / ffmpeg 的方法，离线运行流水线；
 * srt.generateSrtFromSegments 真实执行（仅写本地文件）。
 *
 * 校验：onProgress 被调用 7 次且 step 1..7 递增；返回值字段齐全。
 *
 * @author chico
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 引入与 pipeline 内部相同的模块实例（Node 按绝对路径缓存模块）
const asr = require('../src/services/asr');
const mt = require('../src/services/mt');
const tts = require('../src/services/tts');
const ffmpeg = require('../src/services/ffmpeg');
const pipeline = require('../src/services/pipeline');

// ==================== 辅助函数 ====================

/**
 * 创建一个临时工作目录
 *
 * @returns {string} - 临时目录绝对路径
 */
function makeTempWorkDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-test-'));
}

// ==================== 测试用例 ====================

test('runTranslatePipeline 完整跑通并按序上报 7 步进度', async (t) => {
  const workDir = makeTempWorkDir();

  // ==================== 准备 mock ====================

  // ASR：返回至少 1 个 segment
  t.mock.method(asr, 'transcribe', async () => ({
    segments: [
      { id: 1, start: 0, end: 2.5, text: '你好世界' },
      { id: 2, start: 2.5, end: 5, text: '这是测试' },
    ],
  }));

  // MT：补充 src_text / tgt_text
  t.mock.method(mt, 'translateSegments', async (segments) =>
    segments.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      src_text: s.text,
      tgt_text: `[en] ${s.text}`,
    }))
  );

  // TTS：为每个片段产出一个伪音频路径
  t.mock.method(tts, 'ttsSegments', async (mtSegments, targetLang, voiceId, dir) => ({
    segments: mtSegments.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      tgt_text: s.tgt_text,
      audio_path: path.join(dir, `tts_seg_${s.id}.wav`),
      tts_duration: s.end - s.start,
    })),
    totalDurationSec: 5,
  }));

  // ffmpeg：全部替换为 no-op
  t.mock.method(ffmpeg, 'extractAudio', async () => {});
  t.mock.method(ffmpeg, 'buildTimeline', async () => {});
  t.mock.method(ffmpeg, 'muxVideo', async () => {});

  // onProgress 间谍
  const progressCalls = [];
  const onProgress = (p) => progressCalls.push(p);

  try {
    // ==================== 运行流水线 ====================

    const result = await pipeline.runTranslatePipeline({
      jobId: 'test-job',
      workDir,
      inputVideoPath: path.join(workDir, 'input.mp4'),
      sourceLang: 'zh',
      targetLang: 'en',
      voiceId: 'default_voice',
      onProgress,
    });

    // ==================== 断言进度 ====================

    assert.equal(progressCalls.length, 7, 'onProgress should be called 7 times');

    progressCalls.forEach((call, idx) => {
      assert.equal(call.step, idx + 1, `step should be ${idx + 1}`);
      assert.equal(call.totalSteps, 7);
      assert.equal(typeof call.label, 'string');
      assert.ok(call.label.length > 0, 'label should be non-empty');
      assert.equal(call.percent, Math.round((idx / 7) * 100));
    });

    // step 严格递增
    for (let i = 1; i < progressCalls.length; i++) {
      assert.ok(progressCalls[i].step > progressCalls[i - 1].step, 'step should ascend');
    }

    // ==================== 断言返回值 ====================

    assert.equal(typeof result.textSrc, 'string');
    assert.equal(typeof result.textTgt, 'string');
    assert.ok(result.textSrc.includes('你好世界'));
    assert.ok(result.textTgt.includes('[en]'));
    assert.equal(result.outputVideoPath, path.join(workDir, 'dubbed.mp4'));
    assert.equal(result.dubbedWavPath, path.join(workDir, 'dubbed.wav'));
    assert.equal(result.subtitlePath, path.join(workDir, 'subtitle_en.srt'));

    // 字幕由真实的 srt 工具生成，应已写入磁盘
    assert.ok(fs.existsSync(result.subtitlePath), 'subtitle file should be written');
    const srtContent = fs.readFileSync(result.subtitlePath, 'utf8');
    assert.ok(srtContent.includes('[en] 你好世界'), 'srt should contain translated text');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('runTranslatePipeline 在 ASR 返回空片段时抛出错误', async (t) => {
  const workDir = makeTempWorkDir();

  t.mock.method(ffmpeg, 'extractAudio', async () => {});
  t.mock.method(asr, 'transcribe', async () => ({ segments: [] }));

  try {
    await assert.rejects(
      pipeline.runTranslatePipeline({
        jobId: 'empty-job',
        workDir,
        inputVideoPath: path.join(workDir, 'input.mp4'),
        sourceLang: 'zh',
        targetLang: 'en',
        voiceId: 'default_voice',
      }),
      /ASR returned empty segments/
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
