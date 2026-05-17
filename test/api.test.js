/**
 * API 集成测试
 *
 * 通过 mock.method 替换 pipeline.runTranslatePipeline（离线、写入伪产物文件），
 * 启动真实的 Express app 并用全局 fetch + FormData + Blob 发起请求。
 *
 * @author chico
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const pipeline = require('../src/services/pipeline');

// ==================== Mock 流水线 ====================

// 记录测试期间创建的 job 目录，便于 after() 清理
const createdJobDirs = new Set();

/**
 * 伪流水线：上报 1~2 次进度，写入伪产物文件后 resolve。
 *
 * @param {Object} params - 与真实 runTranslatePipeline 相同的参数
 * @returns {Promise<Object>} - { textSrc, textTgt, outputVideoPath, dubbedWavPath, subtitlePath }
 */
async function fakePipeline({ workDir, targetLang, onProgress }) {
  createdJobDirs.add(workDir);

  // 上报进度（1~2 次）
  onProgress({ step: 1, totalSteps: 7, label: 'Extracting audio', percent: 0 });
  onProgress({ step: 4, totalSteps: 7, label: 'Synthesizing speech', percent: 43 });

  // 写入伪产物文件
  const outputVideoPath = path.join(workDir, 'dubbed.mp4');
  const dubbedWavPath = path.join(workDir, 'dubbed.wav');
  const subtitlePath = path.join(workDir, `subtitle_${targetLang}.srt`);

  fs.writeFileSync(outputVideoPath, 'fake video output');
  fs.writeFileSync(dubbedWavPath, 'fake audio output');
  fs.writeFileSync(subtitlePath, '1\n00:00:00,000 --> 00:00:01,000\nhello\n\n');

  return {
    textSrc: '你好',
    textTgt: 'hello',
    outputVideoPath,
    dubbedWavPath,
    subtitlePath,
  };
}

// 在加载 app 之前安装 mock，确保路由用到的是被替换后的方法
test.mock.method(pipeline, 'runTranslatePipeline', fakePipeline);

// require app（mock 已生效；server.js 在被 require 时不会 listen）
const app = require('../src/server');

// ==================== 测试套件 ====================

test('Trans-Video API', async (t) => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
    // 清理本次测试创建的 job 目录
    for (const dir of createdJobDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ==================== 辅助函数 ====================

  /**
   * 构造一个伪视频文件的 FormData
   *
   * @param {Object} [fields] - 附加表单字段
   * @param {boolean} [withFile] - 是否包含 file 字段
   * @returns {FormData}
   */
  const buildForm = (fields = {}, withFile = true) => {
    const form = new FormData();
    if (withFile) {
      const blob = new Blob([Buffer.from('fake video')], { type: 'video/mp4' });
      form.append('file', blob, 'sample.mp4');
    }
    for (const [key, value] of Object.entries(fields)) {
      form.append(key, value);
    }
    return form;
  };

  /**
   * 轮询任务直到进入 done/error 状态
   *
   * @param {string} jobId - 任务 ID
   * @returns {Promise<Object>} - 任务详情对象
   */
  const pollUntilDone = async (jobId) => {
    for (let i = 0; i < 100; i++) {
      const res = await fetch(`${baseUrl}/api/jobs/${jobId}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      if (body.job.state === 'done' || body.job.state === 'error') {
        return body.job;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Job ${jobId} did not finish in time`);
  };

  // ==================== 测试用例 ====================

  await t.test('GET /health -> 200', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'trans-video');
  });

  await t.test('POST /api/translate-video without file -> 400 MISSING_FILE', async () => {
    const res = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({}, false),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.status, 'error');
    assert.equal(body.code, 'MISSING_FILE');
  });

  await t.test('POST /api/translate-video with invalid source_lang -> 400 INVALID_PARAMS', async () => {
    const res = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'xx', target_lang: 'en' }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.status, 'error');
    assert.equal(body.code, 'INVALID_PARAMS');
    assert.ok(Array.isArray(body.errors) && body.errors.length > 0);
  });

  await t.test('POST /api/translate-video valid -> 202 with job_id', async () => {
    const res = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'zh', target_lang: 'en' }),
    });
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.state, 'queued');
    assert.equal(typeof body.job_id, 'string');
    assert.ok(body.job_id.length > 0);
  });

  await t.test('job 完成后 GET /api/jobs/:id 返回 result 与 downloads', async () => {
    const postRes = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'zh', target_lang: 'en' }),
    });
    const { job_id: jobId } = await postRes.json();

    const job = await pollUntilDone(jobId);
    assert.equal(job.state, 'done');
    assert.equal(job.percent, 100);
    assert.equal(job.id, jobId);

    // result 仅在 done 时为对象
    assert.ok(job.result, 'result should be present when done');
    assert.equal(job.result.text_src, '你好');
    assert.equal(job.result.text_tgt, 'hello');

    // downloads 始终存在
    assert.ok(job.downloads);
    assert.equal(job.downloads.video, `/api/jobs/${jobId}/download/video`);
    assert.equal(job.downloads.audio, `/api/jobs/${jobId}/download/audio`);
    assert.equal(job.downloads.subtitle, `/api/jobs/${jobId}/download/subtitle`);

    // input 字段正确
    assert.equal(job.input.source_lang, 'zh');
    assert.equal(job.input.target_lang, 'en');
    assert.equal(job.total_steps, 7);
  });

  await t.test('GET /api/jobs/:id unknown id -> 404 JOB_NOT_FOUND', async () => {
    const res = await fetch(`${baseUrl}/api/jobs/no-such-job`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.status, 'error');
    assert.equal(body.code, 'JOB_NOT_FOUND');
  });

  await t.test('GET /api/jobs -> 200 列表包含已创建的任务', async () => {
    const postRes = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'zh', target_lang: 'ja' }),
    });
    const { job_id: jobId } = await postRes.json();

    const res = await fetch(`${baseUrl}/api/jobs`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(Array.isArray(body.jobs));

    const found = body.jobs.find((j) => j.job_id === jobId);
    assert.ok(found, 'newly created job should be listed');
    assert.equal(typeof found.state, 'string');
    assert.equal(typeof found.percent, 'number');
    assert.ok(found.input);
  });

  await t.test('GET /api/jobs/:id/download/video after done -> 200', async () => {
    const postRes = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'zh', target_lang: 'en' }),
    });
    const { job_id: jobId } = await postRes.json();

    await pollUntilDone(jobId);

    const res = await fetch(`${baseUrl}/api/jobs/${jobId}/download/video`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text, 'fake video output');
  });

  await t.test('GET /api/jobs/:id/download/badtype -> 400 DOWNLOAD_TYPE_INVALID', async () => {
    const postRes = await fetch(`${baseUrl}/api/translate-video`, {
      method: 'POST',
      body: buildForm({ source_lang: 'zh', target_lang: 'en' }),
    });
    const { job_id: jobId } = await postRes.json();

    await pollUntilDone(jobId);

    const res = await fetch(`${baseUrl}/api/jobs/${jobId}/download/badtype`);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.status, 'error');
    assert.equal(body.code, 'DOWNLOAD_TYPE_INVALID');
  });
});
