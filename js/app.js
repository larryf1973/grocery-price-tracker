// Grocery Price Tracker — UI controller (vanilla JS, no build step).
import { MODELS, extractWithClaude } from './ocr-claude.js';
import { extractWithTesseract } from './ocr-tesseract.js';
import { finalizeReceipt, receiptChecks, lineFlags } from './parser.js';
import { normalizedPrice } from './normalize.js';
import { seedAsObjects, cleanKey } from './mapping.js';
import { SheetStore, HEADERS, isSignedIn, signIn } from './sheets.js';
import * as A from './analysis.js';

// ---------- state ----------
const LS = { settings: 'gpt.settings', cache: 'gpt.cache', pending: 'gpt.pending' };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const settings = Object.assign({ apiKey: '', model: 'claude-opus-5-5', engine: 'claude', clientId: '', sheetId: '' }, load(LS.settings, {}));
const cache = Object.assign({ receipts: [], lines: [], products: [], syncedAt: '' }, load(LS.cache, {}));
let pending = load(LS.pending, []);
let draft = null;          // receipt under review
let draftImage = '';       // object URL of the photo
let currentView = 'scan';
let selectedProduct = null;
let sortState = {};

const store = () => (settings.sheetId && settings.clientId ? new SheetStore(settings.sheetId, settings.clientId) : null);
const mappings = () => {
  const user = cache.products.filter((p) => p.pattern && p.canonical_name)
    .map((p) => ({ ...p, user: p.notes !== 'seed' }));
  return user.length ? user : seedAsObjects();
};

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => (v === '' || v === null || v === undefined || !isFinite(Number(v)) ? '' : Number(v).toFixed(2));
const pct = (v) => (v === '' || !isFinite(Number(v)) ? '' : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%</span>`);
const today = () => new Date().toLocaleDateString('en-CA');
const rid = (date) => `R-${(date || today()).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function setStatus() {
  const s = $('#sync-status');
  if (!settings.sheetId) s.textContent = 'No sheet linked';
  else s.textContent = (isSignedIn() ? 'Connected' : 'Sheet linked') + (pending.length ? ` · ${pending.length} unsaved` : '');
}
function sortable(rows, tableId) {
  const st = sortState[tableId]; if (!st) return rows;
  return [...rows].sort((a, b) => {
    const x = a[st.key], y = b[st.key];
    const nx = Number(x), ny = Number(y);
    const c = x !== '' && y !== '' && isFinite(nx) && isFinite(ny) ? nx - ny : String(x).localeCompare(String(y));
    return st.dir * c;
  });
}
function th(tableId, key, label, cls = '') {
  const st = sortState[tableId]; const arrow = st?.key === key ? (st.dir > 0 ? ' ▲' : ' ▼') : '';
  return `<th class="${cls}" data-sort="${tableId}|${key}">${esc(label)}${arrow}</th>`;
}
document.addEventListener('click', (e) => {
  const h = e.target.closest('th[data-sort]'); if (!h) return;
  const [t, k] = h.dataset.sort.split('|');
  sortState[t] = { key: k, dir: sortState[t]?.key === k ? -sortState[t].dir : 1 };
  render();
});

// ---------- navigation ----------
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]'); if (!b) return;
  go(b.dataset.view);
});
function go(view) {
  currentView = view;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  render();
}
function render() {
  const v = $('#view');
  const views = { scan: viewScan, review: viewReview, history: viewHistory, insights: viewInsights, products: viewProducts, settings: viewSettings };
  v.innerHTML = views[currentView]();
  bind[currentView]?.(v);
  setStatus();
}
const bind = {};

// ---------- Scan ----------
function viewScan() {
  const needsSetup = (settings.engine === 'claude' && !settings.apiKey) || !settings.sheetId;
  return `
  ${needsSetup ? `<div class="card warn">Finish setup first: ${!settings.sheetId ? 'link a Google Sheet' : ''}${!settings.sheetId && settings.engine === 'claude' && !settings.apiKey ? ' and ' : ''}${settings.engine === 'claude' && !settings.apiKey ? 'add your Anthropic API key' : ''} in <button class="link" data-go="settings">Settings</button>. You can still scan and review now.</div>` : ''}
  ${pending.length ? `<div class="card warn">${pending.length} receipt(s) saved on this device only. <button class="btn secondary" id="retry">Save to Google Sheets</button></div>` : ''}
  <div class="card">
    <h2>Scan a receipt</h2>
    <p class="muted">Take the photo flat, in good light, with the whole receipt in frame. Long receipts are split automatically.</p>
    <div class="row">
      <label>Photo <input type="file" id="file" accept="image/*" capture="environment"></label>
      <label>OCR engine
        <select id="engine">
          <option value="claude" ${settings.engine === 'claude' ? 'selected' : ''}>Claude vision (${esc(MODELS.find((m) => m.id === settings.model)?.label.split(' (')[0] || settings.model)})</option>
          <option value="tesseract" ${settings.engine === 'tesseract' ? 'selected' : ''}>Tesseract (free, on device, less accurate)</option>
        </select>
      </label>
      <button class="btn" id="read" disabled>Read receipt</button>
      <button class="btn secondary" id="manual">Enter manually</button>
    </div>
    <div id="scan-status" class="muted" style="margin-top:10px"></div>
  </div>`;
}
bind.scan = (v) => {
  let file = null;
  v.querySelector('[data-go]')?.addEventListener('click', () => go('settings'));
  $('#retry', v)?.addEventListener('click', flushPending);
  $('#file', v).addEventListener('change', (e) => { file = e.target.files[0]; $('#read', v).disabled = !file; });
  $('#engine', v).addEventListener('change', (e) => { settings.engine = e.target.value; save(LS.settings, settings); });
  $('#manual', v).addEventListener('click', () => {
    draft = finalizeReceipt({ store: '', store_location: '', date: today(), subtotal: '', tax: '', total: '', lines: [], ocr_engine: 'manual' }, mappings());
    draftImage = ''; go('review');
  });
  $('#read', v).addEventListener('click', async () => {
    const status = $('#scan-status', v); const btn = $('#read', v);
    btn.disabled = true; status.innerHTML = '<span class="spinner"></span> Reading receipt… (Claude takes 10–40 s; Tesseract downloads ~10 MB the first time)';
    try {
      const raw = settings.engine === 'claude'
        ? await extractWithClaude(file, { apiKey: settings.apiKey, model: settings.model })
        : await extractWithTesseract(file);
      draft = finalizeReceipt(raw, mappings());
      if (draftImage) URL.revokeObjectURL(draftImage);
      draftImage = URL.createObjectURL(file);
      go('review');
    } catch (err) {
      console.error(err); status.innerHTML = `<div class="bad">${esc(err.message)}</div>`; btn.disabled = false;
    }
  });
};

