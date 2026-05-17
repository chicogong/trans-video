const axios = require('axios');
const config = require('../config');

// ==================== 常量定义 ====================

const SYSTEM_PROMPT_SINGLE =
  'You are a professional translator. Translate the given text accurately while ' +
  'maintaining the original meaning and tone. Only output the translated text without ' +
  'any explanations.';

const SYSTEM_PROMPT_BATCH =
  'You are a professional translator. You will be given a JSON array of texts to ' +
  'translate. Translate every item accurately while maintaining the original meaning ' +
  'and tone. Respond with ONLY a JSON array of translated strings, in the same order ' +
  'and with the same length as the input. Do not add explanations or markdown fences.';

// ==================== 主要功能 ====================

/**
 * 翻译服务 - 对 segments 进行批量翻译
 * 使用大模型进行翻译（支持 OpenAI/Claude/国产大模型等）
 *
 * 非空文本按 config.llm.batchSize 分批，每批一次 chat-completion 调用；
 * 批量调用失败或响应无法解析时，自动回退为该批逐段翻译。
 *
 * @param {Array<{id, start, end, text}>} segments - 来自 ASR 的片段数组
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<Array<{id, start, end, src_text, tgt_text}>>} - 带翻译结果的片段数组
 */
async function translateSegments(segments, sourceLang, targetLang) {
  // Mock 模式：跳过大模型调用，返回本地模拟的翻译结果
  if (config.mockServices) {
    return require('./mock').mockTranslateSegments(segments, sourceLang, targetLang);
  }

  console.log(`[MT] Translating ${segments.length} segments (${sourceLang} -> ${targetLang})`);

  // 1. 归一化为统一结构，并标记每段的源文本是否为空
  const results = segments.map((seg, i) => {
    const srcText = seg.text || seg.src_text || '';
    return {
      id: seg.id ?? i + 1,
      start: seg.start,
      end: seg.end,
      src_text: srcText,
      tgt_text: '',
    };
  });

  // 2. 仅收集非空文本的片段索引，空白片段不送往 LLM
  const pendingIndexes = [];
  for (let i = 0; i < results.length; i++) {
    if (results[i].src_text.trim()) {
      pendingIndexes.push(i);
    }
  }

  if (pendingIndexes.length === 0) {
    console.log('[MT] No non-empty segments to translate');
    return results;
  }

  // 3. 分批翻译
  const batchSize = config.llm.batchSize;
  const totalBatches = Math.ceil(pendingIndexes.length / batchSize);

  for (let b = 0; b < totalBatches; b++) {
    const batchIndexes = pendingIndexes.slice(b * batchSize, (b + 1) * batchSize);
    const batchTexts = batchIndexes.map((idx) => results[idx].src_text);

    console.log(`[MT] Batch ${b + 1}/${totalBatches}: translating ${batchTexts.length} segments`);

    const translations = await translateBatch(batchTexts, sourceLang, targetLang);

    // 按顺序回填到对应片段
    for (let j = 0; j < batchIndexes.length; j++) {
      results[batchIndexes[j]].tgt_text = translations[j];
    }
  }

  console.log('[MT] Translation completed');
  return results;
}

// ==================== 批量翻译与回退 ====================

/**
 * 翻译一批文本，失败或响应异常时回退为逐段翻译
 *
 * @param {Array<string>} texts - 待翻译文本数组（均为非空）
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<Array<string>>} - 与输入等长、同序的译文数组
 */
async function translateBatch(texts, sourceLang, targetLang) {
  try {
    const content = await callLLMBatchTranslate(texts, sourceLang, targetLang);
    const parsed = parseBatchResponse(content);

    if (Array.isArray(parsed) && parsed.length === texts.length) {
      return parsed.map((item) => String(item).trim());
    }

    console.warn(
      `[MT] Batch response length mismatch ` +
        `(expected ${texts.length}, got ${Array.isArray(parsed) ? parsed.length : 'n/a'}), ` +
        'falling back to per-segment translation'
    );
  } catch (error) {
    console.warn(
      `[MT] Batch translation failed (${error.message}), ` +
        'falling back to per-segment translation'
    );
  }

  // 回退：逐段翻译
  return translateOneByOne(texts, sourceLang, targetLang);
}

