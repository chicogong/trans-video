const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { runTranslatePipeline } = require('../services/pipeline');

const router = express.Router();

// ==================== 常量配置 ====================

const SUPPORTED_LANGUAGES = ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'ar', 'zh-CN', 'zh-TW', 'en-US', 'en-GB'];
const SUPPORTED_VOICES = ['default_voice', 'zh-female', 'zh-male', 'en-female', 'en-male'];
const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500MB
const ALLOWED_MIME_TYPES = [
  'video/mp4',
  'video/mpeg',
  'video/quicktime',
  'video/x-msvideo',
  'video/x-matroska'
];

// ==================== Multer 配置 ====================

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`Unsupported file type: ${file.mimetype}. Allowed types: ${ALLOWED_MIME_TYPES.join(', ')}`), false);
  }
};

const upload = multer({
  storage: storage,
  limits: {
    fileSize: MAX_FILE_SIZE
  },
  fileFilter: fileFilter
});

// ==================== 辅助函数 ====================

/**
 * 验证请求参数
 */
function validateParams(sourceLang, targetLang, voiceId) {
  const errors = [];

  if (!SUPPORTED_LANGUAGES.includes(sourceLang)) {
    errors.push(`Invalid source_lang: ${sourceLang}. Supported: ${SUPPORTED_LANGUAGES.join(', ')}`);
  }

  if (!SUPPORTED_LANGUAGES.includes(targetLang)) {
    errors.push(`Invalid target_lang: ${targetLang}. Supported: ${SUPPORTED_LANGUAGES.join(', ')}`);
  }

  if (!SUPPORTED_VOICES.includes(voiceId)) {
    errors.push(`Invalid voice_id: ${voiceId}. Supported: ${SUPPORTED_VOICES.join(', ')}`);
  }

  if (sourceLang === targetLang) {
    errors.push('source_lang and target_lang cannot be the same');
  }

  return errors;
}

// ==================== API 路由 ====================

/**
 * POST /api/translate-video
 * 上传视频文件并进行翻译配音
 *
 * 请求参数：
 * - file: 视频文件（multipart/form-data，最大 500MB）
 * - source_lang: 源语言代码（必填，如 zh, en）
 * - target_lang: 目标语言代码（必填，如 en, zh）
 * - voice_id: TTS 语音 ID（可选，默认 default_voice）
 */
router.post('/translate-video', upload.single('file'), async (req, res) => {
  const startTime = Date.now();
  let jobId = null;
  let workDir = null;

  try {
    // ==================== 参数获取和验证 ====================

    // 验证文件
    if (!req.file) {
      return res.status(400).json({
        status: 'error',
        error: 'file is required',
        code: 'MISSING_FILE'
      });
    }

    // 获取参数
    const sourceLang = req.body.source_lang || 'zh';
    const targetLang = req.body.target_lang || 'en';
    const voiceId = req.body.voice_id || 'default_voice';

    // 参数验证
    const validationErrors = validateParams(sourceLang, targetLang, voiceId);
    if (validationErrors.length > 0) {
      // 删除上传的文件
      if (fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({
        status: 'error',
        errors: validationErrors,
        code: 'INVALID_PARAMS'
      });
    }

    // ==================== 任务初始化 ====================

    // 生成任务 ID
    jobId = Date.now().toString();
    workDir = path.join(__dirname, '../../jobs', jobId);
    fs.mkdirSync(workDir, { recursive: true });

    // 移动上传文件到工作目录
    const inputVideoPath = path.join(workDir, 'input.mp4');
    fs.renameSync(req.file.path, inputVideoPath);

    // 记录文件大小
    const fileSize = fs.statSync(inputVideoPath).size;
    const fileSizeMB = (fileSize / 1024 / 1024).toFixed(2);

    console.log('='.repeat(60));
    console.log(`[Job ${jobId}] Translation Task Started`);
    console.log(`  Time: ${new Date().toISOString()}`);
    console.log(`  File: ${req.file.originalname} (${fileSizeMB} MB)`);
    console.log(`  Source Language: ${sourceLang}`);
    console.log(`  Target Language: ${targetLang}`);
    console.log(`  Voice ID: ${voiceId}`);
    console.log('='.repeat(60));

    // ==================== 执行翻译配音流水线 ====================

    const result = await runTranslatePipeline({
      jobId,
      workDir,
      inputVideoPath,
      sourceLang,
      targetLang,
      voiceId,
    });

    // ==================== 任务完成 ====================

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log('='.repeat(60));
    console.log(`[Job ${jobId}] Task Completed Successfully`);
    console.log(`  Duration: ${duration}s`);
    console.log(`  Output Video: ${result.outputVideoPath}`);
    console.log(`  Output Subtitle: ${result.subtitlePath}`);
    console.log('='.repeat(60));

    // 返回结果
    res.json({
      status: 'ok',
      job_id: jobId,
      duration_sec: parseFloat(duration),
      input: {
        file_name: req.file.originalname,
        file_size_mb: parseFloat(fileSizeMB),
        source_lang: sourceLang,
        target_lang: targetLang,
        voice_id: voiceId
      },
      output: {
        text_src: result.textSrc,
        text_tgt: result.textTgt,
        audio_path: result.dubbedWavPath,
        video_path: result.outputVideoPath,
        subtitle_path: result.subtitlePath
      }
    });

  } catch (err) {
    // ==================== 错误处理 ====================

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    console.error('='.repeat(60));
    console.error(`[Job ${jobId || 'unknown'}] Task Failed`);
    console.error(`  Duration: ${duration}s`);
    console.error(`  Error: ${err.message}`);
    console.error('='.repeat(60));
    console.error(err.stack);

    // 清理临时文件（可选）
    if (workDir && fs.existsSync(workDir)) {
      try {
        // 这里可以选择删除失败任务的文件，或者保留用于调试
        // fs.rmSync(workDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        console.error(`Failed to cleanup ${workDir}:`, cleanupErr.message);
      }
    }

    res.status(500).json({
      status: 'error',
      message: err.message,
      job_id: jobId,
      duration_sec: parseFloat(duration),
      code: 'PIPELINE_ERROR'
    });
  }
});

module.exports = router;
