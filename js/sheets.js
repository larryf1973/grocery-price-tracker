// Google Sheets storage via Google Identity Services (browser OAuth) + Sheets REST API v4.
// Scope drive.file: the app can only see spreadsheets it created (least privilege, no Google verification needed).
import { SEED_MAPPINGS } from './mapping.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const HEADERS = {
  Receipts: ['receipt_id', 'date', 'store', 'store_location', 'subtotal', 'tax', 'total', 'items_sum', 'fees_sum',
    'difference', 'ocr_engine', 'line_count', 'created_at', 'notes'],
  LineItems: ['line_id', 'receipt_id', 'date', 'month', 'store', 'raw_text', 'description', 'canonical_name', 'category',
    'qty', 'qty_unit', 'unit_price', 'size_value', 'size_unit', 'line_total', 'discount', 'deposit_fee', 'tax_flag',
    'normalized_price', 'normalized_unit', 'conversion_note', 'confidence', 'edited', 'notes', 'ocr_engine'],
  Products: ['pattern', 'canonical_name', 'category', 'size_value', 'size_unit', 'store', 'notes'],
};

let token = null, tokenExpiry = 0, tokenClient = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.onload = res; s.onerror = () => rej(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

export async function signIn(clientId, interactive = true) {
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first.');
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        token = r.access_token; tokenExpiry = Date.now() + (r.expires_in - 60) * 1000; resolve(token);
      },
      error_callback: (e) => reject(new Error(e.message || 'Google sign-in was cancelled')),
    });
    tokenClient.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}

export const isSignedIn = () => token && Date.now() < tokenExpiry;

async function call(url, opts = {}, clientId) {
  if (!isSignedIn()) await signIn(clientId, true);
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!r.ok) {
    const body = await r.text();
    throw new Error(`Google Sheets ${r.status}: ${body.slice(0, 300)}`);
  }
  return r.json();
}

// USER_ENTERED lets Sheets store dates as real dates (sortable). Guard text that would be read as a formula.
const cell = (v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v ?? '');

const colLetter = (n) => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

export class SheetStore {
  constructor(spreadsheetId, clientId) { this.id = spreadsheetId; this.clientId = clientId; this.headerCache = {}; }
  url(path) { return `${API}/${this.id}${path}`; }
  call(path, opts) { return call(this.url(path), opts, this.clientId); }

  /** Create a new spreadsheet with all tabs, headers, seed mappings and analysis formulas. */
  static async create(clientId, title = 'Grocery Price Tracker') {
    const sheets = Object.keys(HEADERS).concat(['PriceByMonth', 'SpendByCategory']).map((t, i) => ({
      properties: { title: t, index: i, gridProperties: { frozenRowCount: 1 } },
    }));
    const ss = await call(API, { method: 'POST', body: JSON.stringify({ properties: { title, locale: 'en_CA', timeZone: 'America/Toronto' }, sheets }) }, clientId);
    const store = new SheetStore(ss.spreadsheetId, clientId);
    const L = HEADERS.LineItems; const c = (name) => colLetter(L.indexOf(name));
    const data = [
      ...Object.entries(HEADERS).map(([t, h]) => ({ range: `${t}!A1`, values: [h] })),
      { range: 'Products!A2', values: SEED_MAPPINGS.map(([p, n, cat, sv, su, st]) => [p, n, cat, sv, su, st, 'seed']) },
      { range: 'PriceByMonth!A1', values: [[`=QUERY(LineItems!A:${colLetter(L.length - 1)},"select ${c('canonical_name')}, ${c('normalized_unit')}, avg(${c('normalized_price')}) where ${c('canonical_name')} <> '' group by ${c('canonical_name')}, ${c('normalized_unit')} pivot ${c('month')} label avg(${c('normalized_price')}) ''",1)`]] },
      { range: 'SpendByCategory!A1', values: [[`=QUERY(LineItems!A:${colLetter(L.length - 1)},"select ${c('category')}, sum(${c('line_total')}) where ${c('category')} <> '' group by ${c('category')} pivot ${c('month')} label sum(${c('line_total')}) ''",1)`]] },
    ];
    await store.call('/values:batchUpdate', { method: 'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }) });
    return store;
  }

  async headers(tab) {
    if (this.headerCache[tab]) return this.headerCache[tab];
    const r = await this.call(`/values/${encodeURIComponent(tab + '!1:1')}`);
    const h = (r.values?.[0] || []).map((x) => String(x).trim());
    if (!h.length) throw new Error(`Tab "${tab}" has no header row`);
    this.headerCache[tab] = h; return h;
  }

  /** Read a tab as objects keyed by header name. Columns you add yourself are preserved and ignored by the app. */
  async readAll(tab) {
    const r = await this.call(`/values/${encodeURIComponent(tab)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`);
    const [h = [], ...rows] = r.values || [];
    this.headerCache[tab] = h.map(String);
    return rows.map((row, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => { o[k] = row[j] ?? ''; }); return o; });
  }

  async append(tab, objects) {
    if (!objects.length) return;
    const h = await this.headers(tab);
    const values = objects.map((o) => h.map((k) => cell(o[k])));
    await this.call(`/values/${encodeURIComponent(tab + '!A1')}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      { method: 'POST', body: JSON.stringify({ values }) });
  }

  /** Update one row in place, by its sheet row number (object._row). Only known header columns are written. */
  async updateRow(tab, obj) {
    const h = await this.headers(tab);
    const values = [h.map((k) => cell(obj[k]))];
    await this.call(`/values/${encodeURIComponent(`${tab}!A${obj._row}:${colLetter(h.length - 1)}${obj._row}`)}?valueInputOption=USER_ENTERED`,
      { method: 'PUT', body: JSON.stringify({ values }) });
  }

  async findRowBy(tab, key, value) {
    const rows = await this.readAll(tab);
    return rows.find((r) => String(r[key]) === String(value));
  }
}