// ---------- Review ----------
const QTY_UNITS = ['ea', 'kg', 'g', 'lb'];
const SIZE_UNITS = ['', 'g', 'kg', 'mL', 'L', 'ea', 'lb', 'oz'];
const CATS = ['Produce', 'Dairy', 'Meat', 'Seafood', 'Bakery', 'Deli', 'Frozen', 'Pantry', 'Snacks', 'Beverages', 'Household', 'Personal Care', 'Baby', 'Pet', 'Other', 'Unmapped'];
const opt = (list, val) => list.map((u) => `<option ${String(u) === String(val ?? '') ? 'selected' : ''}>${esc(u)}</option>`).join('');

function checksHtml(c) {
  if (!c.printed_total) return `<div class="warn">No printed total captured. Lines + fees + tax = $${money(c.computed_total)}. Enter the receipt total to check.</div>`;
  return c.ok
    ? `<div class="ok">Lines $${money(c.items_sum)} + fees $${money(c.fees_sum)} + tax $${money(c.tax)} = $${money(c.computed_total)}, matches the printed total.</div>`
    : `<div class="bad">Lines $${money(c.items_sum)} + fees $${money(c.fees_sum)} + tax $${money(c.tax)} = $${money(c.computed_total)}, printed total $${money(c.printed_total)} (${c.difference > 0 ? 'receipt is' : 'lines are'} $${money(Math.abs(c.difference))} higher). Check for a missed or misread line.</div>`;
}
function lineRow(l, i) {
  return `<tr data-i="${i}">
    <td><input data-f="description" value="${esc(l.description)}" title="${esc(l.raw_text)}"><div class="muted">${esc(l.raw_text)}</div></td>
    <td><input data-f="canonical_name" list="canon" value="${esc(l.canonical_name)}" placeholder="Product name"></td>
    <td><select data-f="category">${opt(CATS, l.category)}</select></td>
    <td><input class="w-xs" data-f="qty" type="number" step="any" value="${esc(l.qty)}"></td>
    <td><select class="w-xs" data-f="qty_unit">${opt(QTY_UNITS, l.qty_unit)}</select></td>
    <td><input class="w-xs" data-f="size_value" type="number" step="any" value="${esc(l.size_value)}"></td>
    <td><select class="w-xs" data-f="size_unit">${opt(SIZE_UNITS, l.size_unit)}</select></td>
    <td><input class="w-s" data-f="line_total" type="number" step="0.01" value="${esc(l.line_total)}"></td>
    <td><input class="w-xs" data-f="discount" type="number" step="0.01" value="${esc(l.discount)}"></td>
    <td><input class="w-xs" data-f="deposit_fee" type="number" step="0.01" value="${esc(l.deposit_fee)}"></td>
    <td class="num" data-out="norm">${money(l.normalized_price)} <span class="muted">${esc(l.normalized_unit)}</span></td>
    <td data-out="flags">${(l.flags || []).map((f) => `<span class="flag">${esc(f)}</span>`).join('')}</td>
    <td><label title="Save this abbreviation → product mapping for future receipts" style="flex-direction:row;align-items:center"><input type="checkbox" data-f="remember" ${l.remember ? 'checked' : ''}> learn</label></td>
    <td><button class="link" data-del="${i}" title="Delete line">✕</button></td>
  </tr>`;
}
function viewReview() {
  if (!draft) return `<div class="card">Nothing to review yet. <button class="link" data-go="scan">Scan a receipt</button>.</div>`;
  const canon = [...new Set([...mappings().map((m) => m.canonical_name), ...cache.lines.map((l) => l.canonical_name)].filter(Boolean))].sort();
  const dup = cache.receipts.find((r) => r.store === draft.store && String(r.date) === draft.date && Math.abs(Number(r.total) - Number(draft.total)) < 0.01);
  return `
  <div class="grid2">
    <div class="card preview">
      <h2>Receipt</h2>
      ${draftImage ? `<img src="${draftImage}" alt="Receipt photo">` : '<p class="muted">No photo (manual entry).</p>'}
      <p class="muted">Engine: ${esc(draft.ocr_engine || '')}${draft.usage ? ` · ${draft.usage.input_tokens} in / ${draft.usage.output_tokens} out tokens` : ''}</p>
      ${draft.ocr_text ? `<details><summary class="muted">Raw OCR text</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(draft.ocr_text)}</pre></details>` : ''}
    </div>
    <div>
      <div class="card">
        <h2>Receipt details</h2>
        <div class="row">
          <label>Store <input id="r-store" value="${esc(draft.store)}" list="stores"></label>
          <label>Location <input id="r-loc" value="${esc(draft.store_location || '')}"></label>
          <label>Date <input id="r-date" type="date" value="${esc(draft.date)}"></label>
          <label>Subtotal <input id="r-sub" class="w-s" type="number" step="0.01" value="${esc(draft.subtotal)}"></label>
          <label>Tax (HST) <input id="r-tax" class="w-s" type="number" step="0.01" value="${esc(draft.tax)}"></label>
          <label>Total <input id="r-total" class="w-s" type="number" step="0.01" value="${esc(draft.total)}"></label>
        </div>
        ${draft.date_ambiguous ? '<p class="warn">Date format is ambiguous (day and month both ≤ 12). Confirm the date.</p>' : ''}
        ${dup ? `<p class="warn">A receipt from ${esc(dup.store)} on ${esc(dup.date)} for $${money(dup.total)} is already saved (${esc(dup.receipt_id)}). Saving again will duplicate it.</p>` : ''}
        <div id="checks" style="margin-top:10px">${checksHtml(draft.checks)}</div>
      </div>
      <div class="card">
        <h2>Line items <span class="muted">(${draft.lines.length})</span></h2>
        <p class="muted">Edit anything that was misread. "Product name" groups purchases over time; tick "learn" to remember the abbreviation. Line total is net after discounts and excludes deposits and eco fees. Normalized price = line total ÷ (qty × size), in $/kg, $/L or $/ea.</p>
        <div class="table-wrap"><table class="edit">
          <thead><tr><th>Description</th><th>Product name</th><th>Category</th><th>Qty</th><th>Unit</th><th>Size</th><th>Size unit</th><th>Line $</th><th>Disc $</th><th>Dep/eco $</th><th class="num">Normalized</th><th>Flags</th><th></th><th></th></tr></thead>
          <tbody id="lines">${draft.lines.map(lineRow).join('')}</tbody>
        </table></div>
        <datalist id="canon">${canon.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
        <datalist id="stores">${['No Frills', 'Loblaws', 'Metro', 'Sobeys', 'FreshCo', 'Food Basics', 'Walmart', 'Costco', 'Farm Boy', 'Real Canadian Superstore', 'Zehrs', 'Fortinos', 'Giant Tiger', "Longo's"].map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
        <div class="row" style="margin-top:12px">
          <button class="btn secondary" id="add-line">Add line</button>
          <span style="flex:1"></span>
          <button class="btn danger" id="discard">Discard</button>
          <button class="btn" id="save">Save to Google Sheets</button>
        </div>
      </div>
    </div>
  </div>`;
}
function recalcLine(l) {
  Object.assign(l, normalizedPrice(l));
  l.flags = lineFlags(l);
}
bind.review = (v) => {
  v.querySelector('[data-go]')?.addEventListener('click', () => go('scan'));
  if (!draft) return;
  const hdr = { 'r-store': 'store', 'r-loc': 'store_location', 'r-date': 'date', 'r-sub': 'subtotal', 'r-tax': 'tax', 'r-total': 'total' };
  for (const [id, f] of Object.entries(hdr)) {
    $('#' + id, v).addEventListener('input', (e) => {
      draft[f] = ['subtotal', 'tax', 'total'].includes(f) ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value;
      if (f === 'date') draft.date_ambiguous = false;
      draft.checks = receiptChecks(draft); $('#checks', v).innerHTML = checksHtml(draft.checks);
    });
  }
  const tbody = $('#lines', v);
  const onEdit = (e) => {
    const el = e.target; const tr = el.closest('tr[data-i]'); if (!tr || !el.dataset.f) return;
    const l = draft.lines[+tr.dataset.i]; const f = el.dataset.f;
    if (f === 'remember') l.remember = el.checked;
    else if (['qty', 'size_value', 'line_total', 'discount', 'deposit_fee'].includes(f)) l[f] = el.value === '' ? '' : Number(el.value);
    else l[f] = el.value;
    if (f === 'canonical_name' && el.value) {
      l.remember = l.remember || !l.mapped_by; tr.querySelector('[data-f="remember"]').checked = l.remember;
      const known = mappings().find((m) => m.canonical_name === el.value);
      if (known && (!l.category || l.category === 'Unmapped')) { l.category = known.category; tr.querySelector('[data-f="category"]').value = known.category; }
    }
    recalcLine(l);
    tr.querySelector('[data-out="norm"]').innerHTML = `${money(l.normalized_price)} <span class="muted">${esc(l.normalized_unit)}</span>`;
    tr.querySelector('[data-out="flags"]').innerHTML = l.flags.map((x) => `<span class="flag">${esc(x)}</span>`).join('');
    draft.checks = receiptChecks(draft); $('#checks', v).innerHTML = checksHtml(draft.checks);
  };
  tbody.addEventListener('input', onEdit); tbody.addEventListener('change', onEdit);
  tbody.addEventListener('click', (e) => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    draft.lines.splice(+d.dataset.del, 1); draft.checks = receiptChecks(draft); render();
  });
  $('#add-line', v).addEventListener('click', () => {
    const l = { raw_text: '(added manually)', description: '', canonical_name: '', category: 'Other', qty: 1, qty_unit: 'ea', size_value: '', size_unit: '',
      line_total: '', discount: 0, deposit_fee: 0, tax_flag: '', confidence: 'high', notes: 'manual', line_type: 'item' };
    recalcLine(l); draft.lines.push(l); render();
  });
  $('#discard', v).addEventListener('click', () => { draft = null; go('scan'); });
  $('#save', v).addEventListener('click', saveDraft);
};

