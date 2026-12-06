// Turns OCR text into structured receipt lines (used for the Tesseract path),
// and finalizes any receipt (both OCR paths): mapping, sizes, normalized prices, checks.
import { classifyLine, findMapping, cleanKey } from './mapping.js';
import { normalizedPrice, parseSize, canonicalUnit } from './normalize.js';

const PRICE_END = /(-?)\$?\s?(\d{1,4}[.,]\d{2})\s?(-?)\s*([A-Z]{0,3})\s*$/; // "5.99 HC", "1.00-", "-1.00"
const WEIGHT = /(\d+(?:[.,]\d+)?)\s*(kg|lb|lbs|g)\s*@\s*\$?\s?(\d+(?:[.,]\d+)?)\s*\/\s*(kg|lb|lbs|100\s?g|g)/i;
const MULTI_FOR = /(\d+)\s*@\s*(\d+)\s*\/\s*\$?\s?(\d+(?:[.,]\d+)?)/;       // "2 @ 2/$5.00"
const MULTI_EACH = /^\s*(\d+)\s*@\s*\$?\s?(\d+(?:[.,]\d+)?)\b/;              // "3 @ $2.49"

export const STORES = [
  ['No Frills', /NO\s?FRILLS/i], ['Loblaws', /LOBLAW/i], ['Real Canadian Superstore', /SUPERSTORE|RCSS/i],
  ['Zehrs', /ZEHRS/i], ['Fortinos', /FORTINO/i], ['Valu-mart', /VALU-?MART/i], ['Your Independent Grocer', /INDEPENDENT/i],
  ['Shoppers Drug Mart', /SHOPPERS/i], ['Metro', /\bMETRO\b/i], ['Food Basics', /FOOD\s?BASICS/i],
  ['Sobeys', /SOBEYS/i], ['FreshCo', /FRESHCO/i], ['Foodland', /FOODLAND/i], ['Longo\'s', /LONGO/i],
  ['Walmart', /WAL-?MART/i], ['Costco', /COSTCO/i], ['Farm Boy', /FARM\s?BOY/i], ['Giant Tiger', /GIANT\s?TIGER/i],
  ['Adonis', /ADONIS/i], ['T&T', /T\s?&\s?T/i], ['Maxi', /\bMAXI\b/i], ['IGA', /\bIGA\b/i], ['Save-On-Foods', /SAVE-?ON/i],
];

const num = (s) => Number(String(s).replace(',', '.'));

export function detectStore(text) {
  for (const [name, re] of STORES) if (re.test(text)) return name;
  return '';
}

