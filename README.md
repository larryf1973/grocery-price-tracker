# Grocery Price Tracker

Scan Canadian grocery receipts, break them into line items (product, price, quantity, weight, package size), correct anything that was misread, and track each product's price over time. All data is saved to your own Google Sheet, where you can sort, edit and analyse it.

Installable web app (PWA): works on phone and desktop, hosted free on GitHub Pages, no server.

![Review screen](docs/screenshots/2-review.png)

## Features

**Scanning and line breakdown**
- Photo → line items with Claude vision (default) or Tesseract.js (free, on-device fallback).
- Long receipts are split into overlapping slices so small print stays legible.
- Handles Canadian receipt patterns: per-kg/per-lb produce and meat (`1.235 kg @ $4.39/kg`), multi-buy (`2 @ 2/$5.00`), savings lines, bottle deposits and eco fees, HST/GST tax flags (`H`, `HC`), PC Optimum / Scene+ lines.
- Store and date detection (YYYY/MM/DD, DD/MM/YY, MM/DD/YY; ambiguous dates are flagged).

**Review and correction**
- Every field on every line is editable before saving: description, product name, category, qty, unit, package size, line total, discount, deposit/eco fee.
- Live sum check: lines + fees + tax vs. the printed total, to catch missed or misread lines.
- Duplicate-receipt warning (same store, date and total).
- Saved purchases can be edited later from the Prices tab; changes write back to the sheet.

**Normalized unit price**
- Every line gets a normalized price in **$/kg, $/L or $/ea** so different package sizes and stores compare directly.
- Formula: `normalized = line_total ÷ (qty × package size in base units)`; for weighed items, `line_total ÷ weight`.
- Imperial units are converted and the conversion is recorded (1 lb = 0.45359237 kg exactly; 1 oz = 28.3495 g).
- Line total is net of the line's own discounts and excludes deposits/eco fees (those are tracked separately).

**Product name mapping**
- The `Products` tab maps receipt abbreviations (`MLK 2% 4L`, `CKN BRST BNLS`, `GRD BEEF LN`) to a canonical product so purchases group correctly across stores and over time.
- Seeded with ~70 common abbreviations from Loblaw banners (No Frills, Loblaws, Superstore), Metro, Sobeys/FreshCo, Walmart and Costco. Seed entries are a starting point; store POS abbreviations vary, so correct them as you go.
- Tick **learn** on a line to save a new mapping automatically.
- Matching: exact > starts-with > contains; store-specific beats generic; house-brand prefixes (PC, NN, GV, KS) never name a product on their own.

**Price history (tables first, chart second)**
- Per-product table: number of buys, low / median / high / last, last vs. median, change since first purchase, cheapest store, stock-up price.
- Per-product purchase history: every purchase with date, store, paid, discount, normalized price and change vs. previous, plus a line chart by store.
- Every column sortable.

**Insights**
- Personal grocery inflation index (fixed basket, spend-weighted), comparable to Statistics Canada CPI "Food purchased from stores" (table 18-10-0004-01).
- Monthly average price pivot for your most-bought products.
- Biggest price increases since first purchase.
- Good-deal alerts: last price at or below your own 10th-percentile price.
- Shrinkflation detector: same product, smaller package, similar shelf price.
- Spend by category and month; total discount savings captured.

**Google Sheets**
- Tabs: `Receipts`, `LineItems`, `Products`, plus live `QUERY` pivots `PriceByMonth` and `SpendByCategory`.
- Columns are matched by header name, so you can sort, filter, add your own columns and formulas without breaking the app.
- Offline-safe: if a save fails, the receipt is kept on the device and can be retried.

## Architecture

| Part | Choice | Why |
|---|---|---|
| App | Static PWA, vanilla JS ES modules, no build step | Edit and deploy straight from GitHub; installable on phone |
| Hosting | GitHub Pages | Free, deploys on every push to `main` |
| OCR | Claude vision via direct `fetch` to the Anthropic Messages API (no SDK), structured JSON output | Far better than classic OCR on faded thermal paper and abbreviations |
| OCR fallback | Tesseract.js 7 with contrast preprocessing | Free, offline; lower accuracy |
| Storage | Google Sheets API v4, Google Identity Services token flow, `drive.file` scope | Your data in your Drive; app can only touch the sheet it created |
| Local cache | localStorage | Fast loading and offline viewing |

Credentials (Anthropic key, Google Client ID) are stored only in the browser. Nothing secret is committed to this repository.

```
index.html, styles.css, manifest.webmanifest, sw.js
js/app.js            UI: Scan, Review, Prices, Insights, Products, Settings
js/ocr-claude.js     Claude vision extraction (prompt + JSON schema)
js/ocr-tesseract.js  Tesseract fallback
js/parser.js         Text → lines (Tesseract path), finalize, sum checks
js/normalize.js      Units, conversions, normalized unit price
js/mapping.js        Abbreviation → product mapping, line classification
js/analysis.js       Summaries, inflation index, shrinkflation, pivots
js/sheets.js         Google auth + Sheets read/append/update
tests/               Node unit tests (npm test)
```

## Setup

See **[docs/SETUP.md](docs/SETUP.md)**: enable GitHub Pages, create a Google OAuth Client ID, create an Anthropic API key, then create the tracker sheet from the app's Settings tab.

## Further ideas (not built yet)

| Idea | Value | Effort |
|---|---|---|
| Weekly flyer price comparison (e.g. Flipp data) against your stock-up prices | Buy at the low point | Medium; no official public API |
| Price alerts by email/notification when a tracked product drops below its stock-up price | Timely deals | Medium; needs a scheduled job (Apps Script trigger on the sheet works) |
| Budget targets per category with month-to-date tracking | Spending control | Low |
| Cost per serving / per 100 g protein for staple foods | Nutrition-adjusted value | Medium; needs nutrition data |
| Costco vs. supermarket break-even (membership fee amortized over savings) | Membership decision | Low |
| Seasonality view for produce (same month, year over year) | Know when to buy | Low, once a year of data exists |
| Looker Studio dashboard on the sheet | Richer charts, no code | Low |

## Development

```bash
npm test        # Node 20+, no dependencies
npm run serve   # http://localhost:8080
```

## License

MIT
