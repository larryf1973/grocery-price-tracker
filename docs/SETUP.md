# Setup guide

About 20 minutes, one time. You need three things: the app hosted on GitHub Pages, a Google OAuth Client ID (so the app can write to your Google Sheet), and an Anthropic API key (so Claude can read receipts).

Console screens change often. These steps were written in December 2026; if a menu name differs, look for the equivalent.

## 1. Host the app on GitHub Pages

1. On GitHub, open `larryf1973/grocery-price-tracker` → **Settings** → **Pages**.
2. Under **Build and deployment**, set Source = **Deploy from a branch**, Branch = `main`, folder = `/ (root)`. Save.
3. After a minute the app is live at `https://larryf1973.github.io/grocery-price-tracker/`.

The repository is public. That is fine: no keys or data are stored in it. Your API key and Client ID live only in your browser, and your data lives only in your Google Sheet.

## 2. Create a Google OAuth Client ID

1. Go to <https://console.cloud.google.com/> and create a project, e.g. `grocery-price-tracker`.
2. **APIs & Services → Library**: search for **Google Sheets API** and click **Enable**.
3. **Google Auth Platform** (formerly "OAuth consent screen"):
   - **Branding**: app name `Grocery Price Tracker`, your email as support and developer contact.
   - **Audience**: User type **External**. While in **Testing**, add your own Google account under **Test users**.
   - **Data Access**: add the scope `.../auth/drive.file` ("See, edit, create, and delete only the specific Google Drive files you use with this app").
4. **Clients → Create client**: Application type **Web application**.
   - **Authorized JavaScript origins**: `https://larryf1973.github.io` and `http://localhost:8080` (for local testing).
   - No redirect URIs are needed.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`).

Notes:
- `drive.file` is the narrowest scope that works: the app can only open spreadsheets it created, not the rest of your Drive. As far as I know it is classed as non-sensitive, so you can leave the app in Testing (you may be asked to sign in again every 7 days) or click **Publish app** to stop the weekly prompt without a Google review. Verify this on the Audience page; Google's policy may have changed.
- Access tokens last one hour. The app asks Google for a new one when needed.

## 3. Create an Anthropic API key

1. Go to <https://console.anthropic.com/> → **Settings → Billing** and add credit (USD).
2. **Settings → Limits**: set a monthly spend limit, e.g. US$10.
3. **API Keys → Create key**. Copy it (starts with `sk-ant-`).

The key is stored in your browser's localStorage on each device you set up and is sent only to `api.anthropic.com`. Anyone with access to that browser profile can read it, so do not set it up on a shared computer. Revoke the key in the Console if a device is lost.

Approximate cost per receipt (USD, typical 20–30 line receipt, December 2026 list prices):

| Model | Input / output price per 1M tokens | Per receipt | When to use |
|---|---|---|---|
| Claude Opus 5.5 (default) | $4 / $20 | ~5–10¢ | Best accuracy on faded or crumpled receipts |
| Claude Sonnet 5.5 | $2 / $10 | ~3–5¢ | Good balance once your product mappings are built up |
| Claude Haiku 5.5 | $0.10 / $0.50 | under 1¢ | Clean, flat receipts; check lines more carefully |

Recommendation: start on Opus 5.5 for the first month while you build mappings, then try Sonnet 5.5 or Haiku 5.5 on a few receipts and compare how many lines you have to correct.

## 4. Connect the app

1. Open the app → **Settings**.
2. Paste the Anthropic API key and pick a model.
3. Paste the Google Client ID and click **Create new tracker sheet**. Approve the Google prompt. A spreadsheet named *Grocery Price Tracker* appears in your Drive with these tabs:
   - **Receipts**: one row per receipt (store, date, subtotal, HST, total, sum check).
   - **LineItems**: one row per purchased product (the main data table).
   - **Products**: abbreviation → canonical product mapping, seeded with common Canadian receipt abbreviations.
   - **PriceByMonth**, **SpendByCategory**: live `QUERY` pivot tables over LineItems.
4. Click **Save settings**.

### Using a second device (phone + computer)

On the second device, open the app → Settings → paste the same Client ID, API key and **Spreadsheet ID** (shown in Settings on the first device, also the long ID in the sheet's URL) → **Sign in and sync**.

### Install on your phone

- iPhone (Safari): Share → **Add to Home Screen**.
- Android (Chrome): menu → **Install app**.

## 5. Working with the data in Google Sheets

- Sort, filter, chart and add formulas freely. The app finds rows by `line_id`, not by position.
- You can add your own columns to the right of the app's columns. The app ignores columns it does not know.
- Do not rename or delete the app's header cells in row 1; that is how it matches columns.
- To fix a product's grouping across history, edit `canonical_name` in LineItems (or use **edit** on the Prices tab), and add a row to **Products** so future receipts map correctly.
- Dates are stored as real dates (en-CA locale), so they sort and work in date formulas.

## Local testing (optional)

```bash
npm test          # unit tests for parser, unit normalization, mapping and analysis (Node 20+)
npm run serve     # serves the app at http://localhost:8080
```
