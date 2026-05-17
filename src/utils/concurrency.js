/**
 * 并发控制工具
 *
 * 提供受限并发的异步映射能力，用于在不压垮外部服务的前提下
 * 并行处理大量任务（如 TTS 逐段语音合成）。
 *
 * @author chico
 */

// ==================== 并发映射 ====================

/**
 * 以受限并发对数组逐项执行异步函数
 *
 * 对 items 中的每一项调用 asyncFn(item, index)，同一时刻在途的调用数不超过 limit。
 * 返回结果数组与输入顺序严格一一对应（result[i] 对应 items[i]）。
 * 任意一项失败时立即以该错误 reject。
 *
 * @param {Array<*>} items - 待处理的输入数组
 * @param {number} limit - 最大并发数；小于 1 或非数字时按 1 处理
 * @param {(item: *, index: number) => Promise<*>} asyncFn - 处理单项的异步函数
 * @returns {Promise<Array<*>>} - 与输入顺序一致的结果数组；空输入返回 []
 */
function mapWithConcurrency(items, limit, asyncFn) {
  return new Promise((resolve, reject) => {
    const list = items || [];
    const total = list.length;

    // 空输入直接返回空数组
    if (total === 0) {
      resolve([]);
      return;
    }

    // 归一化并发数：非数字或小于 1 一律按 1 处理
    let maxInFlight = Math.floor(limit);
    if (!Number.isFinite(maxInFlight) || maxInFlight < 1) {
      maxInFlight = 1;
    }

    const results = new Array(total);
    let nextIndex = 0; // 下一个待领取的任务下标
    let completed = 0; // 已完成的任务数
    let settled = false; // 是否已 resolve/reject

    /**
     * 领取并执行下一个任务，完成后递归领取
     */
    function runNext() {
      // 已结束或任务领取完毕则停止
      if (settled || nextIndex >= total) {
        return;
      }

      const currentIndex = nextIndex;
      nextIndex += 1;

      Promise.resolve()
        .then(() => asyncFn(list[currentIndex], currentIndex))
        .then((value) => {
          if (settled) {
            return;
          }

          // 按输入下标回填结果，保证顺序一致
          results[currentIndex] = value;
          completed += 1;

          if (completed === total) {
            settled = true;
            resolve(results);
            return;
          }

          // 当前任务完成后补位领取新任务
          runNext();
        })
        .catch((err) => {
          if (settled) {
            return;
          }
          settled = true;
          reject(err);
        });
    }

    // 启动初始的一批 worker
    const starters = Math.min(maxInFlight, total);
    for (let i = 0; i < starters; i++) {
      runNext();
    }
  });
}

// ==================== 导出 ====================

module.exports = { mapWithConcurrency };
