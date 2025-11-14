const axios = require('axios');

/**
 * 翻译服务 - 对 segments 进行逐段翻译
 * 使用大模型进行翻译（支持 OpenAI/Claude/国产大模型等）
 *
 * @param {Array<{id, start, end, text}>} segments - 来自 ASR 的片段数组
 * @param {string} sourceLang - 源语言代码
 * @param {string} targetLang - 目标语言代码
 * @returns {Promise<Array<{id, start, end, src_text, tgt_text}>>} - 带翻译结果的片段数组
 */
async function translateSegments(segments, sourceLang, targetLang) {
  console.log(`[MT] Translating ${segments.length} segments (${sourceLang} -> ${targetLang})`);

  const results = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const srcText = seg.text || seg.src_text || '';

    if (!srcText.trim()) {
      // 空文本，跳过翻译
      results.push({
        id: seg.id ?? i + 1,
        start: seg.start,
        end: seg.end,
        src_text: srcText,
        tgt_text: '',
      });
      continue;
    }

    // 调用翻译 API
    console.log(`[MT] Translating segment ${i + 1}/${segments.length}: "${srcText.substring(0, 50)}..."`);
    const tgtText = await callLLMTranslate(srcText, sourceLang, targetLang);

    results.push({
      id: seg.id ?? i + 1,
      start: seg.start,
      end: seg.end,
      src_text: srcText,
      tgt_text: tgtText,
    });
  }

  console.log(`[MT] Translation completed`);
  return results;
}

/**
 * 调用大模型进行翻译
 * 支持 OpenAI API 兼容接口（OpenAI, Azure OpenAI, 通义千问, 智谱AI, DeepSeek等）
 *
 * @param {string} text - 待翻译文本
 * @param {string} sourceLang - 源语言
 * @param {string} targetLang - 目标语言
 * @returns {Promise<string>} - 翻译结果
 */
async function callLLMTranslate(text, sourceLang, targetLang) {
  const apiKey = process.env.LLM_API_KEY;
  const apiBase = process.env.LLM_API_BASE || 'https://api.openai.com/v1';
  const model = process.env.LLM_MODEL || 'gpt-4';

  if (!apiKey) {
    throw new Error(
      'Missing LLM API key. ' +
      'Please set LLM_API_KEY environment variable.'
    );
  }

  // 构建翻译 prompt
  const prompt = buildTranslationPrompt(text, sourceLang, targetLang);

  try {
    const response = await axios.post(
      `${apiBase}/chat/completions`,
      {
        model: model,
        messages: [
          {
            role: 'system',
            content: 'You are a professional translator. Translate the given text accurately while maintaining the original meaning and tone. Only output the translated text without any explanations.'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.3,
        max_tokens: 2000,
      },
      {
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000, // 30秒超时
      }
    );

    const translatedText = response.data.choices[0].message.content.trim();
    return translatedText;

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
 * 构建翻译 prompt
 */
function buildTranslationPrompt(text, sourceLang, targetLang) {
  // 语言名称映射
  const langNames = {
    'zh': 'Chinese',
    'zh-CN': 'Simplified Chinese',
    'zh-TW': 'Traditional Chinese',
    'en': 'English',
    'en-US': 'American English',
    'en-GB': 'British English',
    'ja': 'Japanese',
    'ko': 'Korean',
    'fr': 'French',
    'de': 'German',
    'es': 'Spanish',
    'ru': 'Russian',
    'ar': 'Arabic',
  };

  const sourceLangName = langNames[sourceLang] || sourceLang;
  const targetLangName = langNames[targetLang] || targetLang;

  return `Translate the following ${sourceLangName} text to ${targetLangName}. Only output the translation:\n\n${text}`;
}

module.exports = { translateSegments };
