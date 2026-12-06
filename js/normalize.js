// Unit handling and normalized unit-price calculation.
// All normalized prices are CAD per kg, per L, or per each (ea).

export const LB_TO_KG = 0.45359237; // exact, by definition
export const OZ_TO_G = 28.349523125; // exact (avoirdupois ounce)
export const FLOZ_TO_ML = 28.4130625; // Imperial fl oz. US fl oz = 29.5735 mL (flag on import)

const UNIT_ALIASES = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilogram: 'kg',
  g: 'g', gr: 'g', gram: 'g', grams: 'g',
  lb: 'lb', lbs: 'lb', '#': 'lb',
  oz: 'oz',
  l: 'L', lt: 'L', ltr: 'L', litre: 'L', liter: 'L',
  ml: 'mL', mls: 'mL',
  ea: 'ea', each: 'ea', ct: 'ea', pk: 'ea', pc: 'ea', pcs: 'ea', un: 'ea', unit: 'ea',
  dz: 'dozen', doz: 'dozen', dozen: 'dozen',
};

export function canonicalUnit(u) {
  if (!u) return '';
  const k = String(u).trim().toLowerCase().replace(/\.$/, '');
  return UNIT_ALIASES[k] || '';
}

// Convert a quantity to its base unit (kg, L, ea).
// Returns { value, base, converted } where converted notes any non-metric conversion.
export function toBase(value, unit) {
  const u = canonicalUnit(unit);
  const v = Number(value);
  if (!isFinite(v) || v <= 0) return null;
  switch (u) {
    case 'kg': return { value: v, base: 'kg', converted: '' };
    case 'g': return { value: v / 1000, base: 'kg', converted: '' };
    case 'lb': return { value: v * LB_TO_KG, base: 'kg', converted: `lb→kg ×${LB_TO_KG}` };
    case 'oz': return { value: (v * OZ_TO_G) / 1000, base: 'kg', converted: `oz→kg ×${OZ_TO_G / 1000}` };
    case 'L': return { value: v, base: 'L', converted: '' };
    case 'mL': return { value: v / 1000, base: 'L', converted: '' };
    case 'ea': return { value: v, base: 'ea', converted: '' };
    case 'dozen': return { value: v * 12, base: 'ea', converted: 'dozen→ea ×12' };
    default: return null;
  }
}

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Compute normalized unit price for a line item.
 * line fields used:
 *   line_total   – net price paid for the line after discounts, excluding deposit/eco fee (CAD)
 *   qty          – count of packages (default 1) OR weight when priced by weight
 *   qty_unit     – 'ea' for packages, or kg/lb/g for weighed items
 *   size_value, size_unit – package size (e.g. 2, 'L'; 454, 'g'); ignored for weighed items
 * Returns { normalized_price, normalized_unit, conversion_note } or blanks if not computable.
 */
export function normalizedPrice(line) {
  const total = Number(line.line_total);
  if (!isFinite(total) || total <= 0) return { normalized_price: '', normalized_unit: '', conversion_note: '' };
  const qty = Number(line.qty) > 0 ? Number(line.qty) : 1;
  const qUnit = canonicalUnit(line.qty_unit) || 'ea';

  // Priced by weight: qty is the weight
  if (qUnit !== 'ea' && qUnit !== 'dozen') {
    const b = toBase(qty, qUnit);
    if (b) return { normalized_price: round(total / b.value), normalized_unit: `$/${b.base}`, conversion_note: b.converted };
  }
  // Packaged: count × package size
  const count = qUnit === 'dozen' ? qty * 12 : qty;
  const size = toBase(line.size_value, line.size_unit);
  if (size) {
    return { normalized_price: round(total / (count * size.value)), normalized_unit: `$/${size.base}`, conversion_note: size.converted };
  }
  return { normalized_price: round(total / count), normalized_unit: '$/ea', conversion_note: '' };
}

// Parse a package size from free text, e.g. "2L", "454 G", "1.36KG", "12PK", "500ML".
export function parseSize(text) {
  if (!text) return null;
  const m = String(text).match(/(\d+(?:[.,]\d+)?)\s*(kg|g|lbs?|oz|ml|l|lt|pk|ct|ea|dz)\b/i);
  if (!m) return null;
  const value = Number(m[1].replace(',', '.'));
  const unit = canonicalUnit(m[2]);
  if (!unit || !(value > 0)) return null;
  return { value, unit };
}
