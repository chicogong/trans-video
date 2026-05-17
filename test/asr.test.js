const { test } = require('node:test');
const assert = require('node:assert/strict');

const { generateTencentSignature, parseASRResult } = require('../src/services/asr');

// ==================== generateTencentSignature ====================

/**
 * 构造一组固定的签名输入，便于断言确定性
 */
function fixedSignatureInput() {
  return {
    secretId: 'AKIDFAKE1234567890',
    secretKey: 'FAKESECRETKEY0987654321',
    service: 'asr',
    endpoint: 'asr.tencentcloudapi.com',
    action: 'CreateRecTask',
    version: '2019-06-14',
    region: 'ap-guangzhou',
    timestamp: 1700000000,
    date: '2023-11-14',
    payload: JSON.stringify({ EngineModelType: '16k_zh', ChannelNum: 1 }),
  };
}

test('generateTencentSignature returns a well-formed TC3-HMAC-SHA256 header', () => {
  const auth = generateTencentSignature(fixedSignatureInput());

  assert.equal(typeof auth, 'string');
  assert.ok(
    auth.startsWith('TC3-HMAC-SHA256 Credential='),
    'should start with the TC3 credential prefix'
  );
  assert.ok(auth.includes('SignedHeaders=content-type;host'), 'should declare the signed headers');

  const match = auth.match(/Signature=([0-9a-f]+)/);
  assert.ok(match, 'should contain a Signature= field');
  assert.equal(match[1].length, 64, 'signature should be 64 hex chars');
});

test('generateTencentSignature is deterministic for identical inputs', () => {
  const a = generateTencentSignature(fixedSignatureInput());
  const b = generateTencentSignature(fixedSignatureInput());
  assert.equal(a, b);
});

test('generateTencentSignature changes when the payload changes', () => {
  const base = generateTencentSignature(fixedSignatureInput());

  const altered = fixedSignatureInput();
  altered.payload = JSON.stringify({ EngineModelType: '16k_en', ChannelNum: 1 });
  const changed = generateTencentSignature(altered);

  assert.notEqual(base, changed);
});

// ==================== parseASRResult ====================

test('parseASRResult converts ResultDetail to segments with ms->seconds', () => {
  const result = {
    ResultDetail: [
      { StartMs: 0, EndMs: 1500, FinalSentence: 'Hello world' },
      { StartMs: 1500, EndMs: 4200, FinalSentence: 'Second sentence' },
    ],
  };

  const { segments } = parseASRResult(result);

  assert.equal(segments.length, 2);
  assert.deepEqual(segments[0], { id: 1, start: 0, end: 1.5, text: 'Hello world' });
  assert.deepEqual(segments[1], {
    id: 2,
    start: 1.5,
    end: 4.2,
    text: 'Second sentence',
  });
});

test('parseASRResult assigns sequential ids starting from 1 and skips empty sentences', () => {
  const result = {
    ResultDetail: [
      { StartMs: 0, EndMs: 1000, FinalSentence: 'first' },
      { StartMs: 1000, EndMs: 2000, FinalSentence: '   ' },
      { StartMs: 2000, EndMs: 3000, FinalSentence: '' },
      { StartMs: 3000, EndMs: 4000, FinalSentence: 'second' },
    ],
  };

  const { segments } = parseASRResult(result);

  assert.equal(segments.length, 2);
  assert.deepEqual(
    segments.map((s) => s.id),
    [1, 2]
  );
  assert.deepEqual(
    segments.map((s) => s.text),
    ['first', 'second']
  );
});

test('parseASRResult trims whitespace from FinalSentence', () => {
  const result = {
    ResultDetail: [{ StartMs: 0, EndMs: 1000, FinalSentence: '  padded text  ' }],
  };

  const { segments } = parseASRResult(result);

  assert.equal(segments[0].text, 'padded text');
});

test('parseASRResult returns empty segments for empty ResultDetail', () => {
  assert.deepEqual(parseASRResult({ ResultDetail: [] }), { segments: [] });
});

test('parseASRResult returns empty segments for missing ResultDetail', () => {
  assert.deepEqual(parseASRResult({}), { segments: [] });
});
