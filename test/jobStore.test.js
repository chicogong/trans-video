/**
 * jobStore 单元测试
 *
 * 覆盖：创建、读取、更新（浅合并 + updatedAt 刷新）、列举（倒序），
 * 以及 job.json 的持久化内容。
 *
 * @author chico
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const jobStore = require('../src/services/jobStore');
const config = require('../src/config');

// ==================== 辅助函数 ====================

/**
 * 创建一个临时工作目录
 *
 * @returns {string} - 临时目录绝对路径
 */
function makeTempWorkDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jobstore-test-'));
}

/**
 * 构造一份测试用 input 对象
 *
 * @returns {Object} - input 对象
 */
function makeInput() {
  return {
    fileName: 'sample.mp4',
    fileSizeMB: 1.23,
    sourceLang: 'zh',
    targetLang: 'en',
    voiceId: 'default_voice',
  };
}

/**
 * 暂停指定毫秒
 *
 * @param {number} ms - 毫秒数
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ==================== 测试用例 ====================

test('createJob 创建任务并可被 getJob 读取', () => {
  const workDir = makeTempWorkDir();
  try {
    const id = `create-${Date.now()}`;
    const record = jobStore.createJob({ id, input: makeInput(), workDir });

    assert.equal(record.id, id);
    assert.equal(record.state, 'queued');
    assert.equal(record.step, 0);
    assert.equal(record.percent, 0);
    assert.equal(record.label, 'Queued');
    assert.equal(record.totalSteps, config.pipeline.totalSteps);
    assert.equal(record.result, null);
    assert.equal(record.error, null);
    assert.equal(typeof record.createdAt, 'string');
    assert.equal(typeof record.updatedAt, 'string');

    const fetched = jobStore.getJob(id);
    assert.deepEqual(fetched, record);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createJob 将 job.json 写入 workDir 且内容正确', () => {
  const workDir = makeTempWorkDir();
  try {
    const id = `persist-${Date.now()}`;
    const input = makeInput();
    jobStore.createJob({ id, input, workDir });

    const jobJsonPath = path.join(workDir, 'job.json');
    assert.ok(fs.existsSync(jobJsonPath), 'job.json should exist');

    const persisted = JSON.parse(fs.readFileSync(jobJsonPath, 'utf8'));
    assert.equal(persisted.id, id);
    assert.equal(persisted.state, 'queued');
    assert.equal(persisted.workDir, workDir);
    assert.deepEqual(persisted.input, input);

    // 校验是美化后的 JSON（包含换行缩进）
    const raw = fs.readFileSync(jobJsonPath, 'utf8');
    assert.ok(raw.includes('\n  '), 'job.json should be pretty-printed');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('updateJob 浅合并 patch 并刷新 updatedAt', async () => {
  const workDir = makeTempWorkDir();
  try {
    const id = `update-${Date.now()}`;
    const created = jobStore.createJob({ id, input: makeInput(), workDir });

    // 确保时间戳能够变化
    await sleep(5);

    const updated = jobStore.updateJob(id, {
      state: 'processing',
      step: 3,
      percent: 28,
      label: 'Translating (zh -> en)',
    });

    assert.equal(updated.state, 'processing');
    assert.equal(updated.step, 3);
    assert.equal(updated.percent, 28);
    assert.equal(updated.label, 'Translating (zh -> en)');
    // 未涉及的字段保持不变
    assert.equal(updated.id, id);
    assert.deepEqual(updated.input, created.input);
    assert.equal(updated.createdAt, created.createdAt);
    // updatedAt 已被刷新
    assert.notEqual(updated.updatedAt, created.updatedAt);
    assert.ok(
      new Date(updated.updatedAt).getTime() >= new Date(created.updatedAt).getTime()
    );

    // 持久化文件同步更新
    const persisted = JSON.parse(fs.readFileSync(path.join(workDir, 'job.json'), 'utf8'));
    assert.equal(persisted.state, 'processing');
    assert.equal(persisted.percent, 28);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('updateJob 对未知 id 抛出错误', () => {
  assert.throws(
    () => jobStore.updateJob('non-existent-job-id', { state: 'done' }),
    /Job not found/
  );
});

test('getJob 对未知 id 返回 null', () => {
  const result = jobStore.getJob('definitely-not-a-job');
  assert.equal(result, null);
});

test('listJobs 按 createdAt 倒序返回（最新在前）', async () => {
  const dirs = [];
  try {
    const idA = `list-a-${Date.now()}`;
    const workDirA = makeTempWorkDir();
    dirs.push(workDirA);
    jobStore.createJob({ id: idA, input: makeInput(), workDir: workDirA });

    await sleep(5);

    const idB = `list-b-${Date.now()}`;
    const workDirB = makeTempWorkDir();
    dirs.push(workDirB);
    jobStore.createJob({ id: idB, input: makeInput(), workDir: workDirB });

    const all = jobStore.listJobs();
    const indexA = all.findIndex((j) => j.id === idA);
    const indexB = all.findIndex((j) => j.id === idB);

    assert.ok(indexA >= 0 && indexB >= 0, 'both jobs should be listed');
    // B 创建较晚，应排在 A 前面
    assert.ok(indexB < indexA, 'newer job should come first');
  } finally {
    dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
  }
});
