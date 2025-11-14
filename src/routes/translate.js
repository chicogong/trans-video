const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { runTranslatePipeline } = require('../services/pipeline');

const router = express.Router();

// 配置 multer 上传
const upload = multer({ dest: path.join(__dirname, '../../uploads') });

/**
 * POST /api/translate-video
 * 上传视频文件并进行翻译配音
 *
 * 请求参数：
 * - file: 视频文件（multipart/form-data）
 * - source_lang: 源语言代码（如 zh）
 * - target_lang: 目标语言代码（如 en）
 * - voice_id: TTS 语音 ID（可选）
 */
router.post('/translate-video', upload.single('file'), async (req, res) => {
  try {
    // 获取参数
    const sourceLang = req.body.source_lang || 'zh';
    const targetLang = req.body.target_lang || 'en';
    const voiceId = req.body.voice_id || 'default_voice';

    // 验证文件
    if (!req.file) {
      return res.status(400).json({
        status: 'error',
        error: 'file is required'
      });
    }

    // 创建任务目录
    const jobId = Date.now().toString();
    const workDir = path.join(__dirname, '../../jobs', jobId);
    fs.mkdirSync(workDir, { recursive: true });

    // 移动上传文件到工作目录
    const inputVideoPath = path.join(workDir, 'input.mp4');
    fs.renameSync(req.file.path, inputVideoPath);

    console.log(`[Job ${jobId}] Started - Source: ${sourceLang}, Target: ${targetLang}`);

    // 执行翻译配音流水线
    const result = await runTranslatePipeline({
      jobId,
      workDir,
      inputVideoPath,
      sourceLang,
      targetLang,
      voiceId,
    });

    console.log(`[Job ${jobId}] Completed successfully`);

    // 返回结果（本地路径，后续可改为 COS URL）
    res.json({
      status: 'ok',
      job_id: jobId,
      source_lang: sourceLang,
      target_lang: targetLang,
      text_src: result.textSrc,
      text_tgt: result.textTgt,
      audio_path: result.dubbedWavPath,
      video_path: result.outputVideoPath,
      subtitle_path: result.subtitlePath,
    });

  } catch (err) {
    console.error('Translation pipeline error:', err);
    res.status(500).json({
      status: 'error',
      message: err.message
    });
  }
});

module.exports = router;