// Returns { date: 'YYYY-MM-DD' | '', ambiguous: bool }
export function detectDate(text) {
  let m = text.match(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/);
  if (m) return { date: iso(m[1], m[2], m[3]), ambiguous: false };
  m = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (m) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const a = +m[1], b = +m[2];
    if (a > 12) return { date: iso(y, b, a), ambiguous: false };          // DD/MM
    if (b > 12) return { date: iso(y, a, b), ambiguous: false };          // MM/DD
    return { date: iso(y, b, a), ambiguous: true };                        // assume DD/MM, flag it
  }
  const months = 'JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC';
  m = text.match(new RegExp(`\\b(${months})[A-Z]*\\.?\\s+(\\d{1,2}),?\\s+(20\\d{2})`, 'i'));
  if (m) return { date: iso(m[3], months.split('|').indexOf(m[1].slice(0, 3).toUpperCase()) + 1, m[2]), ambiguous: false };
  return { date: '', ambiguous: false };
}
function iso(y, mo, d) {
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function blankLine(raw) {
  return { raw_text: raw.trim(), description: '', qty: 1, qty_unit: 'ea', unit_price: '', size_value: '', size_unit: '',
    line_total: '', discount: 0, deposit_fee: 0, tax_flag: '', line_type: 'item', confidence: 'medium', notes: '' };
}

/** Parse plain OCR text into a draft receipt. */
export function parseReceiptText(text) {
  const rawLines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const receipt = { store: detectStore(text), ...(() => { const d = detectDate(text); return { date: d.date, date_ambiguous: d.ambiguous }; })(),
    subtotal: '', tax: '', total: '', lines: [] };
  let last = null;      // last product line
  let pending = null;   // product description waiting for its price/weight line

  for (const raw of rawLines) {
    const type = classifyLine(raw);
    const pm = raw.match(PRICE_END);
    const amount = pm ? num(pm[2]) * (pm[1] === '-' || pm[3] === '-' ? -1 : 1) : null;

    if (type === 'subtotal') { if (pm) receipt.subtotal = Math.abs(amount); continue; }
    if (type === 'total') { if (pm) receipt.total = Math.abs(amount); continue; }
    if (type === 'tax') { if (pm) receipt.tax = (Number(receipt.tax) || 0) + Math.abs(amount); continue; }
    if (type === 'payment' || type === 'loyalty') continue;
    if ((type === 'deposit' || type === 'eco_fee') && pm) {
      if (last) { last.deposit_fee = round2((Number(last.deposit_fee) || 0) + Math.abs(amount)); last.notes = addNote(last.notes, raw); }
      continue;
    }
    if (type === 'discount' || (amount !== null && amount < 0)) {
      if (last && pm) {
        last.discount = round2((Number(last.discount) || 0) + Math.abs(amount));
        last.line_total = round2(Number(last.line_total) - Math.abs(amount));
        last.notes = addNote(last.notes, raw);
      }
      continue;
    }

    // Weight line: "1.235 kg @ $1.52/kg   1.88"
    const wm = raw.match(WEIGHT);
    if (wm) {
      const target = pending || last;
      if (!target) continue;
      let w = num(wm[1]), wu = canonicalUnit(wm[2]);
      let rate = num(wm[3]); let ru = wm[4].toLowerCase().replace(/\s/g, '');
      target.qty = w; target.qty_unit = wu;
      target.unit_price = rate; target.notes = addNote(target.notes, `rate $${rate}/${ru}`);
      if (pm) target.line_total = amount; else target.line_total = round2(w * rate);
      if (target === pending) { receipt.lines.push(pending); last = pending; pending = null; }
      continue;
    }
    // Multi-buy "2 @ 2/$5.00" or "3 @ $2.49"
    const mf = raw.match(MULTI_FOR); const me = !mf && raw.match(MULTI_EACH);
    if ((mf || me) && (pending || last) && raw.replace(MULTI_FOR, '').replace(MULTI_EACH, '').replace(PRICE_END, '').trim().length < 3) {
      const target = pending || last;
      target.qty = +(mf ? mf[1] : me[1]);
      target.unit_price = mf ? round2(num(mf[3]) / +mf[2]) : num(me[2]);
      target.notes = addNote(target.notes, mf ? `multi-buy ${mf[2]} for $${mf[3]}` : '');
      target.line_total = pm ? amount : round2(target.qty * target.unit_price);
      if (target === pending) { receipt.lines.push(pending); last = pending; pending = null; }
      continue;
    }

    if (pm) {
      const desc = raw.replace(PRICE_END, '').replace(/\b\d{6,}\b/g, '').trim();
      if (!desc || desc.length < 2) {
        // bare price on its own line belongs to the pending description
        if (pending) { pending.line_total = amount; receipt.lines.push(pending); last = pending; pending = null; }
        continue;
      }
      if (pending) { pending.confidence = 'low'; receipt.lines.push(pending); }
      const line = blankLine(raw);
      line.description = desc; line.line_total = amount; line.unit_price = amount; line.tax_flag = pm[4] || '';
      receipt.lines.push(line); last = line; pending = null;
    } else if (/[A-Z]{3,}/i.test(raw) && type === 'item') {
      // A previous description that never got a price: keep it (flagged) once items have started; drop header text before that.
      if (pending && receipt.lines.length) { pending.confidence = 'low'; receipt.lines.push(pending); }
      pending = blankLine(raw); pending.description = raw.replace(/\b\d{6,}\b/g, '').trim();
    }
  }
  if (pending && pending.line_total !== '') receipt.lines.push(pending);
  return receipt;
}

function addNote(n, s) { return s ? (n ? `${n}; ${s}` : s) : n; }
function round2(n) { return Math.round(n * 100) / 100; }

/**
 * Fill canonical names, sizes and normalized prices; run consistency checks.
 * Works on receipts from either OCR engine. Mutates and returns the receipt.
 */
export function finalizeReceipt(receipt, mappings) {
  for (const l of receipt.lines) {
    l.description = l.description || l.raw_text;
    if (!l.canonical_name) {
      // Try the receipt's own abbreviation first (what mappings are written against), then the expanded description.
      const m = findMapping(l.raw_text, receipt.store, mappings) || findMapping(l.description, receipt.store, mappings);
      if (m && m.category === 'Unmapped') {
        l.notes = l.notes ? `${l.notes}; brand: ${m.canonical_name}` : `brand: ${m.canonical_name}`; l.canonical_name = '';
      } else if (m) {
        l.canonical_name = m.canonical_name; l.category = l.category || m.category;
        if (!l.size_value && m.size_value) { l.size_value = m.size_value; l.size_unit = m.size_unit; }
        l.mapped_by = cleanKey(m.pattern);
      } else {
        l.canonical_name = ''; l.category = l.category || 'Unmapped';
      }
    }
    if (!l.size_value && canonicalUnit(l.qty_unit) === 'ea') {
      const s = parseSize(l.description);
      if (s) { l.size_value = s.value; l.size_unit = s.unit; }
    }
    Object.assign(l, normalizedPrice(l));
    l.flags = lineFlags(l);
  }
  receipt.checks = receiptChecks(receipt);
  return receipt;
}

export function lineFlags(l) {
  const f = [];
  if (l.line_total === '' || !isFinite(Number(l.line_total))) f.push('missing price');
  if (!l.canonical_name) f.push('unmapped');
  if (l.confidence === 'low') f.push('low OCR confidence');
  if (l.qty_unit !== 'ea' && !(Number(l.qty) > 0)) f.push('missing weight');
  return f;
}

// Compare the sum of lines (+ fees + tax) against the printed total. Tolerance $0.05.
export function receiptChecks(r) {
  const items = r.lines.reduce((s, l) => s + (Number(l.line_total) || 0), 0);
  const fees = r.lines.reduce((s, l) => s + (Number(l.deposit_fee) || 0), 0);
  const tax = Number(r.tax) || 0;
  const computed = Math.round((items + fees + tax) * 100) / 100;
  const total = Number(r.total) || 0;
  const diff = total ? Math.round((total - computed) * 100) / 100 : null;
  return { items_sum: Math.round(items * 100) / 100, fees_sum: Math.round(fees * 100) / 100, tax, computed_total: computed,
    printed_total: total || '', difference: diff, ok: diff !== null && Math.abs(diff) <= 0.05 };
}
