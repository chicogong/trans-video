const fs = require('fs');

/**
 * 从 segments 生成 SRT 字幕文件
 *
 * SRT 格式示例：
 * 1
 * 00:00:00,000 --> 00:00:05,000
 * 这是第一句字幕
 *
 * 2
 * 00:00:05,500 --> 00:00:10,000
 * 这是第二句字幕
 *
 * @param {Array<{id: number, start: number, end: number, tgt_text: string}>} segments
 * @param {string} outputPath - 输出 SRT 文件路径
 * @returns {Promise<void>}
 */
async function generateSrtFromSegments(segments, outputPath) {
  let index = 1;
  let srtContent = '';

  for (const seg of segments) {
    const startStr = secToSrtTime(seg.start);
    const endStr = secToSrtTime(seg.end);
    const text = seg.tgt_text || seg.src_text || '';

    // SRT 格式：序号 + 时间轴 + 文本 + 空行
    srtContent += `${index}\n`;
    srtContent += `${startStr} --> ${endStr}\n`;
    srtContent += `${text}\n\n`;

    index += 1;
  }

  // 写入文件
  fs.writeFileSync(outputPath, srtContent, 'utf8');
}

/**
 * 将秒数转换为 SRT 时间格式
 * 格式：HH:MM:SS,mmm
 *
 * @param {number} sec - 秒数（可以是小数）
 * @returns {string} - SRT 时间字符串
 *
 * 示例：
 * - 0.5 => "00:00:00,500"
 * - 65.123 => "00:01:05,123"
 * - 3661.456 => "01:01:01,456"
 */
function secToSrtTime(sec) {
  const msTotal = Math.round(sec * 1000);

  const hours = Math.floor(msTotal / 3600000);
  const minutes = Math.floor((msTotal % 3600000) / 60000);
  const seconds = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;

  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(ms)}`;
}

/**
 * 补零到 2 位
 */
function pad2(n) {
  return n.toString().padStart(2, '0');
}

/**
 * 补零到 3 位
 */
function pad3(n) {
  return n.toString().padStart(3, '0');
}

module.exports = { generateSrtFromSegments };
