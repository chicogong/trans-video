/**
 * Trans-Video 统一配置文件
 * 集中管理所有配置项，便于维护和修改
 */

module.exports = {
  // ==================== 服务配置 ====================
  server: {
    port: process.env.PORT || 3000,
    env: process.env.NODE_ENV || 'development',
  },

  // ==================== 文件上传配置 ====================
  upload: {
    maxFileSize: 500 * 1024 * 1024, // 500MB
    allowedMimeTypes: [
      'video/mp4',
      'video/mpeg',
      'video/quicktime',
      'video/x-msvideo',
      'video/x-matroska'
    ],
    uploadDir: 'uploads',
    jobsDir: 'jobs',
  },

  // ==================== 语言配置 ====================
  languages: {
    supported: ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'ar', 'zh-CN', 'zh-TW', 'en-US', 'en-GB'],
    default: {
      source: 'zh',
      target: 'en',
    },
    names: {
      'zh': 'Chinese',
      'zh-CN': 'Simplified Chinese',
      'zh-TW': 'Traditional Chinese',
      'en': 'English',
      'en-US': 'American English',
      'en-GB': 'British English',
      'ja': 'Japanese',
      'ko': 'Korean',
      'fr': 'French',
      'de': 'German',
      'es': 'Spanish',
      'ru': 'Russian',
      'ar': 'Arabic',
    },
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
      maxRetries: 60,        // 最多轮询 60 次
      pollInterval: 3000,    // 轮询间隔 3 秒
      timeout: 60000,        // 60秒超时
      engineMap: {
        'zh': '16k_zh',
        'en': '16k_en',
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
    maxTokens: 2000,
    timeout: 30000,          // 30秒超时
  },

  // ==================== Minimax TTS 配置 ====================
  minimax: {
    apiKey: process.env.MINIMAX_API_KEY,
    groupId: process.env.MINIMAX_GROUP_ID,
    endpoint: 'https://api.minimax.chat/v1',
    model: 'speech-01',
    sampleRate: 16000,       // 16kHz 采样率
    bitrate: 128000,
    timeout: 60000,          // 60秒超时
    voices: {
      'default_voice': 'male-qn-qingse',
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
      sampleRate: 16000,     // 16kHz
      channels: 1,           // 单声道
      codec: 'pcm_s16le',    // PCM 16-bit
    },
    video: {
      codec: 'copy',         // 视频流直接复制
      audioCodec: 'aac',     // 音频编码为 AAC
    },
  },

  // ==================== 日志配置 ====================
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    enableTimestamp: true,
    enableColors: true,
  },
};
