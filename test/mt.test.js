const { test, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

// 离线测试：注入一个假的 API key，使翻译逻辑走到 axios.post（已被 mock），
// 而不会在请求前因缺少凭证而抛错。所有网络请求均被拦截，不产生真实调用。
const config = require('../src/config');
config.llm.apiKey = 'test-fake-llm-key';

const { translateSegments } = require('../src/services/mt');

// ==================== 测试辅助 ====================

// 恢复所有被 mock 的方法，避免测试间互相污染
afterEach(() => {
  mock.restoreAll();
});

/**
 * 判断一次 chat-completion 请求是否为「批量」调用
 * 批量调用的 system 消息要求返回 JSON 数组
 */
function isBatchRequest(body) {
  const systemMsg = body.messages.find((m) => m.role === 'system');
  return /JSON array/i.test(systemMsg.content);
}

/**
 * 构造一次 chat-completion 的成功响应
 */
function chatResponse(content) {
  return {
    data: {
      choices: [{ message: { content } }],
    },
  };
}

// ==================== 批量翻译：顺序映射 ====================

test('batched translation maps each translated string back to the correct segment', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: 'one' },
    { id: 2, start: 1, end: 2, text: 'two' },
    { id: 3, start: 2, end: 3, text: 'three' },
  ];

  mock.method(axios, 'post', async (url, body) => {
    assert.ok(url.endsWith('/chat/completions'), 'should hit the chat completions endpoint');
    assert.ok(isBatchRequest(body), 'three segments should be sent as a single batch');
    // 模型返回与输入同序、同长的 JSON 数组
    return chatResponse(JSON.stringify(['ONE', 'TWO', 'THREE']));
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.equal(out.length, 3);
  for (const seg of out) {
    assert.deepEqual(Object.keys(seg).sort(), ['end', 'id', 'src_text', 'start', 'tgt_text']);
  }
  assert.deepEqual(
    out.map((s) => s.tgt_text),
    ['ONE', 'TWO', 'THREE']
  );
  assert.deepEqual(
    out.map((s) => s.src_text),
    ['one', 'two', 'three']
  );
  assert.deepEqual(out[1], {
    id: 2,
    start: 1,
    end: 2,
    src_text: 'two',
    tgt_text: 'TWO',
  });
});

test('batched translation strips markdown fences from the JSON array response', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: 'hello' },
    { id: 2, start: 1, end: 2, text: 'world' },
  ];

  mock.method(axios, 'post', async () => {
    return chatResponse('```json\n["你好", "世界"]\n```');
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.deepEqual(
    out.map((s) => s.tgt_text),
    ['你好', '世界']
  );
});

// ==================== 空白片段跳过 ====================

test('empty/whitespace segments are skipped and get tgt_text of empty string', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: '' },
    { id: 2, start: 1, end: 2, text: 'real text' },
    { id: 3, start: 2, end: 3, text: '   ' },
  ];

  // 捕获每次请求中实际发往 LLM 的文本（批量调用为 JSON 数组，单条为纯文本）
  const sentBatches = [];
  mock.method(axios, 'post', async (url, body) => {
    const userMsg = body.messages.find((m) => m.role === 'user');
    if (isBatchRequest(body)) {
      // 批量 prompt 内嵌一个 JSON 数组，截取并解析它
      const arrText = userMsg.content.slice(
        userMsg.content.indexOf('['),
        userMsg.content.lastIndexOf(']') + 1
      );
      sentBatches.push(JSON.parse(arrText));
    }
    return chatResponse(JSON.stringify(['translated']));
  });

  const out = await translateSegments(segments, 'en', 'zh');

  // 空白片段不应送往 LLM：批量请求体里应只包含非空文本
  assert.equal(sentBatches.length, 1, 'a single batch should be sent');
  assert.deepEqual(
    sentBatches[0],
    ['real text'],
    'only the non-empty segment text should be sent to the LLM'
  );

  assert.equal(out.length, 3);
  assert.equal(out[0].tgt_text, '');
  assert.equal(out[0].src_text, '');
  assert.equal(out[1].tgt_text, 'translated');
  assert.equal(out[2].tgt_text, '');
  assert.equal(out[2].src_text, '   ');
});

test('all-empty input resolves without any network call', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: '' },
    { id: 2, start: 1, end: 2, text: '  ' },
  ];

  let called = false;
  mock.method(axios, 'post', async () => {
    called = true;
    return chatResponse('[]');
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.equal(called, false, 'no LLM call should be made for all-empty input');
  assert.deepEqual(
    out.map((s) => s.tgt_text),
    ['', '']
  );
});

// ==================== 回退路径 ====================

test('falls back to per-segment translation when the batch response is malformed', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: 'alpha' },
    { id: 2, start: 1, end: 2, text: 'beta' },
  ];

  const calls = { batch: 0, single: 0 };

  mock.method(axios, 'post', async (url, body) => {
    if (isBatchRequest(body)) {
      calls.batch += 1;
      // 批量调用返回无法解析为数组的内容
      return chatResponse('Sorry, I cannot produce JSON right now.');
    }
    // 单条回退调用返回正常译文
    calls.single += 1;
    const userMsg = body.messages.find((m) => m.role === 'user');
    if (userMsg.content.includes('alpha')) {
      return chatResponse('ALPHA');
    }
    return chatResponse('BETA');
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.equal(calls.batch, 1, 'should attempt the batch call once');
  assert.equal(calls.single, 2, 'should fall back to one call per segment');
  assert.deepEqual(
    out.map((s) => s.tgt_text),
    ['ALPHA', 'BETA']
  );
});

test('falls back when the batch response array length does not match', async () => {
  const segments = [
    { id: 1, start: 0, end: 1, text: 'a' },
    { id: 2, start: 1, end: 2, text: 'b' },
    { id: 3, start: 2, end: 3, text: 'c' },
  ];

  const calls = { batch: 0, single: 0 };

  mock.method(axios, 'post', async (url, body) => {
    if (isBatchRequest(body)) {
      calls.batch += 1;
      // 长度不匹配（返回 2 条，期望 3 条）
      return chatResponse(JSON.stringify(['A', 'B']));
    }
    calls.single += 1;
    const userMsg = body.messages.find((m) => m.role === 'user');
    const text = userMsg.content.trim().slice(-1);
    return chatResponse(text.toUpperCase());
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.equal(calls.batch, 1);
  assert.equal(calls.single, 3);
  assert.deepEqual(
    out.map((s) => s.tgt_text),
    ['A', 'B', 'C']
  );
});

test('translateSegments does not reject when the batch call throws', async () => {
  const segments = [{ id: 1, start: 0, end: 1, text: 'resilient' }];

  let single = 0;
  mock.method(axios, 'post', async (url, body) => {
    if (isBatchRequest(body)) {
      throw new Error('network down');
    }
    single += 1;
    return chatResponse('RESILIENT');
  });

  const out = await translateSegments(segments, 'en', 'zh');

  assert.equal(single, 1, 'should recover via the per-segment fallback');
  assert.equal(out[0].tgt_text, 'RESILIENT');
});
