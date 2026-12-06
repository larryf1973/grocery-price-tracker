import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizedPrice, toBase, parseSize, LB_TO_KG } from '../js/normalize.js';
import { parseReceiptText, finalizeReceipt, detectDate } from '../js/parser.js';
import { findMapping, seedAsObjects } from '../js/mapping.js';
import { productSummaries, inflationIndex, shrinkflation } from '../js/analysis.js';

test('normalized price by weight in kg', () => {
  const r = normalizedPrice({ line_total: 1.88, qty: 1.235, qty_unit: 'kg' });
  assert.deepEqual([r.normalized_price, r.normalized_unit], [1.52, '$/kg']);
});
test('lb is converted to kg and flagged', () => {
  const r = normalizedPrice({ line_total: 3.29, qty: 1, qty_unit: 'lb' });
  assert.equal(r.normalized_unit, '$/kg');
  assert.equal(r.normalized_price, Math.round((3.29 / LB_TO_KG) * 100) / 100); // 7.25
  assert.match(r.conversion_note, /lb→kg/);
});
test('packaged size: 2 x 900 g', () => {
  const r = normalizedPrice({ line_total: 5.0, qty: 2, qty_unit: 'ea', size_value: 900, size_unit: 'g' });
  assert.deepEqual([r.normalized_price, r.normalized_unit], [2.78, '$/kg']);
});
test('volume: 4 L milk', () => {
  assert.equal(normalizedPrice({ line_total: 6.49, qty: 1, qty_unit: 'ea', size_value: 4, size_unit: 'L' }).normalized_price, 1.62);
});
test('parseSize', () => {
  assert.deepEqual(parseSize('MLK 2% 4L'), { value: 4, unit: 'L' });
  assert.deepEqual(parseSize('PASTA 900G'), { value: 900, unit: 'g' });
  assert.equal(toBase(500, 'ml').value, 0.5);
});
test('date detection', () => {
  assert.deepEqual(detectDate('2026/11/28 14:32'), { date: '2026-11-28', ambiguous: false });
  assert.deepEqual(detectDate('28/11/26'), { date: '2026-11-28', ambiguous: false });
  assert.equal(detectDate('05/06/26').ambiguous, true);
});
test('mapping prefers longer, exact patterns', () => {
  const m = seedAsObjects();
  assert.equal(findMapping('MLK 2% 4L 06038318', 'No Frills', m).canonical_name, 'Milk 2%');
  assert.equal(findMapping('CKN BRST BNLS', '', m).canonical_name, 'Chicken Breast, Boneless Skinless');
  assert.equal(findMapping('KS WATER', 'Walmart', m), null); // KS is Costco-only
});
test('parse sample No Frills receipt end to end', () => {
  const text = readFileSync(new URL('../sample/nofrills-sample.txt', import.meta.url), 'utf8');
  const r = finalizeReceipt(parseReceiptText(text), seedAsObjects());
  assert.equal(r.store, 'No Frills');
  assert.equal(r.date, '2026-11-28');
  const names = r.lines.map((l) => l.description);
  assert.deepEqual(names, ['BANANAS', 'MLK 2% 4L', 'NN PASTA SPAG 900G', 'CKN BRST BNLS', 'GV COLA 2L', 'BTR SLTD']);
  const ban = r.lines[0];
  assert.equal(ban.qty, 1.235); assert.equal(ban.normalized_price, 1.52);
  const pasta = r.lines[2];
  assert.equal(pasta.qty, 2); assert.equal(pasta.line_total, 5.0); assert.equal(pasta.normalized_unit, '$/kg');
  const chicken = r.lines[3];
  assert.equal(chicken.discount, 2); assert.equal(chicken.line_total, 10.51);
  assert.equal(r.lines[4].deposit_fee, 0.25);
  assert.equal(r.total, 32.4);
  assert.equal(pasta.canonical_name, 'Pasta, Spaghetti');
  assert.equal(r.lines[4].canonical_name, ''); // GV is a Walmart brand; no match at No Frills
  assert.equal(r.checks.ok, true, JSON.stringify(r.checks));
});
test('analysis: summaries, inflation index, shrinkflation', () => {
  const L = (date, price, extra = {}) => ({ date, canonical_name: 'Butter, Salted', normalized_price: price, normalized_unit: '$/kg',
    line_total: price * 0.454, store: 'Metro', category: 'Dairy', size_value: 454, size_unit: 'g', qty: 1, ...extra });
  const lines = [L('2026-01-10', 13.0), L('2026-02-10', 14.3), L('2026-03-10', 13.0, { store: 'No Frills' })];
  const s = productSummaries(lines)[0];
  assert.equal(s.count, 3); assert.equal(s.median, 13); assert.equal(s.best_store, 'No Frills (13)');
  const idx = inflationIndex(lines);
  assert.equal(idx[0].index, 100); assert.equal(idx[1].index, 110);
  const shrink = shrinkflation([
    { canonical_name: 'Coffee', size_value: 925, size_unit: 'g', line_total: 15.99, qty: 1, date: '2026-01-01' },
    { canonical_name: 'Coffee', size_value: 850, size_unit: 'g', line_total: 15.99, qty: 1, date: '2026-05-01' },
  ]);
  assert.equal(shrink.length, 1); assert.equal(shrink[0].unit_price_increase_pct, 8.8);
});
