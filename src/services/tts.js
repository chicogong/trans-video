/**
 * Minimax TTS 语音合成服务
 *
 * 对翻译后的 segments 逐段进行语音合成，并以受限并发并行执行。
 * 时长探测复用 ffmpeg 服务（无需 ffprobe）。
 *
 * 文档：https://www.minimaxi.com/document/guides/speech-synthesis
 *
 * @author chico
 */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const axios = require('axios');
const config = require('../config');
const { mapWithConcurrency } = require('../utils/concurrency');
const { probeDuration } = require('./ffmpeg');

// ==================== 静音音频 ====================

/**
 * 创建一段静音音频文件
 *
 * @param {string} outputPath - 输出音频文件路径
 * @param {number} durationSec - 静音时长（秒）
 * @returns {Promise<void>}
 */
function createSilentAudio(outputPath, durationSec) {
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
        reject(new Error(`ffmpeg silent audio creation failed with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`ffmpeg spawn error: ${err.message}`));
    });
  });
}

// ==================== 音频格式转换 ====================

/**
 * 使用 ffmpeg 将音频转换为 WAV 格式
 *
 * @param {string} inputPath - 输入音频路径（Minimax 返回 MP3）
 * @param {string} outputPath - 输出 WAV 路径
 * @returns {Promise<void>}
 */
function convertToWav(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i', inputPath,
      '-acodec', config.ffmpeg.audio.codec,
      '-ar', String(config.minimax.sampleRate),
      '-ac', String(config.ffmpeg.audio.channels),
      outputPath,
    ];

    const ff = spawn(ffmpegPath, args);

    ff.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg conversion failed with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`ffmpeg spawn error: ${err.message}`));
    });
  });
}

// ==================== TTS API 调用 ====================

/**
 * 调用 Minimax TTS API 生成语音
 *
 * 空文本会生成一段极短静音；正常文本会请求 Minimax 接口，
 * 并将返回的 MP3 转换为 WAV 写入 outputPath。
 *
 * @param {string} text - 待合成的文本
 * @param {string} lang - 语言代码
 * @param {string} voiceId - 语音 ID
 * @param {string} outputPath - 输出音频文件路径（WAV）
 * @returns {Promise<void>}
 * @throws {Error} - 缺少凭证或 API 调用失败时抛出
 */
async function callTtsApi(text, lang, voiceId, outputPath) {
  const { apiKey, groupId, endpoint, model, sampleRate, bitrate, timeout, voices, defaultVoice } =
    config.minimax;

  if (!apiKey || !groupId) {
    throw new Error(
      'Missing Minimax credentials. ' +
        'Please set MINIMAX_API_KEY and MINIMAX_GROUP_ID environment variables.'
    );
  }

  if (!text || !text.trim()) {
    // 空文本，生成一段静音
    console.log('[TTS] Empty text, creating silent audio');
    await createSilentAudio(outputPath, 0.1); // 0.1 秒静音
    return;
  }

  console.log(`[TTS] Synthesizing: "${text.substring(0, 50)}..."`);

  // 选择音色，未命中映射时回退到默认音色
  const selectedVoice = voices[voiceId] || defaultVoice;

  try {
    // 调用 Minimax TTS API
    const response = await axios.post(
      `${endpoint}/text_to_speech?GroupId=${groupId}`,
      {
        text: text,
        model: model,
        voice_id: selectedVoice,
        speed: 1.0,
        vol: 1.0,
        pitch: 0,
        audio_sample_rate: sampleRate,
        bitrate: bitrate,
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        responseType: 'arraybuffer',
        timeout: timeout,
      }
    );

    // 保存音频文件（Minimax 返回的是 MP3 格式）
    const mp3Path = outputPath.replace('.wav', '.mp3');
    fs.writeFileSync(mp3Path, response.data);

    // 使用 ffmpeg 转换为 WAV 格式
    await convertToWav(mp3Path, outputPath);

    // 删除临时 MP3 文件
    if (fs.existsSync(mp3Path)) {
      fs.unlinkSync(mp3Path);
    }

    console.log(`[TTS] Audio saved: ${outputPath}`);
  } catch (error) {
    console.error('[TTS] Minimax API call failed:', error.message);

    if (error.response) {
      console.error('[TTS] API error details:', error.response.data);
    }

    throw new Error(`Minimax TTS failed: ${error.message}`);
  }
}

// ==================== 逐段语音合成 ====================

/**
 * TTS 语音合成服务 - 对 segments 进行并行逐段语音合成
 *
 * 以 config.minimax.concurrency 为上限并行合成各片段，结果保持输入顺序。
 *
 * @param {Array<{id, start, end, src_text, tgt_text}>} mtSegments - 翻译后的片段数组
 * @param {string} targetLang - 目标语言
 * @param {string} voiceId - 语音 ID
 * @param {string} workDir - 工作目录
 * @returns {Promise<{segments: Array<{id, start, end, tgt_text, audio_path, tts_duration}>, totalDurationSec: number}>}
 */
async function ttsSegments(mtSegments, targetLang, voiceId, workDir) {
  // Mock 模式：跳过 Minimax 调用，用静音音频代替合成结果
  if (config.mockServices) {
    return require('./mock').mockTtsSegments(mtSegments, targetLang, voiceId, workDir);
  }

  const segments = mtSegments || [];
  const concurrency = config.minimax.concurrency;

  console.log(
    `[TTS] Synthesizing ${segments.length} segment(s) with concurrency ${concurrency}`
  );

  // 受限并发并行合成；mapWithConcurrency 保证结果与输入顺序一致
  const results = await mapWithConcurrency(segments, concurrency, async (seg) => {
    const text = seg.tgt_text || '';
    const outPath = path.join(workDir, `tts_seg_${seg.id}.wav`);

    // 通过 module.exports 调用以便测试可对 callTtsApi 打桩
    await module.exports.callTtsApi(text, targetLang, voiceId, outPath);

    // 探测合成音频的真实时长
    const duration = await probeDuration(outPath);

    return {
      id: seg.id,
      start: seg.start,
      end: seg.end,
      tgt_text: text,
      audio_path: outPath,
      tts_duration: duration,
    };
  });

  // 总时长取所有片段 end 的最大值
  let maxEnd = 0;
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].end > maxEnd) {
      maxEnd = segments[i].end;
    }
  }

  return {
    segments: results,
    totalDurationSec: maxEnd,
  };
}

// ==================== 导出 ====================

module.exports = {
  ttsSegments,
  callTtsApi,
  createSilentAudio,
};
