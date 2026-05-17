/**
 * Trans-Video 统一配置文件
 * 集中管理所有配置项，便于维护和修改
 *
 * 所有服务模块都应通过 require('../config') 读取配置，
 * 不要在业务代码里直接访问 process.env。
 */

const path = require('path');

// 项目根目录（本文件位于 src/config/ 下，向上两级即根目录）
const ROOT_DIR = path.join(__dirname, '../..');

module.exports = {
  // ==================== 服务配置 ====================
  server: {
    port: process.env.PORT || 3000,
    env: process.env.NODE_ENV || 'development',
  },

  // ==================== Mock 模式 ====================
  // 启用后 asr / mt / tts 跳过对腾讯云、大模型、Minimax 的真实网络调用，
  // 改用 services/mock.js 的本地实现；ffmpeg 处理仍真实执行，
  // 因此流水线仍会产出真实的视频/音频/字幕文件。便于离线开发、演示与端到端测试。
  // 通过环境变量启用：MOCK_SERVICES=1
  mockServices: process.env.MOCK_SERVICES === '1' || process.env.MOCK_SERVICES === 'true',

  // ==================== 文件上传配置 ====================
  upload: {
    maxFileSize: 500 * 1024 * 1024, // 500MB
    allowedMimeTypes: [
      'video/mp4',
      'video/mpeg',
      'video/quicktime',
      'video/x-msvideo',
      'video/x-matroska',
    ],
    // 以下为绝对路径，避免依赖进程的工作目录
    uploadDir: path.join(ROOT_DIR, 'uploads'),
    jobsDir: path.join(ROOT_DIR, 'jobs'),
    publicDir: path.join(ROOT_DIR, 'public'),
  },

  // ==================== 语言配置 ====================
  languages: {
    supported: ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'ar', 'zh-CN', 'zh-TW', 'en-US', 'en-GB'],
    default: {
      source: 'zh',
      target: 'en',
    },
    names: {
      zh: 'Chinese',
      'zh-CN': 'Simplified Chinese',
      'zh-TW': 'Traditional Chinese',
      en: 'English',
      'en-US': 'American English',
      'en-GB': 'British English',
      ja: 'Japanese',
      ko: 'Korean',
      fr: 'French',
      de: 'German',
      es: 'Spanish',
      ru: 'Russian',
      ar: 'Arabic',
    },
  },

  // ==================== 流水线配置 ====================
  pipeline: {
    totalSteps: 7, // 提取音频 / ASR / 翻译 / TTS / 合成音轨 / 混流 / 字幕
  },

  // ==================== 腾讯云 ASR 配置 ====================
  tencent: {
    secretId: process.env.TENCENT_SECRET_ID,
    secretKey: process.env.TENCENT_SECRET_KEY,
    region: process.env.TENCENT_REGION || 'ap-guangzhou',
    asr: {
      endpoint: 'asr.tencentcloudapi.com',
      service: 'asr',
      version: '2019-06-14',
      maxRetries: 60, // 最多轮询 60 次
      pollInterval: 3000, // 轮询间隔 3 秒
      timeout: 60000, // 60 秒超时
      // 内联（base64 Data）上传音频的大小上限；超过此值应改用 URL 方式上传
      maxInlineAudioMB: 100,
      defaultEngine: '16k_zh',
      engineMap: {
        zh: '16k_zh',
        en: '16k_en',
        'zh-CN': '16k_zh',
        'en-US': '16k_en',
      },
    },
  },

  // ==================== 大模型翻译配置 ====================
  llm: {
    apiKey: process.env.LLM_API_KEY,
    apiBase: process.env.LLM_API_BASE || 'https://api.openai.com/v1',
    model: process.env.LLM_MODEL || 'gpt-4',
    temperature: 0.3,
    maxTokens: 4000,
    timeout: 60000, // 60 秒超时（批量翻译需要更长时间）
    batchSize: 20, // 每次翻译请求合并的 segment 数量
  },

  // ==================== Minimax TTS 配置 ====================
  minimax: {
    apiKey: process.env.MINIMAX_API_KEY,
    groupId: process.env.MINIMAX_GROUP_ID,
    endpoint: 'https://api.minimax.chat/v1',
    model: 'speech-01',
    sampleRate: 16000, // 16kHz 采样率
    bitrate: 128000,
    timeout: 60000, // 60 秒超时
    concurrency: 4, // TTS 并行合成的最大并发数
    defaultVoice: 'male-qn-qingse',
    voices: {
      default_voice: 'male-qn-qingse',
      'zh-female': 'female-shaonv',
      'zh-male': 'male-qn-qingse',
      'en-female': 'female-yujie',
      'en-male': 'male-qn-jingying',
    },
    supported: ['default_voice', 'zh-female', 'zh-male', 'en-female', 'en-male'],
  },

  // ==================== ffmpeg 配置 ====================
  ffmpeg: {
    audio: {
      sampleRate: 16000, // 16kHz
      channels: 1, // 单声道
      codec: 'pcm_s16le', // PCM 16-bit
    },
    video: {
      codec: 'copy', // 视频流直接复制
      audioCodec: 'aac', // 音频编码为 AAC
    },
  },

  // ==================== 日志配置 ====================
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    enableTimestamp: true,
    enableColors: true,
  },
};
