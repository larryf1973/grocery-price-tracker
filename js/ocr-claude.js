// Receipt extraction with a Claude vision model (Anthropic TypeScript SDK, loaded as an ES module).
// The API key is the user's own and is stored only in this browser's localStorage.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.17.0';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most accurate, ~5–10¢ per receipt)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced, ~3–5¢ per receipt)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest, under 1¢ per receipt)' },
];
const SERVER_FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

const nn = (t) => ({ type: [t, 'null'] });
const LINE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['raw_text', 'description', 'qty', 'qty_unit', 'unit_price', 'size_value', 'size_unit', 'line_total',
    'discount', 'deposit_fee', 'tax_flag', 'category', 'confidence', 'notes'],
  properties: {
    raw_text: { type: 'string', description: 'Exact text of the receipt line(s) for this item, abbreviations kept' },
    description: { type: 'string', description: 'Readable product name expanded from the abbreviation, e.g. "MLK 2% 4L" -> "Milk 2% 4 L"' },
    qty: { type: 'number', description: 'Package count, or the weight when the item is priced by weight' },
    qty_unit: { type: 'string', enum: ['ea', 'kg', 'g', 'lb'] },
    unit_price: nn('number'),
    size_value: nn('number'),
    size_unit: { type: 'string', enum: ['', 'g', 'kg', 'mL', 'L', 'ea', 'lb', 'oz'] },
    line_total: { type: 'number', description: 'Net CAD paid for this line after its discounts, excluding deposits and eco fees' },
    discount: { type: 'number', description: 'Total CAD of discounts, multi-buy savings or coupons applied to this line (positive number)' },
    deposit_fee: { type: 'number', description: 'Bottle deposit or environmental fee tied to this line, CAD' },
    tax_flag: { type: 'string', description: 'Tax code printed beside the price, e.g. H, HC, G, or empty' },
    category: { type: 'string', enum: ['Produce', 'Dairy', 'Meat', 'Seafood', 'Bakery', 'Deli', 'Frozen', 'Pantry', 'Snacks', 'Beverages', 'Household', 'Personal Care', 'Baby', 'Pet', 'Other'] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    notes: { type: 'string', description: 'e.g. "multi-buy 2 for $5", "rate $4.39/kg", unclear digits' },
  },
};
const RECEIPT_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['store', 'store_location', 'date', 'subtotal', 'tax', 'total', 'lines'],
  properties: {
    store: { type: 'string' },
    store_location: { type: 'string', description: 'City or address if printed' },
    date: { type: 'string', description: 'Purchase date as YYYY-MM-DD, empty if unreadable' },
    subtotal: nn('number'), tax: nn('number'), total: nn('number'),
    lines: { type: 'array', items: LINE_SCHEMA },
  },
};

const SYSTEM = `You extract line items from Canadian grocery receipts (Loblaws, No Frills, Metro, Sobeys, FreshCo, Food Basics, Walmart, Costco and similar). Prices are CAD.
Rules:
- One output line per purchased product. Merge a product's continuation lines (weight lines like "1.235 kg @ $4.39/kg", multi-buy lines like "2 @ 2/$5.00", and discount/savings lines directly under it) into that product.
- Priced by weight: qty = weight, qty_unit = kg, g or lb exactly as printed (do not convert), unit_price = the printed rate.
- Packaged items: qty = count, qty_unit = ea, size_value/size_unit from the description when present (e.g. 4L, 454G, 12PK); otherwise null and "".
- Bottle deposits and eco/environmental fees go in deposit_fee of the product they follow, never as their own line.
- Do not output subtotal, tax (HST/GST/PST), total, payment, loyalty points or change as lines; put subtotal/tax/total in the top-level fields.
- line_total is the net amount for the product after its own discounts.
- Keep raw_text faithful to the receipt. If digits are unclear, give your best reading, set confidence to low and explain in notes.
- Dates: Canadian receipts use YYYY/MM/DD, DD/MM/YY or MM/DD/YY. If day and month are both 12 or less and the format is unclear, say so in the first line's notes.`;

// Downscale a photo and split very tall receipts into overlapping slices so small print stays legible.
export async function prepareImages(file) {
  const bmp = await createImageBitmap(file);
  const maxW = 1400;
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const sliceH = Math.round(w * 1.6), overlap = Math.round(sliceH * 0.08);
  const slices = [];
  for (let y = 0; y < h; y += sliceH - overlap) {
    const hh = Math.min(sliceH, h - y);
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    c.getContext('2d').drawImage(bmp, 0, y / scale, bmp.width, hh / scale, 0, 0, w, hh);
    slices.push(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    if (y + hh >= h) break;
    if (slices.length >= 8) break;
  }
  return slices;
}

export async function extractWithClaude(file, { apiKey, model }) {
  if (!apiKey) throw new Error('Add your Anthropic API key in Settings first.');
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const images = await prepareImages(file);
  const content = images.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }));
  content.push({ type: 'text', text: images.length > 1
    ? `These ${images.length} images are consecutive, slightly overlapping slices of one receipt, top to bottom. Do not double-count lines that appear in two slices. Extract the receipt.`
    : 'Extract the receipt.' });

  const params = {
    model, max_tokens: 16000, system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: RECEIPT_SCHEMA } },
    messages: [{ role: 'user', content }],
  };
  let response;
  try {
    response = SERVER_FALLBACK_MODELS.has(model)
      ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await client.messages.create(params);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Anthropic rejected the API key. Check it in Settings.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Rate limited by Anthropic. Wait a minute and retry.');
    if (err instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${err.status ?? ''}: ${err.message}`);
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new Error('The model declined this image. Try again or use the Tesseract engine.');
  if (response.stop_reason === 'max_tokens') throw new Error('Receipt too long for one pass. Crop it into two photos.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const r = JSON.parse(text);
  r.lines = r.lines.map((l) => ({ ...l, line_type: 'item', size_value: l.size_value ?? '', unit_price: l.unit_price ?? '' }));
  r.subtotal = r.subtotal ?? ''; r.tax = r.tax ?? ''; r.total = r.total ?? '';
  r.ocr_engine = model;
  r.usage = response.usage;
  return r;
}
