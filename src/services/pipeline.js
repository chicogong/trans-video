/**
 * 视频翻译配音核心流水线
 *
 * 完整流程（共 7 步）：
 * 1. 提取音频（audio_16k.wav）
 * 2. ASR 识别 => segments（带 start/end + src_text）
 * 3. 机器翻译 => segments（补充 tgt_text）
 * 4. TTS 合成 => 多个音频片段（tts_seg_X.wav）
 * 5. 时间轴合成 => 完整配音音轨（dubbed.wav）
 * 6. 音视频混流 => 输出视频（dubbed.mp4）
 * 7. 生成 SRT 字幕（subtitle_xx.srt）
 *
 * @author chico
 */

const path = require('path');
const config = require('../config');

// 以对象方式引入服务模块，便于测试时通过 mock.method 替换其方法。
// 注意：不要在 require 阶段解构出函数，否则 mock 将无法生效。
const ffmpeg = require('./ffmpeg');
const asr = require('./asr');
const mt = require('./mt');
const tts = require('./tts');
const srt = require('../utils/srt');

// ==================== 主要功能 ====================

/**
 * 运行视频翻译配音流水线
 *
 * @param {Object} params
 * @param {string} params.jobId - 任务 ID
 * @param {string} params.workDir - 工作目录
 * @param {string} params.inputVideoPath - 输入视频路径
 * @param {string} params.sourceLang - 源语言代码
 * @param {string} params.targetLang - 目标语言代码
 * @param {string} params.voiceId - TTS 语音 ID
 * @param {Function} [params.onProgress] - 进度回调，签名 ({step, totalSteps, label, percent})
 *
 * @returns {Promise<{textSrc: string, textTgt: string, dubbedWavPath: string,
 *   outputVideoPath: string, subtitlePath: string}>}
 * @throws {Error} - ASR 返回空片段或任一环节失败时抛出
 */
async function runTranslatePipeline({
  jobId,
  workDir,
  inputVideoPath,
  sourceLang,
  targetLang,
  voiceId,
  onProgress = () => {},
}) {
  const totalSteps = config.pipeline.totalSteps;

  /**
   * 上报某一步开始前的进度
   *
   * @param {number} step - 步骤序号（1..totalSteps）
   * @param {string} label - 步骤的简短人类可读描述
   */
  const reportProgress = (step, label) => {
    const percent = Math.round(((step - 1) / totalSteps) * 100);
    onProgress({ step, totalSteps, label, percent });
  };

  // ==================== Step 1: 提取音频 ====================

  reportProgress(1, 'Extracting audio');
  console.log(`[Job ${jobId}] Step 1/${totalSteps}: Extracting audio...`);

  // 提取音频（16kHz 单声道，供 ASR 使用）
  const audioPath = path.join(workDir, 'audio_16k.wav');
  await ffmpeg.extractAudio(inputVideoPath, audioPath);
  console.log(`[Job ${jobId}] Audio extracted: ${audioPath}`);

  // ==================== Step 2: ASR 识别 ====================

  reportProgress(2, `Running ASR (${sourceLang})`);
  console.log(`[Job ${jobId}] Step 2/${totalSteps}: Running ASR (${sourceLang})...`);

  // ASR 语音识别，返回带时间戳的 segments
  const asrResult = await asr.transcribe(audioPath, sourceLang);
  const segments = asrResult.segments; // [{id, start, end, text}, ...]

  if (!segments || segments.length === 0) {
    throw new Error('ASR returned empty segments');
  }
  console.log(`[Job ${jobId}] ASR completed: ${segments.length} segments`);

  // ==================== Step 3: 机器翻译 ====================

  reportProgress(3, `Translating (${sourceLang} -> ${targetLang})`);
  console.log(
    `[Job ${jobId}] Step 3/${totalSteps}: Translating (${sourceLang} -> ${targetLang})...`
  );

  // 机器翻译，对每个 segment 翻译
  const mtSegments = await mt.translateSegments(segments, sourceLang, targetLang);
  const textSrc = mtSegments.map((s) => s.src_text).join('\n');
  const textTgt = mtSegments.map((s) => s.tgt_text).join('\n');
  console.log(`[Job ${jobId}] Translation completed`);

  // ==================== Step 4: TTS 合成 ====================

  reportProgress(4, 'Synthesizing speech');
  console.log(`[Job ${jobId}] Step 4/${totalSteps}: Running TTS (${targetLang})...`);

  // TTS 语音合成，对每个 tgt_text 生成音频片段
  const ttsResult = await tts.ttsSegments(mtSegments, targetLang, voiceId, workDir);
  console.log(`[Job ${jobId}] TTS completed: ${ttsResult.segments.length} audio segments`);

  // ==================== Step 5: 时间轴合成 ====================

  reportProgress(5, 'Building timeline');
  console.log(`[Job ${jobId}] Step 5/${totalSteps}: Building timeline...`);

  // 按时间轴合成完整配音音轨
  const dubbedWavPath = path.join(workDir, 'dubbed.wav');
  await ffmpeg.buildTimeline(ttsResult.segments, ttsResult.totalDurationSec, dubbedWavPath);
  console.log(`[Job ${jobId}] Timeline built: ${dubbedWavPath}`);

  // ==================== Step 6: 音视频混流 ====================

  reportProgress(6, 'Muxing video');
  console.log(`[Job ${jobId}] Step 6/${totalSteps}: Muxing video with dubbed audio...`);

  // 将配音音轨与原视频画面混流输出
  const outputVideoPath = path.join(workDir, 'dubbed.mp4');
  await ffmpeg.muxVideo(inputVideoPath, dubbedWavPath, outputVideoPath);
  console.log(`[Job ${jobId}] Video muxed: ${outputVideoPath}`);

  // ==================== Step 7: 生成字幕 ====================

  reportProgress(7, 'Generating subtitle');
  console.log(`[Job ${jobId}] Step 7/${totalSteps}: Generating SRT subtitle...`);

  // 生成 SRT 字幕文件（使用目标语言文本）
  const subtitlePath = path.join(workDir, `subtitle_${targetLang}.srt`);
  await srt.generateSrtFromSegments(mtSegments, subtitlePath);
  console.log(`[Job ${jobId}] Subtitle generated: ${subtitlePath}`);

  console.log(`[Job ${jobId}] Pipeline completed successfully!`);

  return {
    textSrc,
    textTgt,
    dubbedWavPath,
    outputVideoPath,
    subtitlePath,
  };
}

// ==================== 导出 ====================

module.exports = { runTranslatePipeline };
