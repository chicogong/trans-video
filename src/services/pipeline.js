const path = require('path');
const fs = require('fs');
const { extractAudio, buildTimeline, muxVideo } = require('./ffmpeg');
const { transcribe } = require('./asr');
const { translateSegments } = require('./mt');
const { ttsSegments } = require('./tts');
const { generateSrtFromSegments } = require('../utils/srt');

/**
 * 视频翻译配音核心流水线
 *
 * 完整流程：
 * 1. 提取音频（audio_16k.wav）
 * 2. ASR 识别 => segments（带 start/end + src_text）
 * 3. 机器翻译 => segments（补充 tgt_text）
 * 4. TTS 合成 => 多个音频片段（seg_X.wav）
 * 5. 时间轴合成 => 完整配音音轨（dubbed.wav）
 * 6. 音视频混流 => 输出视频（dubbed.mp4）
 * 7. 生成 SRT 字幕（subtitle_xx.srt）
 *
 * @param {Object} params
 * @param {string} params.jobId - 任务 ID
 * @param {string} params.workDir - 工作目录
 * @param {string} params.inputVideoPath - 输入视频路径
 * @param {string} params.sourceLang - 源语言代码
 * @param {string} params.targetLang - 目标语言代码
 * @param {string} params.voiceId - TTS 语音 ID
 *
 * @returns {Promise<{textSrc: string, textTgt: string, dubbedWavPath: string, outputVideoPath: string, subtitlePath: string}>}
 */
async function runTranslatePipeline({
  jobId,
  workDir,
  inputVideoPath,
  sourceLang,
  targetLang,
  voiceId
}) {
  console.log(`[Job ${jobId}] Step 1/7: Extracting audio...`);

  // 1. 提取音频（16kHz 单声道，供 ASR 使用）
  const audioPath = path.join(workDir, 'audio_16k.wav');
  await extractAudio(inputVideoPath, audioPath);
  console.log(`[Job ${jobId}] Audio extracted: ${audioPath}`);

  console.log(`[Job ${jobId}] Step 2/7: Running ASR (${sourceLang})...`);

  // 2. ASR 语音识别，返回带时间戳的 segments
  const asrResult = await transcribe(audioPath, sourceLang);
  const segments = asrResult.segments; // [{id, start, end, text}, ...]

  if (!segments || segments.length === 0) {
    throw new Error('ASR returned empty segments');
  }
  console.log(`[Job ${jobId}] ASR completed: ${segments.length} segments`);

  console.log(`[Job ${jobId}] Step 3/7: Translating (${sourceLang} -> ${targetLang})...`);

  // 3. 机器翻译，对每个 segment 翻译
  const mtSegments = await translateSegments(segments, sourceLang, targetLang);
  const textSrc = mtSegments.map(s => s.src_text).join('\n');
  const textTgt = mtSegments.map(s => s.tgt_text).join('\n');
  console.log(`[Job ${jobId}] Translation completed`);

  console.log(`[Job ${jobId}] Step 4/7: Running TTS (${targetLang})...`);

  // 4. TTS 语音合成，对每个 tgt_text 生成音频片段
  const ttsResult = await ttsSegments(mtSegments, targetLang, voiceId, workDir);
  // ttsResult: { segments: [{id, start, end, audio_path, tts_duration, tgt_text}], totalDurationSec }
  console.log(`[Job ${jobId}] TTS completed: ${ttsResult.segments.length} audio segments`);

  console.log(`[Job ${jobId}] Step 5/7: Building timeline...`);

  // 5. 按时间轴合成完整配音音轨
  const dubbedWavPath = path.join(workDir, 'dubbed.wav');
  await buildTimeline(ttsResult.segments, ttsResult.totalDurationSec, dubbedWavPath);
  console.log(`[Job ${jobId}] Timeline built: ${dubbedWavPath}`);

  console.log(`[Job ${jobId}] Step 6/7: Muxing video with dubbed audio...`);

  // 6. 将配音音轨与原视频画面混流输出
  const outputVideoPath = path.join(workDir, 'dubbed.mp4');
  await muxVideo(inputVideoPath, dubbedWavPath, outputVideoPath);
  console.log(`[Job ${jobId}] Video muxed: ${outputVideoPath}`);

  console.log(`[Job ${jobId}] Step 7/7: Generating SRT subtitle...`);

  // 7. 生成 SRT 字幕文件（使用目标语言文本）
  const subtitlePath = path.join(workDir, `subtitle_${targetLang}.srt`);
  await generateSrtFromSegments(mtSegments, subtitlePath);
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

module.exports = { runTranslatePipeline };
