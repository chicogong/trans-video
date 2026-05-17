/**
 * 视频翻译配音 API 路由（异步任务模式）
 *
 * 客户端上传视频后立即拿到 job_id，流水线在后台异步执行；
 * 客户端通过 GET /api/jobs/:id 轮询进度，完成后下载产物。
 *
 * @author chico
 */

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const config = require('../config');

// 以对象方式引入，便于测试时 mock 其方法。
const pipeline = require('../services/pipeline');
const jobStore = require('../services/jobStore');

const router = express.Router();

// ==================== 常量配置 ====================

const SUPPORTED_LANGUAGES = config.languages.supported;
const SUPPORTED_VOICES = config.minimax.supported;
const MAX_FILE_SIZE = config.upload.maxFileSize;
const ALLOWED_MIME_TYPES = config.upload.allowedMimeTypes;
const UPLOAD_DIR = config.upload.uploadDir;
const JOBS_DIR = config.upload.jobsDir;

const DOWNLOAD_TYPES = ['video', 'audio', 'subtitle'];

// ==================== Multer 配置 ====================

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        `Unsupported file type: ${file.mimetype}. ` +
          `Allowed types: ${ALLOWED_MIME_TYPES.join(', ')}`
      ),
      false
    );
  }
};

const upload = multer({
  storage: storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
  fileFilter: fileFilter,
});

// ==================== 辅助函数 ====================

/**
 * 验证请求参数
 *
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @param {string} voiceId - TTS 语音 ID
 * @returns {string[]} - 错误信息数组，无错误时为空数组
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

/**
 * 安全删除文件（忽略不存在的情况）
 *
 * @param {string} filePath - 文件路径
 */
function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.error(`[Cleanup] Failed to delete ${filePath}:`, err.message);
  }
}

/**
 * 将任务记录序列化为列表项（用于 GET /api/jobs）
 *
 * @param {Object} job - 任务记录
 * @returns {Object} - 列表项
 */
function serializeJobListItem(job) {
  return {
    job_id: job.id,
    state: job.state,
    percent: job.percent,
    label: job.label,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    input: job.input,
  };
}

/**
 * 将任务记录序列化为详情对象（用于 GET /api/jobs/:id）
 *
 * @param {Object} job - 任务记录
 * @returns {Object} - 详情对象
 */
function serializeJobDetail(job) {
  const input = job.input || {};

  return {
    id: job.id,
    state: job.state,
    step: job.step,
    total_steps: job.totalSteps,
    label: job.label,
    percent: job.percent,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    input: {
      file_name: input.fileName,
      file_size_mb: input.fileSizeMB,
      source_lang: input.sourceLang,
      target_lang: input.targetLang,
      voice_id: input.voiceId,
    },
    result:
      job.state === 'done' && job.result
        ? {
            text_src: job.result.textSrc,
            text_tgt: job.result.textTgt,
          }
        : null,
    error: job.error,
    downloads: {
      video: `/api/jobs/${job.id}/download/video`,
      audio: `/api/jobs/${job.id}/download/audio`,
      subtitle: `/api/jobs/${job.id}/download/subtitle`,
    },
  };
}

/**
 * 在后台异步运行流水线，并把进度与结果写回 jobStore
 *
 * @param {Object} params
 * @param {string} params.jobId - 任务 ID
 * @param {string} params.workDir - 工作目录
 * @param {string} params.inputVideoPath - 输入视频路径
 * @param {string} params.sourceLang - 源语言代码
 * @param {string} params.targetLang - 目标语言代码
 * @param {string} params.voiceId - TTS 语音 ID
 */
function runPipelineAsync({ jobId, workDir, inputVideoPath, sourceLang, targetLang, voiceId }) {
  jobStore.updateJob(jobId, { state: 'processing' });

  pipeline
    .runTranslatePipeline({
      jobId,
      workDir,
      inputVideoPath,
      sourceLang,
      targetLang,
      voiceId,
      onProgress: (p) =>
        jobStore.updateJob(jobId, {
          step: p.step,
          totalSteps: p.totalSteps,
          label: p.label,
          percent: p.percent,
        }),
    })
    .then((r) => {
      jobStore.updateJob(jobId, {
        state: 'done',
        percent: 100,
        label: 'Completed',
        result: {
          textSrc: r.textSrc,
          textTgt: r.textTgt,
          outputVideoPath: r.outputVideoPath,
          dubbedWavPath: r.dubbedWavPath,
          subtitlePath: r.subtitlePath,
        },
      });
      console.log(`[Job ${jobId}] Task completed successfully`);
    })
    .catch((err) => {
      jobStore.updateJob(jobId, {
        state: 'error',
        label: 'Failed',
        error: err.message,
      });
      console.error(`[Job ${jobId}] Task failed:`, err.message);
    });
}

// ==================== API 路由 ====================

/**
 * POST /api/translate-video
 * 上传视频文件并创建一个异步翻译配音任务
 *
 * 请求参数（multipart/form-data）：
 * - file: 视频文件（必填，最大 500MB）
 * - source_lang: 源语言代码（可选，默认 zh）
 * - target_lang: 目标语言代码（可选，默认 en）
 * - voice_id: TTS 语音 ID（可选，默认 default_voice）
 *
 * 响应：202 { status: 'ok', job_id, state: 'queued' }
 */
