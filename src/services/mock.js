/**
 * Mock 服务实现
 *
 * 当 config.mockServices 为 true 时，asr / mt / tts 三个服务改用本模块的实现，
 * 跳过对腾讯云、大模型、Minimax 的真实网络调用。
 * 流水线中的 ffmpeg 处理（提音频 / 合成音轨 / 混流 / 字幕）仍真实执行，
 * 因此最终仍会产出真实的视频、音频与字幕文件，便于离线开发、演示与端到端测试。
 *
 * @author chico
 */

const path = require('path');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const config = require('../config');
const { probeDuration } = require('./ffmpeg');

// ==================== 常量定义 ====================

// 模拟 ASR 识别出的占位文本，按片段顺序循环取用
const MOCK_SENTENCES = [
  '欢迎使用 Trans-Video 视频翻译配音服务。',
  '这是一段用于演示的占位语音文本。',
  '当前运行在 Mock 模式，不会调用真实的外部接口。',
  '语音识别、机器翻译与配音均为本地模拟。',
  '整条流水线依然会产出真实的视频与字幕文件。',
];

// 每个模拟片段的目标时长（秒），用于决定片段数量
const SECONDS_PER_SEGMENT = 4;

// ==================== 辅助函数 ====================

/**
 * 用 ffmpeg 生成一段静音 WAV（不依赖任何外部 TTS 服务）
 *
 * @param {string} outputPath - 输出音频路径
 * @param {number} durationSec - 静音时长（秒）
 * @returns {Promise<void>}
 */
function makeSilentWav(outputPath, durationSec) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-f', 'lavfi',
      '-i', `anullsrc=r=${config.minimax.sampleRate}:cl=mono`,
      '-t', String(durationSec),
      '-acodec', config.ffmpeg.audio.codec,
      outputPath,
    ];

    const ff = spawn(ffmpegPath, args);

    ff.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`[Mock] silent audio creation failed with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`[Mock] ffmpeg spawn error: ${err.message}`));
    });
  });
}

// ==================== Mock 服务实现 ====================

/**
 * 模拟 ASR：探测音频真实时长，均分为若干带时间戳的片段
 *
 * @param {string} audioPath - 音频文件路径
 * @param {string} sourceLang - 源语言代码（仅用于日志）
 * @returns {Promise<{segments: Array<{id, start, end, text}>}>}
 */
async function mockTranscribe(audioPath, sourceLang) {
  const duration = await probeDuration(audioPath);
  const count = Math.max(1, Math.min(6, Math.round(duration / SECONDS_PER_SEGMENT)));
  const segLen = duration / count;

  const segments = [];
  for (let i = 0; i < count; i++) {
    segments.push({
      id: i + 1,
      start: Number((i * segLen).toFixed(3)),
      end: Number(((i + 1) * segLen).toFixed(3)),
      text: MOCK_SENTENCES[i % MOCK_SENTENCES.length],
    });
  }

  console.log(
    `[Mock][ASR] ${sourceLang}: ${count} segment(s) from ${duration.toFixed(2)}s audio`
  );
  return { segments };
}

/**
 * 模拟翻译：在源文本前加上目标语言标记
 *
 * @param {Array<{id, start, end, text}>} segments - ASR 片段数组
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<Array<{id, start, end, src_text, tgt_text}>>}
 */
async function mockTranslateSegments(segments, sourceLang, targetLang) {
  console.log(`[Mock][MT] ${sourceLang} -> ${targetLang}: ${segments.length} segment(s)`);
  return segments.map((seg, i) => {
    const srcText = seg.text || seg.src_text || '';
    return {
      id: seg.id ?? i + 1,
      start: seg.start,
      end: seg.end,
      src_text: srcText,
      tgt_text: srcText ? `[${targetLang}] ${srcText}` : '',
    };
  });
}

/**
 * 模拟 TTS：为每个片段生成一段静音音频（时长与片段对齐）
 *
 * @param {Array<{id, start, end, tgt_text}>} mtSegments - 翻译后的片段数组
 * @param {string} targetLang - 目标语言（仅用于日志）
 * @param {string} voiceId - 语音 ID（仅用于日志）
 * @param {string} workDir - 工作目录
 * @returns {Promise<{segments: Array, totalDurationSec: number}>}
 */
async function mockTtsSegments(mtSegments, targetLang, voiceId, workDir) {
  const segments = mtSegments || [];
  console.log(
    `[Mock][TTS] ${targetLang}/${voiceId}: synthesizing ${segments.length} segment(s)`
  );

  const results = [];
  let maxEnd = 0;

  for (const seg of segments) {
    const outPath = path.join(workDir, `tts_seg_${seg.id}.wav`);
    const durationSec = Math.max(0.5, (seg.end || 0) - (seg.start || 0));

    await makeSilentWav(outPath, durationSec);
    const ttsDuration = await probeDuration(outPath);

    results.push({
      id: seg.id,
      start: seg.start,
      end: seg.end,
      tgt_text: seg.tgt_text || '',
      audio_path: outPath,
      tts_duration: ttsDuration,
    });

    if (seg.end > maxEnd) {
      maxEnd = seg.end;
    }
  }

  return { segments: results, totalDurationSec: maxEnd };
}

// ==================== 导出 ====================

module.exports = { mockTranscribe, mockTranslateSegments, mockTtsSegments };