function draftToRows(d) {
  const receipt_id = rid(d.date);
  const month = String(d.date).slice(0, 7);
  const created_at = new Date().toISOString();
  const lines = d.lines.map((l, i) => ({
    line_id: `${receipt_id}-${String(i + 1).padStart(2, '0')}`, receipt_id, date: d.date, month, store: d.store,
    raw_text: l.raw_text, description: l.description, canonical_name: l.canonical_name || l.description, category: l.category,
    qty: l.qty, qty_unit: l.qty_unit, unit_price: l.unit_price ?? '', size_value: l.size_value, size_unit: l.size_unit,
    line_total: l.line_total, discount: l.discount || 0, deposit_fee: l.deposit_fee || 0, tax_flag: l.tax_flag || '',
    normalized_price: l.normalized_price, normalized_unit: l.normalized_unit, conversion_note: l.conversion_note || '',
    confidence: l.confidence || '', edited: l.edited ? 'Y' : '', notes: l.notes || '', ocr_engine: d.ocr_engine || '',
  }));
  const c = receiptChecks(d);
  const receipt = { receipt_id, date: d.date, store: d.store, store_location: d.store_location || '', subtotal: d.subtotal, tax: d.tax,
    total: d.total, items_sum: c.items_sum, fees_sum: c.fees_sum, difference: c.difference ?? '', ocr_engine: d.ocr_engine || '',
    line_count: lines.length, created_at, notes: '' };
  const products = d.lines.filter((l) => l.remember && l.canonical_name)
    .map((l) => ({ pattern: cleanKey(l.description || l.raw_text), canonical_name: l.canonical_name, category: l.category,
      size_value: l.size_value, size_unit: l.size_unit, store: '', notes: `learned ${today()}` }))
    .filter((p) => p.pattern && !cache.products.some((x) => cleanKey(x.pattern) === p.pattern && x.canonical_name === p.canonical_name));
  return { receipt, lines, products };
}

