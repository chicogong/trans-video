const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

/**
 * 执行 ffmpeg 命令的通用函数
 * @param {string[]} args - ffmpeg 参数数组
 * @returns {Promise<void>}
 */
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, args);

    // 输出 stderr（ffmpeg 的日志）
    ff.stderr.on('data', (data) => {
      process.stderr.write(data);
    });

    ff.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg process exited with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`ffmpeg spawn error: ${err.message}`));
    });
  });
}

/**
 * 从视频中提取音频（16kHz 单声道 WAV）
 * 用于后续的 ASR 识别
 *
 * @param {string} inputVideoPath - 输入视频路径
 * @param {string} outputWavPath - 输出 WAV 音频路径
 * @returns {Promise<void>}
 */
async function extractAudio(inputVideoPath, outputWavPath) {
  const args = [
    '-y',                      // 覆盖已存在的文件
    '-i', inputVideoPath,      // 输入视频
    '-vn',                     // 不处理视频流
    '-acodec', 'pcm_s16le',    // PCM 16-bit 编码
    '-ar', '16000',            // 采样率 16kHz
    '-ac', '1',                // 单声道
    outputWavPath
  ];

  await runFfmpeg(args);
}

/**
 * 按时间轴合成多段音频
 * 使用 adelay + amix 将多个 TTS 生成的音频片段按时间戳合成为一条完整音轨
 *
 * @param {Array<{id, start, end, audio_path, tts_duration, tgt_text}>} ttsSegments - TTS 生成的音频片段信息
 * @param {number} totalDurationSec - 总时长（秒）
 * @param {string} outputWavPath - 输出音频路径
 * @returns {Promise<void>}
 */
async function buildTimeline(ttsSegments, totalDurationSec, outputWavPath) {
  if (!ttsSegments || ttsSegments.length === 0) {
    throw new Error('No TTS segments to build timeline');
  }

  const inputs = [];
  const filterParts = [];
  const mixInputs = [];

  // 为每个音频片段构建 adelay 滤镜
  ttsSegments.forEach((seg, idx) => {
    inputs.push('-i', seg.audio_path); // 添加输入文件

    // 计算延迟时间（毫秒）
    const delayMs = Math.round(seg.start * 1000);
    const labelIn = `${idx}:a`;
    const labelOut = `a${idx}`;

    // 添加延迟滤镜
    filterParts.push(
      `[${labelIn}]adelay=${delayMs}|${delayMs}[${labelOut}]`
    );
    mixInputs.push(`[${labelOut}]`);
  });

  // 混合所有延迟后的音频
  const amixFilter = `${mixInputs.join('')}amix=inputs=${ttsSegments.length}:normalize=0[aout]`;
  const filterComplex = [...filterParts, amixFilter].join(';');

  const args = [
    '-y',
    ...inputs,                         // 所有输入文件
    '-filter_complex', filterComplex,  // 复杂滤镜链
    '-map', '[aout]',                  // 映射输出
    '-t', String(totalDurationSec + 1), // 设置时长（稍微多1秒确保完整）
    '-ac', '1',                        // 单声道输出
    outputWavPath
  ];

  await runFfmpeg(args);
}

/**
 * 将新音频与原视频画面混流输出新视频
 * 保持原视频画面，替换音轨
 *
 * @param {string} inputVideoPath - 原视频路径
 * @param {string} dubbedWavPath - 新音轨路径
 * @param {string} outputVideoPath - 输出视频路径
 * @returns {Promise<void>}
 */
async function muxVideo(inputVideoPath, dubbedWavPath, outputVideoPath) {
  const args = [
    '-y',
    '-i', inputVideoPath,      // 输入：原视频（取视频流）
    '-i', dubbedWavPath,       // 输入：新音频
    '-map', '0:v:0',           // 映射第一个输入的视频流
    '-map', '1:a:0',           // 映射第二个输入的音频流
    '-c:v', 'copy',            // 视频流直接复制（不重新编码）
    '-c:a', 'aac',             // 音频编码为 AAC
    '-shortest',               // 以最短的流为准
    outputVideoPath
  ];

  await runFfmpeg(args);
}

module.exports = {
  extractAudio,
  buildTimeline,
  muxVideo,
};
