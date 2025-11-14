const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const axios = require('axios');

/**
 * TTS 语音合成服务 - 对 segments 进行逐段语音合成
 *
 * @param {Array<{id, start, end, src_text, tgt_text}>} mtSegments - 翻译后的片段数组
 * @param {string} targetLang - 目标语言
 * @param {string} voiceId - 语音 ID
 * @param {string} workDir - 工作目录
 * @returns {Promise<{segments: Array<{id, start, end, tgt_text, audio_path, tts_duration}>, totalDurationSec: number}>}
 */
async function ttsSegments(mtSegments, targetLang, voiceId, workDir) {
  const results = [];
  let maxEnd = 0;

  for (let i = 0; i < mtSegments.length; i++) {
    const seg = mtSegments[i];
    const text = seg.tgt_text || '';
    const outPath = path.join(workDir, `tts_seg_${seg.id}.wav`);

    // 调用 TTS API 生成音频
    await callTtsApi(text, targetLang, voiceId, outPath);

    // 探测音频时长
    const duration = await probeDuration(outPath);

    results.push({
      id: seg.id,
      start: seg.start,
      end: seg.end,
      tgt_text: text,
      audio_path: outPath,
      tts_duration: duration,
    });

    // 记录最大结束时间
    if (seg.end > maxEnd) {
      maxEnd = seg.end;
    }
  }

  return {
    segments: results,
    totalDurationSec: maxEnd,
  };
}

/**
 * 调用 Minimax TTS API 生成语音
 * 文档：https://www.minimaxi.com/document/guides/speech-synthesis
 *
 * @param {string} text - 待合成的文本
 * @param {string} lang - 语言代码
 * @param {string} voiceId - 语音 ID
 * @param {string} outputPath - 输出音频文件路径
 * @returns {Promise<void>}
 */
async function callTtsApi(text, lang, voiceId, outputPath) {
  const apiKey = process.env.MINIMAX_API_KEY;
  const groupId = process.env.MINIMAX_GROUP_ID;

  if (!apiKey || !groupId) {
    throw new Error(
      'Missing Minimax credentials. ' +
      'Please set MINIMAX_API_KEY and MINIMAX_GROUP_ID environment variables.'
    );
  }

  if (!text || !text.trim()) {
    // 空文本，生成一段静音
    console.log('[TTS] Empty text, creating silent audio');
    await createSilentAudio(outputPath, 0.1); // 0.1秒静音
    return;
  }

  console.log(`[TTS] Synthesizing: "${text.substring(0, 50)}..."`);

  // Minimax TTS 语音映射
  // 参考文档选择合适的音色
  const voiceMapping = {
    'default_voice': 'male-qn-qingse',
    'zh-female': 'female-shaonv',
    'zh-male': 'male-qn-qingse',
    'en-female': 'female-yujie',
    'en-male': 'male-qn-jingying',
  };

  const selectedVoice = voiceMapping[voiceId] || 'male-qn-qingse';

  try {
    // 调用 Minimax TTS API
    const response = await axios.post(
      `https://api.minimax.chat/v1/text_to_speech?GroupId=${groupId}`,
      {
        text: text,
        model: 'speech-01',
        voice_id: selectedVoice,
        speed: 1.0,
        vol: 1.0,
        pitch: 0,
        audio_sample_rate: 16000, // 16kHz 采样率
        bitrate: 128000,
      },
      {
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        responseType: 'arraybuffer',
        timeout: 60000, // 60秒超时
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

/**
 * 使用 ffmpeg 将音频转换为 WAV 格式
 */
async function convertToWav(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i', inputPath,
      '-acodec', 'pcm_s16le',
      '-ar', '16000',
      '-ac', '1',
      outputPath,
    ];

    const ff = spawn(ffmpegPath, args);

    ff.stderr.on('data', (data) => {
      // ffmpeg 日志输出到 stderr
      // process.stderr.write(data);
    });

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

/**
 * 创建静音音频文件
 */
async function createSilentAudio(outputPath, durationSec) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-f', 'lavfi',
      '-i', `anullsrc=r=16000:cl=mono`,
      '-t', String(durationSec),
      '-acodec', 'pcm_s16le',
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

/**
 * 使用 ffprobe 探测音频文件时长
 *
 * @param {string} filePath - 音频文件路径
 * @returns {Promise<number>} - 时长（秒）
 */
function probeDuration(filePath) {
  return new Promise((resolve, reject) => {
    // 尝试找到 ffprobe（通常与 ffmpeg 在同一目录）
    const ffprobePath = ffmpegPath.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1');

    const args = [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ];

    const ff = spawn(ffprobePath, args);
    let output = '';

    ff.stdout.on('data', (data) => {
      output += data.toString();
    });

    ff.stderr.on('data', (data) => {
      // ffprobe 错误输出
      process.stderr.write(data);
    });

    ff.on('close', (code) => {
      if (code === 0) {
        const duration = parseFloat(output.trim());
        resolve(duration);
      } else {
        reject(new Error(`ffprobe failed with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`ffprobe spawn error: ${err.message}`));
    });
  });
}

module.exports = { ttsSegments };
