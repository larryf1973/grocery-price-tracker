// Price analysis on line items (plain objects as stored in the LineItems tab).

const n = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const round = (x, d = 2) => (isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : '');

export function median(a) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function percentile(a, p) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y); const i = (s.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

// Key a product by canonical name + normalized unit so $/kg and $/ea are never mixed.
export const productKey = (l) => `${l.canonical_name || l.description}||${l.normalized_unit || ''}`;

export function priced(lines) {
  return lines.filter((l) => isFinite(n(l.normalized_price)) && n(l.normalized_price) > 0 && (l.canonical_name || l.description));
}

/** One summary row per product: count, min/median/max, last price, last vs median, best store. */
export function productSummaries(lines) {
  const groups = new Map();
  for (const l of priced(lines)) {
    const k = productKey(l);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  const out = [];
  for (const [k, g] of groups) {
    g.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const prices = g.map((l) => n(l.normalized_price));
    const last = g[g.length - 1];
    const med = median(prices);
    const p10 = percentile(prices, 0.1);
    out.push({
      key: k, product: last.canonical_name || last.description, category: last.category, unit: last.normalized_unit,
      count: g.length, first_date: g[0].date, last_date: last.date,
      min: round(Math.min(...prices)), median: round(med), max: round(Math.max(...prices)),
      first: round(prices[0]), last: round(n(last.normalized_price)), last_store: last.store,
      last_vs_median_pct: round(((n(last.normalized_price) - med) / med) * 100, 1),
      change_since_first_pct: round(((n(last.normalized_price) - prices[0]) / prices[0]) * 100, 1),
      stock_up_below: g.length >= 5 ? round(p10) : '',
      best_store: bestStore(g),
    });
  }
  return out.sort((a, b) => String(a.product).localeCompare(String(b.product)));
}

function bestStore(g) {
  const byStore = new Map();
  for (const l of g) { const s = l.store || '?'; if (!byStore.has(s)) byStore.set(s, []); byStore.get(s).push(n(l.normalized_price)); }
  let best = '', bestMed = Infinity;
  for (const [s, p] of byStore) { const m = median(p); if (m < bestMed) { bestMed = m; best = s; } }
  return byStore.size > 1 ? `${best} (${round(bestMed)})` : '';
}

/** Price history rows for one product key, oldest first, with change vs previous purchase. */
export function history(lines, key) {
  const g = priced(lines).filter((l) => productKey(l) === key)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return g.map((l, i) => {
    const p = n(l.normalized_price), prev = i ? n(g[i - 1].normalized_price) : NaN;
    return { ...l, change_pct: i ? round(((p - prev) / prev) * 100, 1) : '' };
  });
}

/** Product x month table of average normalized price (pivot). */
export function monthlyPivot(lines, keys) {
  const months = [...new Set(priced(lines).map((l) => String(l.date).slice(0, 7)))].filter(Boolean).sort();
  const rows = keys.map((k) => {
    const g = priced(lines).filter((l) => productKey(l) === k);
    const row = { key: k, product: k.split('||')[0], unit: k.split('||')[1] };
    for (const m of months) {
      const p = g.filter((l) => String(l.date).startsWith(m)).map((l) => n(l.normalized_price));
      row[m] = p.length ? round(p.reduce((a, b) => a + b, 0) / p.length) : '';
    }
    return row;
  });
  return { months, rows };
}

/**
 * Personal inflation index (fixed basket, Laspeyres-style).
 * Basket = products bought in the base month AND the comparison month. Index = Σ(p_t × q_0) / Σ(p_0 × q_0) × 100,
 * where p is the month's median normalized price and q_0 the base-month quantity in base units.
 * Simplification: q_0 is approximated by base-month spend / base-month price (i.e. weights = base-month spend).
 */
export function inflationIndex(lines) {
  const ps = priced(lines);
  const months = [...new Set(ps.map((l) => String(l.date).slice(0, 7)))].filter(Boolean).sort();
  if (months.length < 2) return [];
  const base = months[0];
  const stat = (m) => {
    const map = new Map();
    for (const l of ps.filter((x) => String(x.date).startsWith(m))) {
      const k = productKey(l); if (!map.has(k)) map.set(k, { p: [], spend: 0 });
      const e = map.get(k); e.p.push(n(l.normalized_price)); e.spend += n(l.line_total) || 0;
    }
    for (const e of map.values()) e.med = median(e.p);
    return map;
  };
  const b = stat(base);
  return months.map((m) => {
    const cur = stat(m); let num = 0, den = 0, items = 0;
    for (const [k, e0] of b) {
      const e1 = cur.get(k); if (!e1) continue;
      const q0 = e0.spend / e0.med; num += e1.med * q0; den += e0.med * q0; items++;
    }
    return { month: m, index: den ? round((num / den) * 100, 1) : '', basket_items: items };
  });
}

/** Same product bought with a smaller package size at a similar or higher shelf price. */
export function shrinkflation(lines) {
  const out = []; const groups = new Map();
  for (const l of lines.filter((x) => x.canonical_name && n(x.size_value) > 0)) {
    const k = `${l.canonical_name}||${l.size_unit}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l);
  }
  for (const [k, g] of groups) {
    g.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (let i = 1; i < g.length; i++) {
      const a = g[i - 1], b = g[i];
      const pa = n(a.line_total) / (n(a.qty) || 1), pb = n(b.line_total) / (n(b.qty) || 1);
      if (n(b.size_value) < n(a.size_value) && pb >= pa * 0.97) {
        out.push({ product: b.canonical_name, from: `${a.size_value} ${a.size_unit} @ $${round(pa)} (${a.date})`,
          to: `${b.size_value} ${b.size_unit} @ $${round(pb)} (${b.date})`,
          unit_price_increase_pct: round(((pb / n(b.size_value)) / (pa / n(a.size_value)) - 1) * 100, 1) });
      }
    }
  }
  return out;
}

export function spendByCategoryMonth(lines) {
  const map = new Map(); const months = new Set();
  for (const l of lines) {
    const m = String(l.date).slice(0, 7); if (!m) continue; months.add(m);
    const c = l.category || 'Other'; if (!map.has(c)) map.set(c, {});
    map.get(c)[m] = round((map.get(c)[m] || 0) + (n(l.line_total) || 0));
  }
  const ms = [...months].sort();
  return { months: ms, rows: [...map].map(([category, v]) => ({ category, ...v })).sort((a, b) => a.category.localeCompare(b.category)) };
}

export function savingsSummary(lines) {
  const total = lines.reduce((s, l) => s + (n(l.discount) || 0), 0);
  const spend = lines.reduce((s, l) => s + (n(l.line_total) || 0), 0);
  return { discounts: round(total), spend: round(spend), pct_saved: spend ? round((total / (spend + total)) * 100, 1) : '' };
}
