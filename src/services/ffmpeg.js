/**
 * 音视频处理服务
 *
 * 基于 ffmpeg-static 提供的 ffmpeg 二进制实现音频提取、时间轴合成、
 * 音视频混流以及时长探测。
 *
 * 注意：ffmpeg-static 只提供 ffmpeg 二进制，不包含 ffprobe，
 * 因此时长探测改用 ffmpeg 输出到 null 并解析其 stderr 的 Duration 行。
 *
 * @author chico
 */

const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const config = require('../config');

// ==================== 通用执行 ====================

/**
 * 执行 ffmpeg 命令并收集 stderr
 *
 * @param {string[]} args - ffmpeg 参数数组
 * @param {Object} [options] - 选项
 * @param {boolean} [options.pipeStderr=true] - 是否将 stderr 透传到当前进程
 * @returns {Promise<{stderr: string}>} - 解析后包含完整 stderr 文本
 * @throws {Error} - ffmpeg 退出码非 0 或进程无法启动时抛出
 */
function runFfmpeg(args, options) {
  const opts = options || {};
  const pipeStderr = opts.pipeStderr !== false;

  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, args);
    let stderr = '';

    // 收集 stderr（ffmpeg 的日志均输出到 stderr）
    ff.stderr.on('data', (data) => {
      stderr += data.toString();
      if (pipeStderr) {
        process.stderr.write(data);
      }
    });

    ff.on('close', (code) => {
      if (code === 0) {
        resolve({ stderr: stderr });
      } else {
        reject(new Error(`ffmpeg process exited with code ${code}`));
      }
    });

    ff.on('error', (err) => {
      reject(new Error(`ffmpeg spawn error: ${err.message}`));
    });
  });
}

// ==================== 时长探测 ====================

/**
 * 将 ffmpeg 的 Duration 时间字符串（HH:MM:SS.xx）转换为秒
 *
 * @param {string} timeStr - 形如 "00:01:23.45" 的时间字符串
 * @returns {number} - 对应的秒数
 */
function parseDurationString(timeStr) {
  const parts = timeStr.split(':');
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  const seconds = parseFloat(parts[2]);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * 探测音视频文件时长（秒）
 *
 * 由于 ffmpeg-static 不提供 ffprobe，这里运行 ffmpeg 将输入解码到 null
 * 输出，并从其 stderr 中解析 `Duration: HH:MM:SS.xx` 行。
 *
 * @param {string} filePath - 音频或视频文件路径
 * @returns {Promise<number>} - 时长（秒）
 * @throws {Error} - 无法解析出时长时抛出
 */
async function probeDuration(filePath) {
  // 解码到 null 输出，仅用于让 ffmpeg 打印媒体信息
  const args = ['-hide_banner', '-i', filePath, '-f', 'null', '-'];

  let stderr = '';
  try {
    const result = await runFfmpeg(args, { pipeStderr: false });
    stderr = result.stderr;
  } catch (err) {
    // 即便退出码非 0，stderr 中通常仍包含 Duration 信息，留待下方解析
    stderr = (err && err.stderr) || '';
    throw new Error(`Failed to probe duration for ${filePath}: ${err.message}`);
  }

  // 匹配形如 "Duration: 00:00:02.00," 的行
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Unable to parse duration from ffmpeg output for: ${filePath}`);
  }

  const duration = parseDurationString(`${match[1]}:${match[2]}:${match[3]}`);
  if (!Number.isFinite(duration)) {
    throw new Error(`Parsed an invalid duration for: ${filePath}`);
  }

  return duration;
}

// ==================== 音频提取 ====================

/**
 * 从视频中提取音频（单声道 WAV）
 * 用于后续的 ASR 识别
 *
 * @param {string} inputVideoPath - 输入视频路径
 * @param {string} outputWavPath - 输出 WAV 音频路径
 * @returns {Promise<void>}
 */
async function extractAudio(inputVideoPath, outputWavPath) {
  const audio = config.ffmpeg.audio;

  const args = [
    '-y', // 覆盖已存在的文件
    '-i', inputVideoPath, // 输入视频
    '-vn', // 不处理视频流
    '-acodec', audio.codec, // 音频编码
    '-ar', String(audio.sampleRate), // 采样率
    '-ac', String(audio.channels), // 声道数
    outputWavPath,
  ];

  await runFfmpeg(args);
}

// ==================== 时间轴合成 ====================

/**
 * 按时间轴合成多段音频
 * 使用 adelay + amix 将多个 TTS 生成的音频片段按时间戳合成为一条完整音轨
 *
 * @param {Array<{id, start, end, audio_path, tts_duration, tgt_text}>} ttsSegments - TTS 音频片段信息
 * @param {number} totalDurationSec - 总时长（秒）
 * @param {string} outputWavPath - 输出音频路径
 * @returns {Promise<void>}
 * @throws {Error} - 无可合成片段时抛出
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
    filterParts.push(`[${labelIn}]adelay=${delayMs}|${delayMs}[${labelOut}]`);
    mixInputs.push(`[${labelOut}]`);
  });

  // 混合所有延迟后的音频
  const amixFilter = `${mixInputs.join('')}amix=inputs=${ttsSegments.length}:normalize=0[aout]`;
  const filterComplex = [...filterParts, amixFilter].join(';');

  const args = [
    '-y',
    ...inputs, // 所有输入文件
    '-filter_complex', filterComplex, // 复杂滤镜链
    '-map', '[aout]', // 映射输出
    '-t', String(totalDurationSec + 1), // 设置时长（稍微多 1 秒确保完整）
    '-ac', String(config.ffmpeg.audio.channels), // 输出声道数
    outputWavPath,
  ];

  await runFfmpeg(args);
}

// ==================== 音视频混流 ====================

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
  const video = config.ffmpeg.video;

  const args = [
    '-y',
    '-i', inputVideoPath, // 输入：原视频（取视频流）
    '-i', dubbedWavPath, // 输入：新音频
    '-map', '0:v:0', // 映射第一个输入的视频流
    '-map', '1:a:0', // 映射第二个输入的音频流
    '-c:v', video.codec, // 视频流编码（默认直接复制）
    '-c:a', video.audioCodec, // 音频编码
    '-shortest', // 以最短的流为准
    outputVideoPath,
  ];

  await runFfmpeg(args);
}

// ==================== 导出 ====================

module.exports = {
  extractAudio,
  buildTimeline,
  muxVideo,
  probeDuration,
};