router.post('/translate-video', upload.single('file'), (req, res) => {
  // ==================== 参数获取和验证 ====================

  // 验证文件
  if (!req.file) {
    return res.status(400).json({
      status: 'error',
      code: 'MISSING_FILE',
      error: 'file is required',
    });
  }

  // 获取参数
  const sourceLang = req.body.source_lang || 'zh';
  const targetLang = req.body.target_lang || 'en';
  const voiceId = req.body.voice_id || 'default_voice';

  // 参数验证
  const validationErrors = validateParams(sourceLang, targetLang, voiceId);
  if (validationErrors.length > 0) {
    // 删除上传的临时文件
    safeUnlink(req.file.path);
    return res.status(400).json({
      status: 'error',
      code: 'INVALID_PARAMS',
      errors: validationErrors,
    });
  }

  // ==================== 任务初始化 ====================

  // 生成任务 ID 与工作目录
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const workDir = path.join(JOBS_DIR, jobId);
  fs.mkdirSync(workDir, { recursive: true });

  // 移动上传文件到工作目录
  const inputVideoPath = path.join(workDir, 'input.mp4');
  fs.renameSync(req.file.path, inputVideoPath);

  // 记录文件大小
  const fileSize = fs.statSync(inputVideoPath).size;
  const fileSizeMB = parseFloat((fileSize / 1024 / 1024).toFixed(2));

  // 在 jobStore 中创建任务记录
  jobStore.createJob({
    id: jobId,
    input: {
      fileName: req.file.originalname,
      fileSizeMB,
      sourceLang,
      targetLang,
      voiceId,
    },
    workDir,
  });

  console.log('='.repeat(60));
  console.log(`[Job ${jobId}] Translation Task Queued`);
  console.log(`  Time: ${new Date().toISOString()}`);
  console.log(`  File: ${req.file.originalname} (${fileSizeMB} MB)`);
  console.log(`  Source Language: ${sourceLang}`);
  console.log(`  Target Language: ${targetLang}`);
  console.log(`  Voice ID: ${voiceId}`);
  console.log('='.repeat(60));

  // ==================== 响应并在后台执行 ====================

  res.status(202).json({
    status: 'ok',
    job_id: jobId,
    state: 'queued',
  });

  // 响应已发出，流水线在后台异步执行（不 await）
  runPipelineAsync({ jobId, workDir, inputVideoPath, sourceLang, targetLang, voiceId });
});

/**
 * GET /api/jobs
 * 列出所有任务（按创建时间倒序）
 *
 * 响应：200 { status: 'ok', jobs: [...] }
 */
router.get('/jobs', (req, res) => {
  const jobs = jobStore.listJobs().map(serializeJobListItem);
  res.json({
    status: 'ok',
    jobs,
  });
});

/**
 * GET /api/jobs/:id
 * 查询单个任务的详情与进度
 *
 * 响应：200 { status: 'ok', job: {...} } 或 404 JOB_NOT_FOUND
 */
router.get('/jobs/:id', (req, res) => {
  const job = jobStore.getJob(req.params.id);
  if (!job) {
    return res.status(404).json({
      status: 'error',
      code: 'JOB_NOT_FOUND',
    });
  }

  res.json({
    status: 'ok',
    job: serializeJobDetail(job),
  });
});

/**
 * GET /api/jobs/:id/download/:type
 * 下载任务产物（type ∈ video | audio | subtitle）
 *
 * 响应：文件下载，或 404 JOB_NOT_FOUND / 400 DOWNLOAD_TYPE_INVALID / 404 FILE_NOT_READY
 */
router.get('/jobs/:id/download/:type', (req, res) => {
  const { id, type } = req.params;

  // 校验任务是否存在
  const job = jobStore.getJob(id);
  if (!job) {
    return res.status(404).json({
      status: 'error',
      code: 'JOB_NOT_FOUND',
    });
  }

  // 校验下载类型
  if (!DOWNLOAD_TYPES.includes(type)) {
    return res.status(400).json({
      status: 'error',
      code: 'DOWNLOAD_TYPE_INVALID',
    });
  }

  // 任务未完成或无结果
  if (job.state !== 'done' || !job.result) {
    return res.status(404).json({
      status: 'error',
      code: 'FILE_NOT_READY',
    });
  }

  // 映射下载类型 -> 结果文件路径与建议文件名
  const targetLang = (job.input && job.input.targetLang) || 'tgt';
  const typeMap = {
    video: { filePath: job.result.outputVideoPath, suggestedName: `${id}.mp4` },
    audio: { filePath: job.result.dubbedWavPath, suggestedName: `${id}.wav` },
    subtitle: {
      filePath: job.result.subtitlePath,
      suggestedName: `${id}_${targetLang}.srt`,
    },
  };

  const { filePath, suggestedName } = typeMap[type];

  // 结果路径缺失或磁盘文件不存在
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({
      status: 'error',
      code: 'FILE_NOT_READY',
    });
  }

  res.download(path.resolve(filePath), suggestedName);
});

// ==================== 导出 ====================

module.exports = router;
