/**
 * mapWithConcurrency 单元测试
 *
 * @author chico
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapWithConcurrency } = require('../src/utils/concurrency');

// ==================== 工具函数 ====================

/**
 * 返回一个在指定毫秒后 resolve 的 Promise
 *
 * @param {number} ms - 延迟毫秒数
 * @returns {Promise<void>}
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ==================== 测试用例 ====================

test('preserves input order in results', async () => {
  const result = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (x) => x * 10);
  assert.deepEqual(result, [10, 20, 30, 40, 50]);
});

test('preserves order even when later items finish first', async () => {
  // 让前面的项耗时更久，验证回填仍按输入下标
  const result = await mapWithConcurrency([50, 40, 30, 20, 10], 3, async (ms) => {
    await delay(ms);
    return ms;
  });
  assert.deepEqual(result, [50, 40, 30, 20, 10]);
});

test('never exceeds the concurrency limit', async () => {
  const limit = 3;
  let inFlight = 0;
  let observedMax = 0;

  const items = Array.from({ length: 20 }, (_, i) => i);

  const result = await mapWithConcurrency(items, limit, async (x) => {
    inFlight += 1;
    if (inFlight > observedMax) {
      observedMax = inFlight;
    }
    await delay(5);
    inFlight -= 1;
    return x;
  });

  assert.deepEqual(result, items);
  assert.ok(observedMax <= limit, `observed max ${observedMax} exceeded limit ${limit}`);
  assert.ok(observedMax > 1, 'expected some parallelism to occur');
});

test('treats invalid limit as 1', async () => {
  let inFlight = 0;
  let observedMax = 0;

  const runWith = async (limit) => {
    inFlight = 0;
    observedMax = 0;
    await mapWithConcurrency([1, 2, 3, 4], limit, async (x) => {
      inFlight += 1;
      if (inFlight > observedMax) {
        observedMax = inFlight;
      }
      await delay(5);
      inFlight -= 1;
      return x;
    });
    return observedMax;
  };

  assert.equal(await runWith(0), 1, 'limit 0 should behave as 1');
  assert.equal(await runWith(-3), 1, 'negative limit should behave as 1');
  assert.equal(await runWith(NaN), 1, 'NaN limit should behave as 1');
  assert.equal(await runWith('abc'), 1, 'non-number limit should behave as 1');
});

test('rejects on the first error', async () => {
  await assert.rejects(
    mapWithConcurrency([1, 2, 3, 4], 2, async (x) => {
      if (x === 3) {
        throw new Error('boom');
      }
      return x;
    }),
    /boom/
  );
});

test('empty array resolves to []', async () => {
  const result = await mapWithConcurrency([], 4, async (x) => x);
  assert.deepEqual(result, []);
});

test('undefined items resolves to []', async () => {
  const result = await mapWithConcurrency(undefined, 4, async (x) => x);
  assert.deepEqual(result, []);
});

test('passes the correct index to asyncFn', async () => {
  const result = await mapWithConcurrency(['a', 'b', 'c'], 2, async (item, index) => {
    return `${item}:${index}`;
  });
  assert.deepEqual(result, ['a:0', 'b:1', 'c:2']);
});
