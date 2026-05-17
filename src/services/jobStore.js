/**
 * 任务存储服务（jobStore）
 *
 * 提供异步任务（job）的内存管理与 JSON 持久化能力：
 * - 任务记录保存在进程内的 Map 中，便于快速读取与列举
 * - 每次创建/更新都会把记录写入 workDir/job.json，进程重启后仍可读回
 *
 * 任务记录结构：
 * { id, state, step, totalSteps, label, percent,
 *   createdAt, updatedAt, input, workDir, result, error }
 * - state: 'queued' | 'processing' | 'done' | 'error'
 * - step: 0..7；totalSteps: config.pipeline.totalSteps；percent: 0..100
 * - input: { fileName, fileSizeMB, sourceLang, targetLang, voiceId }
 * - createdAt/updatedAt: ISO 字符串；result: null 或对象；error: null 或字符串
 *
 * @author chico
 */

const path = require('path');
const fs = require('fs');
const config = require('../config');

// ==================== 内存存储 ====================

/**
 * 进程内任务表，key 为 jobId，value 为任务记录。
 * @type {Map<string, Object>}
 */
const jobs = new Map();

// ==================== 辅助函数 ====================

/**
 * 将任务记录以美化后的 JSON 写入 workDir/job.json
 *
 * @param {Object} record - 任务记录
 */
function persistJob(record) {
  try {
    if (!fs.existsSync(record.workDir)) {
      fs.mkdirSync(record.workDir, { recursive: true });
    }
    const jobJsonPath = path.join(record.workDir, 'job.json');
    fs.writeFileSync(jobJsonPath, JSON.stringify(record, null, 2), 'utf8');
  } catch (err) {
    console.error(`[Job ${record.id}] Failed to persist job.json:`, err.message);
  }
}

// ==================== 主要功能 ====================

/**
 * 创建一个新任务
 *
 * @param {Object} params
 * @param {string} params.id - 任务 ID
 * @param {Object} params.input - 输入信息 { fileName, fileSizeMB, sourceLang, targetLang, voiceId }
 * @param {string} params.workDir - 工作目录（绝对路径）
 * @returns {Object} - 新建的任务记录
 */
function createJob({ id, input, workDir }) {
  const now = new Date().toISOString();

  const record = {
    id,
    state: 'queued',
    step: 0,
    totalSteps: config.pipeline.totalSteps,
    label: 'Queued',
    percent: 0,
    createdAt: now,
    updatedAt: now,
    input,
    workDir,
    result: null,
    error: null,
  };

  jobs.set(id, record);
  persistJob(record);

  console.log(`[Job ${id}] Created (state=queued)`);
  return record;
}

/**
 * 获取任务记录
 * 内存中不存在时，尝试从磁盘 jobsDir/<id>/job.json 读取
 *
 * @param {string} id - 任务 ID
 * @returns {Object|null} - 任务记录，找不到时返回 null
 */
function getJob(id) {
  if (jobs.has(id)) {
    return jobs.get(id);
  }

  // 内存未命中，尝试从磁盘读取
  const jobJsonPath = path.join(config.upload.jobsDir, id, 'job.json');
  if (fs.existsSync(jobJsonPath)) {
    try {
      const record = JSON.parse(fs.readFileSync(jobJsonPath, 'utf8'));
      jobs.set(id, record);
      return record;
    } catch (err) {
      console.error(`[Job ${id}] Failed to read job.json from disk:`, err.message);
      return null;
    }
  }

  return null;
}

/**
 * 更新任务记录（浅合并 patch），刷新 updatedAt 并持久化
 *
 * @param {string} id - 任务 ID
 * @param {Object} patch - 要合并进记录的字段
 * @returns {Object} - 更新后的任务记录
 * @throws {Error} - 任务 ID 不存在时抛出
 */
function updateJob(id, patch) {
  const record = getJob(id);
  if (!record) {
    throw new Error(`Job not found: ${id}`);
  }

  const updated = {
    ...record,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  jobs.set(id, updated);
  persistJob(updated);

  return updated;
}

/**
 * 列出所有内存中的任务记录，按创建时间倒序（最新在前）
 *
 * @returns {Array<Object>} - 任务记录数组
 */
function listJobs() {
  return Array.from(jobs.values()).sort((a, b) => {
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

// ==================== 导出 ====================

module.exports = {
  createJob,
  getJob,
  updateJob,
  listJobs,
};