/**
 * 回退路径：逐段调用单条翻译接口
 */
async function translateOneByOne(texts, sourceLang, targetLang) {
  const translations = [];
  for (let i = 0; i < texts.length; i++) {
    console.log(`[MT] Fallback: translating segment ${i + 1}/${texts.length}`);
    const tgtText = await callLLMTranslate(texts[i], sourceLang, targetLang);
    translations.push(tgtText);
  }
  return translations;
}

// ==================== LLM 调用 ====================

/**
 * 调用大模型批量翻译，请求模型返回 JSON 数组
 *
 * @param {Array<string>} texts - 待翻译文本数组
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<string>} - 模型返回的原始内容
 */
async function callLLMBatchTranslate(texts, sourceLang, targetLang) {
  const sourceLangName = config.languages.names[sourceLang] || sourceLang;
  const targetLangName = config.languages.names[targetLang] || targetLang;

  const prompt =
    `Translate each ${sourceLangName} string in the following JSON array to ` +
    `${targetLangName}. Return ONLY a JSON array of translated strings, same order, ` +
    `same length (${texts.length} items):\n\n${JSON.stringify(texts)}`;

  const response = await postChatCompletion(SYSTEM_PROMPT_BATCH, prompt);
  return response.data.choices[0].message.content;
}

/**
 * 调用大模型进行单条翻译
 * 支持 OpenAI API 兼容接口（OpenAI, Azure OpenAI, 通义千问, 智谱AI, DeepSeek 等）
 *
 * @param {string} text - 待翻译文本
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<string>} - 翻译结果
 */
async function callLLMTranslate(text, sourceLang, targetLang) {
  const sourceLangName = config.languages.names[sourceLang] || sourceLang;
  const targetLangName = config.languages.names[targetLang] || targetLang;

  const prompt =
    `Translate the following ${sourceLangName} text to ${targetLangName}. ` +
    `Only output the translation:\n\n${text}`;

  try {
    const response = await postChatCompletion(SYSTEM_PROMPT_SINGLE, prompt);
    return response.data.choices[0].message.content.trim();
  } catch (error) {
    console.error('[MT] LLM translation failed:', error.message);

    // 如果是 API 错误，尝试获取详细信息
    if (error.response) {
      console.error('[MT] API error details:', error.response.data);
    }

    throw new Error(`LLM translation failed: ${error.message}`);
  }
}

/**
 * 发起一次 chat-completion 请求
 */
function postChatCompletion(systemPrompt, userPrompt) {
  const apiKey = config.llm.apiKey;
  const apiBase = config.llm.apiBase;
  const model = config.llm.model;

  if (!apiKey) {
    throw new Error('Missing LLM API key. Please set LLM_API_KEY environment variable.');
  }

  return axios.post(
    `${apiBase}/chat/completions`,
    {
      model: model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: config.llm.temperature,
      max_tokens: config.llm.maxTokens,
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: config.llm.timeout,
    }
  );
}

// ==================== 响应解析 ====================

/**
 * 解析批量翻译响应为字符串数组
 * 容错处理：去除 ``` / ```json 代码块围栏，截取首个 JSON 数组
 *
 * @param {string} content - 模型返回的原始内容
 * @returns {Array<string>|null} - 解析出的数组；无法解析时返回 null
 */
function parseBatchResponse(content) {
  if (typeof content !== 'string') {
    return null;
  }

  // 去除代码块围栏（```json ... ``` 或 ``` ... ```）
  let cleaned = content.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  cleaned = cleaned.trim();

  // 尝试直接解析
  const direct = tryParseArray(cleaned);
  if (direct) {
    return direct;
  }

  // 回退：截取首个 '[' 到最后一个 ']' 之间的内容
  const first = cleaned.indexOf('[');
  const last = cleaned.lastIndexOf(']');
  if (first !== -1 && last !== -1 && last > first) {
    return tryParseArray(cleaned.slice(first, last + 1));
  }

  return null;
}

/**
 * 尝试将字符串解析为数组，失败返回 null
 */
function tryParseArray(text) {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// ==================== 导出 ====================

module.exports = { translateSegments, callLLMTranslate, parseBatchResponse };
