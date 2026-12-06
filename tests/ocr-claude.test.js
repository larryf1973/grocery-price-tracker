import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResponse, extractWithClaude } from '../js/ocr-claude.js';

const receipt = { store: 'Metro', store_location: '', date: '2026-11-30', subtotal: 6.79, tax: null, total: 6.79,
  lines: [{ raw_text: 'MLK 2% 4L', description: 'Milk 2% 4 L', qty: 1, qty_unit: 'ea', unit_price: null, size_value: 4, size_unit: 'L',
    line_total: 6.79, discount: 0, deposit_fee: 0, tax_flag: '', category: 'Dairy', confidence: 'high', notes: '' }] };
const ok = (model = 'claude-opus-5-5') => ({ model, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 20 },
  content: [{ type: 'text', text: JSON.stringify(receipt) }] });

test('parseResponse maps nulls to blanks and keeps the line contract', () => {
  const r = parseResponse(ok(), 'claude-opus-5-5');
  assert.equal(r.tax, ''); assert.equal(r.lines[0].unit_price, ''); assert.equal(r.lines[0].line_type, 'item');
  assert.equal(r.ocr_engine, 'claude-opus-5-5');
});
test('parseResponse reports refusal, truncation and bad JSON', () => {
  assert.throws(() => parseResponse({ stop_reason: 'refusal', content: [] }), /declined/);
  assert.throws(() => parseResponse({ stop_reason: 'max_tokens', content: [] }), /too long/);
  assert.throws(() => parseResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{oops' }] }), /JSON/);
});

// Minimal browser stand-ins so extractWithClaude can run under Node.
function withBrowserStubs(fetchImpl, fn) {
  const saved = { fetch: globalThis.fetch, cib: globalThis.createImageBitmap, doc: globalThis.document };
  globalThis.fetch = fetchImpl;
  globalThis.createImageBitmap = async () => ({ width: 800, height: 1000 });
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,QUJD' }) };
  return fn().finally(() => { globalThis.fetch = saved.fetch; globalThis.createImageBitmap = saved.cib; globalThis.document = saved.doc; });
}

test('extractWithClaude sends the right headers and body, with server-side fallback on Opus 5.5', () =>
  withBrowserStubs(async (url, init) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    const h = init.headers, b = JSON.parse(init.body);
    assert.equal(h['x-api-key'], 'sk-test');
    assert.equal(h['anthropic-version'], '2026-10-21');
    assert.equal(h['anthropic-dangerous-direct-browser-access'], 'true');
    assert.equal(h['anthropic-beta'], 'server-side-fallback-2026-07-01');
    assert.equal(b.fallbacks, 'default'); assert.equal(b.model, 'claude-opus-5-5');
    assert.equal(b.output_config.format.type, 'json_schema');
    assert.equal(b.messages[0].content[0].type, 'image');
    return { ok: true, json: async () => ok() };
  }, async () => {
    const r = await extractWithClaude({}, { apiKey: 'sk-test', model: 'claude-opus-5-5' });
    assert.equal(r.lines.length, 1);
  }));

test('Haiku 5.5 gets no fallback beta; 529 is retried then succeeds', () => {
  let calls = 0;
  return withBrowserStubs(async (url, init) => {
    calls++;
    assert.equal(init.headers['anthropic-beta'], undefined);
    assert.equal(JSON.parse(init.body).fallbacks, undefined);
    if (calls === 1) return { ok: false, status: 529, statusText: 'Overloaded', headers: { get: () => '0.01' }, json: async () => ({ error: { message: 'Overloaded' } }) };
    return { ok: true, json: async () => ok('claude-haiku-5-5') };
  }, async () => {
    const r = await extractWithClaude({}, { apiKey: 'sk-test', model: 'claude-haiku-5-5' });
    assert.equal(calls, 2); assert.equal(r.ocr_engine, 'claude-haiku-5-5');
  });
});

test('401 gives a clear key error without retrying', () => {
  let calls = 0;
  return withBrowserStubs(async () => { calls++; return { ok: false, status: 401, statusText: '', headers: { get: () => null }, json: async () => ({}) }; },
    async () => {
      await assert.rejects(extractWithClaude({}, { apiKey: 'bad', model: 'claude-opus-5-5' }), /rejected the API key/);
      assert.equal(calls, 1);
    });
});