async function saveDraft() {
  if (!draft.date) return toast('Enter the receipt date first.');
  if (!draft.lines.length) return toast('No line items to save.');
  const missing = draft.lines.filter((l) => l.line_total === '' || !isFinite(Number(l.line_total)));
  if (missing.length) return toast(`${missing.length} line(s) have no price. Fix or delete them.`);
  const rows = draftToRows(draft);
  try {
    await writeRows(rows);
    toast(`Saved ${rows.lines.length} lines to Google Sheets.`);
  } catch (err) {
    console.error(err);
    pending.push(rows); save(LS.pending, pending);
    toast(`Saved on this device only (${err.message}). Retry from the Scan tab.`, 6000);
  }
  cache.receipts.push(rows.receipt); cache.lines.push(...rows.lines); cache.products.push(...rows.products); save(LS.cache, cache);
  draft = null; go('history');
}
async function writeRows({ receipt, lines, products }) {
  const s = store(); if (!s) throw new Error('No Google Sheet linked');
  await s.append('Receipts', [receipt]);
  await s.append('LineItems', lines);
  if (products.length) await s.append('Products', products);
}
async function flushPending() {
  const left = [];
  for (const p of pending) { try { await writeRows(p); } catch (e) { left.push(p); toast(e.message); } }
  const n = pending.length - left.length; pending = left; save(LS.pending, pending);
  if (n) toast(`Saved ${n} receipt(s) to Google Sheets.`);
  render();
}

