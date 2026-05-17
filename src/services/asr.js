const fs = require('fs');
const crypto = require('crypto');
const axios = require('axios');
const config = require('../config');

// ==================== 主要功能 ====================

/**
 * 腾讯云 ASR 语音识别服务
 * 使用录音文件识别（长音频）接口
 * 文档：https://cloud.tencent.com/document/product/1093/37823
 *
 * @param {string} audioPath - 音频文件路径（16kHz 单声道 WAV）
 * @param {string} sourceLang - 源语言代码（如 'zh', 'en' 等）
 * @returns {Promise<{segments: Array<{id: number, start: number, end: number, text: string}>}>}
 * @throws {Error} - 缺少凭证、音频过大或 API 调用失败时抛出
 */
async function transcribe(audioPath, sourceLang) {
  // Mock 模式：跳过腾讯云调用，返回本地模拟的识别结果
  if (config.mockServices) {
    return require('./mock').mockTranscribe(audioPath, sourceLang);
  }

  const secretId = config.tencent.secretId;
  const secretKey = config.tencent.secretKey;

  if (!secretId || !secretKey) {
    throw new Error(
      'Missing Tencent Cloud credentials. ' +
        'Please set TENCENT_SECRET_ID and TENCENT_SECRET_KEY environment variables.'
    );
  }

  // 1. 读取音频文件
  const audioBuffer = fs.readFileSync(audioPath);
  const audioSize = audioBuffer.length;

  console.log(`[ASR] Audio file size: ${(audioSize / 1024 / 1024).toFixed(2)} MB`);

  // 2. 大小校验：内联（base64 Data）上传有体积上限，超过则应使用更短的视频
  const maxInlineBytes = config.tencent.asr.maxInlineAudioMB * 1024 * 1024;
  if (audioSize > maxInlineBytes) {
    throw new Error(
      `Audio file too large for inline (base64) upload: ` +
        `${(audioSize / 1024 / 1024).toFixed(2)} MB exceeds the ` +
        `${config.tencent.asr.maxInlineAudioMB} MB limit. ` +
        'Please use a shorter video.'
    );
  }

  // 3. 转为 Base64
  const audioBase64 = audioBuffer.toString('base64');

  // 4. 构建请求参数
  const engineType = config.tencent.asr.engineMap[sourceLang] || config.tencent.asr.defaultEngine;
  const channelNum = 1;
  const resTextFormat = 0; // 返回原文本
  const sourceType = 1; // 1: 音频数据

  const params = {
    EngineModelType: engineType,
    ChannelNum: channelNum,
    ResTextFormat: resTextFormat,
    SourceType: sourceType,
    Data: audioBase64,
    DataLen: audioSize,
  };

  // 5. 调用腾讯云 API（使用 API 3.0 签名）
  const result = await callTencentASR(params, secretId, secretKey);

  // 6. 解析结果并转换为标准 segments 格式
  return parseASRResult(result);
}

// ==================== 腾讯云 API 调用 ====================

/**
 * 调用腾讯云 ASR API（录音文件识别）
 */
async function callTencentASR(params, secretId, secretKey) {
  const endpoint = config.tencent.asr.endpoint;
  const service = config.tencent.asr.service;
  const action = 'CreateRecTask';
  const version = config.tencent.asr.version;
  const region = config.tencent.region;

  // 生成签名
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().split('T')[0];

  // 构建请求体
  const payload = JSON.stringify(params);

  // 生成 Authorization 签名（API 3.0 签名方法 v3）
  const authorization = generateTencentSignature({
    secretId,
    secretKey,
    service,
    endpoint,
    action,
    version,
    region,
    timestamp,
    date,
    payload,
  });

  // 发送请求
  try {
    const response = await axios.post(`https://${endpoint}`, payload, {
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
        Host: endpoint,
        'X-TC-Action': action,
        'X-TC-Version': version,
        'X-TC-Timestamp': timestamp,
        'X-TC-Region': region,
      },
      timeout: config.tencent.asr.timeout,
    });

    if (response.data.Response.Error) {
      throw new Error(`Tencent ASR API Error: ${response.data.Response.Error.Message}`);
    }

    const taskId = response.data.Response.Data.TaskId;
    console.log(`[ASR] Task created: ${taskId}`);

    // 轮询获取结果
    return await pollASRResult(taskId, secretId, secretKey, region);
  } catch (error) {
    console.error('[ASR] API call failed:', error.message);
    throw new Error(`Tencent ASR API failed: ${error.message}`);
  }
}

/**
 * 轮询 ASR 任务结果
 */
async function pollASRResult(taskId, secretId, secretKey, region) {
  const endpoint = config.tencent.asr.endpoint;
  const service = config.tencent.asr.service;
  const action = 'DescribeTaskStatus';
  const version = config.tencent.asr.version;

  const maxRetries = config.tencent.asr.maxRetries;
  const interval = config.tencent.asr.pollInterval;

  for (let i = 0; i < maxRetries; i++) {
    await sleep(interval);

    const timestamp = Math.floor(Date.now() / 1000);
    const date = new Date(timestamp * 1000).toISOString().split('T')[0];

    const payload = JSON.stringify({ TaskId: taskId });

    const authorization = generateTencentSignature({
      secretId,
      secretKey,
      service,
      endpoint,
      action,
      version,
      region,
      timestamp,
      date,
      payload,
    });

    try {
      const response = await axios.post(`https://${endpoint}`, payload, {
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
          Host: endpoint,
          'X-TC-Action': action,
          'X-TC-Version': version,
          'X-TC-Timestamp': timestamp,
          'X-TC-Region': region,
        },
        timeout: 10000,
      });

      const data = response.data.Response.Data;
      const status = data.Status;

      console.log(`[ASR] Polling (${i + 1}/${maxRetries}): Status = ${status}`);

      if (status === 2) {
        // 识别成功
        return data;
      } else if (status === 3) {
        // 识别失败
        throw new Error(`ASR task failed: ${data.ErrorMsg || 'Unknown error'}`);
      }
      // status === 0 或 1，继续轮询
    } catch (error) {
      console.error('[ASR] Polling error:', error.message);
      throw error;
    }
  }

  throw new Error('ASR task timeout: exceeded maximum polling attempts');
}

// ==================== 签名与解析 ====================

/**
 * 生成腾讯云 API 3.0 签名
 *
 * @param {Object} options - 签名参数
 * @returns {string} - Authorization 头的值
 */
function generateTencentSignature({
  secretId,
  secretKey,
  service,
  endpoint,
  action: _action,
  version: _version,
  region: _region,
  timestamp,
  date,
  payload,
}) {
  // 1. 拼接规范请求串
  const httpRequestMethod = 'POST';
  const canonicalUri = '/';
  const canonicalQueryString = '';
  const canonicalHeaders = `content-type:application/json\nhost:${endpoint}\n`;
  const signedHeaders = 'content-type;host';
  const hashedRequestPayload = crypto.createHash('sha256').update(payload).digest('hex');

  const canonicalRequest = [
    httpRequestMethod,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    hashedRequestPayload,
  ].join('\n');

  // 2. 拼接待签名字符串
  const algorithm = 'TC3-HMAC-SHA256';
  const hashedCanonicalRequest = crypto.createHash('sha256').update(canonicalRequest).digest('hex');
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [algorithm, timestamp, credentialScope, hashedCanonicalRequest].join('\n');

  // 3. 计算签名
  const kDate = crypto.createHmac('sha256', `TC3${secretKey}`).update(date).digest();
  const kService = crypto.createHmac('sha256', kDate).update(service).digest();
  const kSigning = crypto.createHmac('sha256', kService).update('tc3_request').digest();
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  // 4. 拼接 Authorization
  const authorization =
    `${algorithm} Credential=${secretId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return authorization;
}

/**
 * 解析 ASR 结果为标准 segments 格式
 *
 * @param {Object} result - 腾讯云返回的识别结果（含 ResultDetail）
 * @returns {{segments: Array<{id: number, start: number, end: number, text: string}>}}
 */
function parseASRResult(result) {
  const resultDetail = result && result.ResultDetail;

  if (!resultDetail || resultDetail.length === 0) {
    return { segments: [] };
  }

  const segments = [];
  let segmentId = 1;

  for (const sentenceDetail of resultDetail) {
    // 每个句子的详细信息
    const startMs = sentenceDetail.StartMs || 0;
    const endMs = sentenceDetail.EndMs || 0;
    const finalSentence = sentenceDetail.FinalSentence || '';

    if (finalSentence.trim()) {
      segments.push({
        id: segmentId++,
        start: startMs / 1000, // 毫秒转秒
        end: endMs / 1000,
        text: finalSentence.trim(),
      });
    }
  }

  console.log(`[ASR] Parsed ${segments.length} segments`);

  return { segments };
}

// ==================== 辅助函数 ====================

/**
 * 辅助函数：延迟
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ==================== 导出 ====================

module.exports = { transcribe, generateTencentSignature, parseASRResult };