// ---------- Prices (history) ----------
let historyFilter = '';
function chartSvg(rows) {
  const pts = rows.filter((r) => r.date && isFinite(Number(r.normalized_price)));
  if (pts.length < 2) return '<p class="muted">Chart appears after two or more purchases.</p>';
  const W = 640, H = 220, P = { l: 48, r: 12, t: 12, b: 28 };
  const t = (d) => new Date(d + 'T12:00:00').getTime();
  const xs = pts.map((p) => t(p.date)), ys = pts.map((p) => Number(p.normalized_price));
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1, y0 = Math.min(...ys) * 0.95, y1 = Math.max(...ys) * 1.05;
  const X = (v) => P.l + ((v - x0) / (x1 - x0 || 1)) * (W - P.l - P.r);
  const Y = (v) => H - P.b - ((v - y0) / (y1 - y0 || 1)) * (H - P.t - P.b);
  const colors = ['#1f77b4', '#d95f02', '#1b9e77', '#7570b3', '#e7298a', '#66a61e', '#a6761d', '#666666'];
  const stores = [...new Set(pts.map((p) => p.store || '?'))];
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price history chart">`;
  for (let i = 0; i <= 4; i++) {
    const v = y0 + ((y1 - y0) * i) / 4; const y = Y(v);
    svg += `<line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${y}" y2="${y}"/><text class="lbl" x="${P.l - 6}" y="${y + 4}" text-anchor="end">${v.toFixed(2)}</text>`;
  }
  svg += `<text class="lbl" x="${P.l}" y="${H - 8}">${esc(pts[0].date)}</text><text class="lbl" x="${W - P.r}" y="${H - 8}" text-anchor="end">${esc(pts[pts.length - 1].date)}</text>`;
  stores.forEach((s, i) => {
    const sp = pts.filter((p) => (p.store || '?') === s); const c = colors[i % colors.length];
    if (sp.length > 1) svg += `<polyline class="series" stroke="${c}" points="${sp.map((p) => `${X(t(p.date))},${Y(Number(p.normalized_price))}`).join(' ')}"/>`;
    sp.forEach((p) => { svg += `<circle class="pt" fill="${c}" r="4" cx="${X(t(p.date))}" cy="${Y(Number(p.normalized_price))}"><title>${esc(s)} ${esc(p.date)}: $${money(p.normalized_price)}</title></circle>`; });
  });
  svg += '</svg>';
  return svg + `<div class="legend">${stores.map((s, i) => `<span><i style="background:${colors[i % colors.length]}"></i>${esc(s)}</span>`).join('')}</div>`;
}
function viewHistory() {
  const sums = A.productSummaries(cache.lines).filter((s) => !historyFilter || `${s.product} ${s.category}`.toLowerCase().includes(historyFilter.toLowerCase()));
  const T = 'sum';
  let detail = '';
  if (selectedProduct) {
    const rows = A.history(cache.lines, selectedProduct);
    const [name, unit] = selectedProduct.split('||');
    const H = 'hist';
    detail = `<div class="card" id="detail">
      <h2>${esc(name)} <span class="muted">${esc(unit)}</span> <button class="link" id="close-detail">close</button></h2>
      ${chartSvg(rows)}
      <div class="table-wrap"><table>
        <thead><tr>${th(H, 'date', 'Date')}${th(H, 'store', 'Store')}${th(H, 'description', 'Receipt text')}${th(H, 'qty', 'Qty', 'num')}<th>Unit</th>${th(H, 'size_value', 'Size', 'num')}${th(H, 'line_total', 'Paid $', 'num')}${th(H, 'discount', 'Disc $', 'num')}${th(H, 'normalized_price', `Normalized ${unit}`, 'num')}${th(H, 'change_pct', 'Δ vs prev', 'num')}<th></th></tr></thead>
        <tbody>${sortable(rows, H).map((r) => `<tr data-line="${esc(r.line_id)}">
          <td>${esc(r.date)}</td><td>${esc(r.store)}</td><td>${esc(r.description)}</td><td class="num">${esc(r.qty)}</td><td>${esc(r.qty_unit)}</td>
          <td class="num">${esc(r.size_value)} ${esc(r.size_unit)}</td><td class="num">${money(r.line_total)}</td><td class="num">${money(r.discount)}</td>
          <td class="num"><b>${money(r.normalized_price)}</b></td><td class="num">${pct(r.change_pct)}</td>
          <td><button class="link" data-edit="${esc(r.line_id)}">edit</button></td></tr>`).join('')}</tbody>
      </table></div>
      <div id="edit-area"></div>
    </div>`;
  }
  return `${detail}
  <div class="card">
    <h2>Price history by product</h2>
    <div class="row" style="margin-bottom:10px">
      <label>Filter <input id="filter" value="${esc(historyFilter)}" placeholder="e.g. milk, Dairy"></label>
      <button class="btn secondary" id="sync">Refresh from Google Sheets</button>
      <span class="muted">${cache.lines.length} lines · ${cache.receipts.length} receipts${cache.syncedAt ? ` · synced ${esc(new Date(cache.syncedAt).toLocaleString('en-CA'))}` : ''}</span>
    </div>
    ${sums.length ? `<div class="table-wrap"><table>
      <thead><tr>${th(T, 'product', 'Product')}${th(T, 'category', 'Category')}${th(T, 'unit', 'Unit')}${th(T, 'count', 'Buys', 'num')}${th(T, 'min', 'Low', 'num')}${th(T, 'median', 'Median', 'num')}${th(T, 'max', 'High', 'num')}${th(T, 'last', 'Last', 'num')}${th(T, 'last_vs_median_pct', 'Last vs median', 'num')}${th(T, 'change_since_first_pct', 'Since first', 'num')}${th(T, 'stock_up_below', 'Stock up ≤', 'num')}${th(T, 'best_store', 'Cheapest store')}${th(T, 'last_date', 'Last bought')}</tr></thead>
      <tbody>${sortable(sums, T).map((s) => `<tr>
        <td><button class="link" data-prod="${esc(s.key)}">${esc(s.product)}</button></td><td>${esc(s.category)}</td><td>${esc(s.unit)}</td>
        <td class="num">${s.count}</td><td class="num">${money(s.min)}</td><td class="num">${money(s.median)}</td><td class="num">${money(s.max)}</td>
        <td class="num"><b>${money(s.last)}</b></td><td class="num">${pct(s.last_vs_median_pct)}</td><td class="num">${pct(s.change_since_first_pct)}</td>
        <td class="num">${money(s.stock_up_below)}</td><td>${esc(s.best_store)}</td><td>${esc(s.last_date)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="muted">Prices are normalized ($/kg, $/L, $/ea). "Stock up ≤" is your 10th-percentile price, shown after 5 purchases. Click a column to sort.</p>`
    : '<p class="muted">No saved purchases yet.</p>'}
  </div>`;
}
bind.history = (v) => {
  $('#filter', v)?.addEventListener('input', (e) => { historyFilter = e.target.value; const pos = e.target.selectionStart; render(); const f = $('#filter'); f.focus(); f.setSelectionRange(pos, pos); });
  $('#sync', v)?.addEventListener('click', syncFromSheet);
  v.querySelectorAll('[data-prod]').forEach((b) => b.addEventListener('click', () => { selectedProduct = b.dataset.prod; render(); window.scrollTo(0, 0); }));
  $('#close-detail', v)?.addEventListener('click', () => { selectedProduct = null; render(); });
  v.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editLine(b.dataset.edit)));
};

function editLine(lineId) {
  const l = cache.lines.find((x) => x.line_id === lineId); if (!l) return;
  const f = (k, type = 'text', cls = '') => `<label>${k}<input class="${cls}" data-k="${k}" type="${type}" step="any" value="${esc(l[k])}"></label>`;
  $('#edit-area').innerHTML = `<div class="card" style="margin-top:12px">
    <h2>Edit purchase ${esc(lineId)}</h2>
    <div class="row">
      ${f('date', 'date')}${f('store')}${f('description')}<label>canonical_name<input data-k="canonical_name" list="canon2" value="${esc(l.canonical_name)}"></label>
      <label>category<select data-k="category">${opt(CATS, l.category)}</select></label>
      ${f('qty', 'number', 'w-s')}<label>qty_unit<select data-k="qty_unit">${opt(QTY_UNITS, l.qty_unit)}</select></label>
      ${f('size_value', 'number', 'w-s')}<label>size_unit<select data-k="size_unit">${opt(SIZE_UNITS, l.size_unit)}</select></label>
      ${f('line_total', 'number', 'w-s')}${f('discount', 'number', 'w-s')}${f('deposit_fee', 'number', 'w-s')}${f('notes')}
    </div>
    <datalist id="canon2">${[...new Set(cache.lines.map((x) => x.canonical_name).filter(Boolean))].sort().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
    <div class="row" style="margin-top:10px"><button class="btn" id="save-edit">Save change</button><button class="btn secondary" id="cancel-edit">Cancel</button></div>
  </div>`;
  $('#cancel-edit').onclick = () => { $('#edit-area').innerHTML = ''; };
  $('#save-edit').onclick = async () => {
    const upd = { ...l };
    document.querySelectorAll('#edit-area [data-k]').forEach((el) => {
      const k = el.dataset.k; upd[k] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
    });
    upd.month = String(upd.date).slice(0, 7); upd.edited = 'Y';
    Object.assign(upd, normalizedPrice(upd));
    try {
      const s = store(); if (!s) throw new Error('No Google Sheet linked');
      const row = await s.findRowBy('LineItems', 'line_id', lineId); // re-find: rows move if you sort the sheet
      if (!row) throw new Error('Line not found in sheet. Refresh first.');
      await s.updateRow('LineItems', { ...row, ...upd, _row: row._row });
      Object.assign(l, upd); save(LS.cache, cache);
      selectedProduct = A.productKey(l); toast('Updated in Google Sheets.'); render();
    } catch (err) { toast(err.message, 6000); }
  };
}

async function syncFromSheet() {
  const s = store(); if (!s) return toast('Link a Google Sheet in Settings first.');
  try {
    toast('Syncing…');
    const [receipts, lines, products] = await Promise.all([s.readAll('Receipts'), s.readAll('LineItems'), s.readAll('Products')]);
    Object.assign(cache, { receipts, lines, products, syncedAt: new Date().toISOString() }); save(LS.cache, cache);
    toast(`Synced ${lines.length} lines, ${receipts.length} receipts, ${products.length} mappings.`);
    render();
  } catch (err) { console.error(err); toast(err.message, 6000); }
}

// ---------- Insights ----------
function pivotTable(id, headLabel, months, rows, labelKey, fmt = money) {
  if (!rows.length) return '<p class="muted">Not enough data yet.</p>';
  return `<div class="table-wrap"><table><thead><tr>${th(id, labelKey, headLabel)}${months.map((m) => th(id, m, m, 'num')).join('')}</tr></thead>
    <tbody>${sortable(rows, id).map((r) => `<tr><td>${esc(r[labelKey])}${r.unit ? ` <span class="muted">${esc(r.unit)}</span>` : ''}</td>${months.map((m) => `<td class="num">${fmt(r[m] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function viewInsights() {
  const L = cache.lines;
  const idx = A.inflationIndex(L);
  const sums = A.productSummaries(L);
  const top = [...sums].sort((a, b) => b.count - a.count).slice(0, 15).map((s) => s.key);
  const piv = A.monthlyPivot(L, top);
  const cat = A.spendByCategoryMonth(L);
  const shrink = A.shrinkflation(L);
  const sav = A.savingsSummary(L);
  const deals = sums.filter((s) => s.stock_up_below !== '' && s.last <= s.stock_up_below);
  const risers = [...sums].filter((s) => s.count >= 3 && s.change_since_first_pct !== '').sort((a, b) => b.change_since_first_pct - a.change_since_first_pct).slice(0, 10);
  return `
  <div class="card"><h2>Personal grocery inflation index</h2>
    <p class="muted">Fixed basket of products you bought in your first month, weighted by what you spent on each, priced at each later month's median normalized price. Base month = 100. Compare against Statistics Canada's CPI "Food purchased from stores" (table 18-10-0004-01).</p>
    ${idx.length ? `<div class="table-wrap"><table><thead><tr><th>Month</th><th class="num">Index</th><th class="num">Basket items matched</th></tr></thead>
      <tbody>${idx.map((r) => `<tr><td>${esc(r.month)}</td><td class="num"><b>${esc(r.index)}</b></td><td class="num">${r.basket_items}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted">Months with few matched items are noisy; treat them with caution.</p>` : '<p class="muted">Needs two or more months of receipts.</p>'}
  </div>
  <div class="card"><h2>Monthly average price, most-bought products</h2>${pivotTable('piv', 'Product', piv.months, piv.rows, 'product')}</div>
  <div class="card"><h2>Biggest price increases since first purchase <span class="muted">(3+ buys)</span></h2>
    ${risers.length ? `<table><thead><tr><th>Product</th><th class="num">First → last</th><th class="num">Change</th></tr></thead><tbody>${risers.map((s) => `<tr><td>${esc(s.product)} <span class="muted">${esc(s.unit)}</span></td><td class="num">${money(s.first)} → ${money(s.last)}</td><td class="num">${pct(s.change_since_first_pct)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Not enough repeat purchases yet.</p>'}
  </div>
  <div class="card"><h2>Good deals: last price at or below your stock-up price</h2>
    ${deals.length ? `<ul>${deals.map((s) => `<li>${esc(s.product)}: $${money(s.last)} ${esc(s.unit)} at ${esc(s.last_store)} (stock-up ≤ $${money(s.stock_up_below)})</li>`).join('')}</ul>` : '<p class="muted">None right now.</p>'}
  </div>
  <div class="card"><h2>Possible shrinkflation</h2>
    ${shrink.length ? `<table><thead><tr><th>Product</th><th>Before</th><th>After</th><th class="num">Unit-price increase</th></tr></thead><tbody>${shrink.map((s) => `<tr><td>${esc(s.product)}</td><td>${esc(s.from)}</td><td>${esc(s.to)}</td><td class="num">${pct(s.unit_price_increase_pct)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No package-size reductions detected.</p>'}
  </div>
  <div class="card"><h2>Spend by category and month (CAD, before tax)</h2>${pivotTable('cat', 'Category', cat.months, cat.rows, 'category')}</div>
  <div class="card"><h2>Savings captured</h2>
    <p>Discounts and multi-buy savings: <b>$${money(sav.discounts)}</b> on $${money(sav.spend)} spent (${esc(sav.pct_saved)}% off shelf price).</p>
  </div>`;
}

// ---------- Products ----------
function viewProducts() {
  const P = 'prod';
  const rows = cache.products.length ? cache.products : seedAsObjects().map((m) => ({ ...m, notes: 'seed (not yet in sheet)' }));
  const sheetUrl = settings.sheetId ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(settings.sheetId)}/edit` : '';
  return `<div class="card">
    <h2>Product name mapping</h2>
    <p class="muted">Maps receipt abbreviations (pattern) to a canonical product so purchases group correctly across stores. The most specific match wins: exact, then starts-with, then contains; store-specific beats generic. Edit, add or delete rows in the <b>Products</b> tab ${sheetUrl ? `(<a href="${sheetUrl}" target="_blank" rel="noopener">open sheet</a>)` : ''}, then refresh.</p>
    <div class="row" style="margin-bottom:12px">
      <label>Pattern (receipt text) <input id="p-pat" placeholder="e.g. PC BLK COFF 930G"></label>
      <label>Product name <input id="p-name" placeholder="e.g. Coffee, PC Black Gold"></label>
      <label>Category <select id="p-cat">${opt(CATS, 'Pantry')}</select></label>
      <label>Size <input id="p-size" class="w-s" type="number" step="any"></label>
      <label>Unit <select id="p-unit">${opt(SIZE_UNITS, '')}</select></label>
      <label>Store (optional) <input id="p-store" class="w-m"></label>
      <button class="btn" id="p-add">Add mapping</button>
      <button class="btn secondary" id="p-sync">Refresh</button>
    </div>
    <div class="table-wrap"><table><thead><tr>${th(P, 'pattern', 'Pattern')}${th(P, 'canonical_name', 'Product')}${th(P, 'category', 'Category')}${th(P, 'size_value', 'Size', 'num')}<th>Unit</th>${th(P, 'store', 'Store')}${th(P, 'notes', 'Notes')}</tr></thead>
    <tbody>${sortable(rows, P).map((m) => `<tr><td><code>${esc(m.pattern)}</code></td><td>${esc(m.canonical_name)}</td><td>${esc(m.category)}</td><td class="num">${esc(m.size_value)}</td><td>${esc(m.size_unit)}</td><td>${esc(m.store)}</td><td class="muted">${esc(m.notes)}</td></tr>`).join('')}</tbody></table></div>
  </div>`;
}
bind.products = (v) => {
  $('#p-sync', v).addEventListener('click', syncFromSheet);
  $('#p-add', v).addEventListener('click', async () => {
    const p = { pattern: cleanKey($('#p-pat', v).value), canonical_name: $('#p-name', v).value.trim(), category: $('#p-cat', v).value,
      size_value: $('#p-size', v).value, size_unit: $('#p-unit', v).value, store: $('#p-store', v).value.trim(), notes: `added ${today()}` };
    if (!p.pattern || !p.canonical_name) return toast('Pattern and product name are required.');
    try { const s = store(); if (!s) throw new Error('No Google Sheet linked'); await s.append('Products', [p]); cache.products.push(p); save(LS.cache, cache); toast('Mapping added.'); render(); }
    catch (e) { toast(e.message, 6000); }
  });
};

// ---------- Settings ----------
function viewSettings() {
  const sheetUrl = settings.sheetId ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(settings.sheetId)}/edit` : '';
  return `
  <div class="card"><h2>Receipt reading (OCR)</h2>
    <div class="row">
      <label>Anthropic API key <input id="s-key" type="password" value="${esc(settings.apiKey)}" placeholder="sk-ant-…" autocomplete="off" style="min-width:280px"></label>
      <label>Model <select id="s-model">${MODELS.map((m) => `<option value="${m.id}" ${m.id === settings.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
    </div>
    <p class="muted">Get a key at console.anthropic.com → API Keys. It is stored only in this browser (localStorage) and sent only to api.anthropic.com. Costs are USD estimates for a typical receipt. Use a key with a monthly spend limit set in the Console.</p>
  </div>
  <div class="card"><h2>Google Sheets storage</h2>
    <div class="row">
      <label>Google OAuth Client ID <input id="s-client" value="${esc(settings.clientId)}" placeholder="…apps.googleusercontent.com" style="min-width:320px"></label>
      <label>Spreadsheet ID <input id="s-sheet" value="${esc(settings.sheetId)}" placeholder="created by this app" style="min-width:280px"></label>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="btn" id="s-create">Create new tracker sheet</button>
      <button class="btn secondary" id="s-signin">Sign in and sync</button>
      ${sheetUrl ? `<a class="btn secondary" style="text-decoration:none" href="${sheetUrl}" target="_blank" rel="noopener">Open sheet</a>` : ''}
    </div>
    <p class="muted">The app uses the <code>drive.file</code> scope, so it can only open spreadsheets it created. To use the same sheet on your phone and computer, copy the Spreadsheet ID across. See docs/SETUP.md for creating the Client ID.</p>
  </div>
  <div class="card"><h2>Data</h2>
    <div class="row">
      <button class="btn secondary" id="s-csv">Export line items (CSV)</button>
      <button class="btn danger" id="s-clear">Clear this device's cache</button>
    </div>
    <p class="muted">Google Sheets is the source of truth. Clearing the cache does not touch the sheet.</p>
  </div>
  <div class="row"><button class="btn" id="s-save">Save settings</button></div>`;
}
bind.settings = (v) => {
  const read = () => {
    settings.apiKey = $('#s-key', v).value.trim(); settings.model = $('#s-model', v).value;
    settings.clientId = $('#s-client', v).value.trim(); settings.sheetId = $('#s-sheet', v).value.trim();
    save(LS.settings, settings);
  };
  $('#s-save', v).addEventListener('click', () => { read(); toast('Settings saved.'); setStatus(); });
  $('#s-create', v).addEventListener('click', async () => {
    read();
    try {
      const s = await SheetStore.create(settings.clientId);
      settings.sheetId = s.id; save(LS.settings, settings); toast('Tracker sheet created in your Google Drive.');
      await syncFromSheet(); go('settings');
    } catch (e) { toast(e.message, 6000); }
  });
  $('#s-signin', v).addEventListener('click', async () => {
    read();
    try { await signIn(settings.clientId, true); await syncFromSheet(); go('settings'); } catch (e) { toast(e.message, 6000); }
  });
  $('#s-csv', v).addEventListener('click', () => {
    const h = HEADERS.LineItems;
    const q = (x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [h.join(','), ...cache.lines.map((l) => h.map((k) => q(l[k])).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `line-items-${today()}.csv`; a.click();
  });
  $('#s-clear', v).addEventListener('click', () => {
    Object.assign(cache, { receipts: [], lines: [], products: [], syncedAt: '' }); save(LS.cache, cache); toast('Cache cleared.'); render();
  });
};

// ---------- start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
if (!settings.apiKey && !settings.sheetId) go('settings');
