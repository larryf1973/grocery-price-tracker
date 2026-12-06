// Receipt abbreviation -> canonical product mapping.
// User mappings (Products tab in Google Sheets) override the seed list.
// Seed abbreviations are typical of Canadian chains; verify against your own receipts
// and correct in the Products tab — store POS abbreviations change without notice.

export const SEED_MAPPINGS = [
  // pattern, canonical_name, category, size_value, size_unit, store ('' = any)
  ['BAN', 'Bananas', 'Produce', '', '', ''],
  ['BANANA', 'Bananas', 'Produce', '', '', ''],
  ['APPL GALA', 'Apples, Gala', 'Produce', '', '', ''],
  ['APPLE GALA', 'Apples, Gala', 'Produce', '', '', ''],
  ['APPL MCINT', 'Apples, McIntosh', 'Produce', '', '', ''],
  ['APPL HONEYCR', 'Apples, Honeycrisp', 'Produce', '', '', ''],
  ['POT RUSSET', 'Potatoes, Russet', 'Produce', '', '', ''],
  ['ONION YEL', 'Onions, Yellow', 'Produce', '', '', ''],
  ['ONIONS YELLOW', 'Onions, Yellow', 'Produce', '', '', ''],
  ['TOM VINE', 'Tomatoes, On-the-Vine', 'Produce', '', '', ''],
  ['TOMATO RMA', 'Tomatoes, Roma', 'Produce', '', '', ''],
  ['CUKE ENG', 'Cucumber, English', 'Produce', 1, 'ea', ''],
  ['CUCUMBER ENGLISH', 'Cucumber, English', 'Produce', 1, 'ea', ''],
  ['LETT ROM', 'Lettuce, Romaine', 'Produce', 1, 'ea', ''],
  ['BROC CROWN', 'Broccoli Crowns', 'Produce', '', '', ''],
  ['CARROT', 'Carrots', 'Produce', '', '', ''],
  ['PEPPER RED', 'Peppers, Red', 'Produce', '', '', ''],
  ['AVOCADO', 'Avocado', 'Produce', 1, 'ea', ''],
  ['LEMON', 'Lemons', 'Produce', 1, 'ea', ''],
  ['STRAWB', 'Strawberries', 'Produce', '', '', ''],

  ['MLK 2% 4L', 'Milk 2%', 'Dairy', 4, 'L', ''],
  ['2% MILK 4L', 'Milk 2%', 'Dairy', 4, 'L', ''],
  ['MLK 1% 4L', 'Milk 1%', 'Dairy', 4, 'L', ''],
  ['MLK SKIM 4L', 'Milk Skim', 'Dairy', 4, 'L', ''],
  ['MLK HOMO 4L', 'Milk Homogenized 3.25%', 'Dairy', 4, 'L', ''],
  ['MLK 2% 2L', 'Milk 2%', 'Dairy', 2, 'L', ''],
  ['MLK 2%', 'Milk 2%', 'Dairy', '', '', ''],
  ['BTR SLTD', 'Butter, Salted', 'Dairy', 454, 'g', ''],
  ['BUTTER SALTED', 'Butter, Salted', 'Dairy', 454, 'g', ''],
  ['EGGS LRG 12', 'Eggs, Large', 'Dairy', 12, 'ea', ''],
  ['LG EGGS 12', 'Eggs, Large', 'Dairy', 12, 'ea', ''],
  ['EGGS LRG 18', 'Eggs, Large', 'Dairy', 18, 'ea', ''],
  ['CHS CHED', 'Cheese, Cheddar', 'Dairy', '', '', ''],
  ['CHEESE CHEDDAR', 'Cheese, Cheddar', 'Dairy', '', '', ''],
  ['YOG GREEK', 'Yogurt, Greek', 'Dairy', '', '', ''],
  ['CRM 10%', 'Cream 10%', 'Dairy', '', '', ''],
  ['CRM 35%', 'Cream 35% Whipping', 'Dairy', '', '', ''],

  ['BRD WW', 'Bread, Whole Wheat', 'Bakery', 675, 'g', ''],
  ['BREAD WW', 'Bread, Whole Wheat', 'Bakery', 675, 'g', ''],
  ['BAGELS', 'Bagels', 'Bakery', '', '', ''],

  ['CHKN BRST BNLS', 'Chicken Breast, Boneless Skinless', 'Meat', '', '', ''],
  ['CKN BRST', 'Chicken Breast, Boneless Skinless', 'Meat', '', '', ''],
  ['CHKN THGH', 'Chicken Thighs', 'Meat', '', '', ''],
  ['GRD BEEF LN', 'Ground Beef, Lean', 'Meat', '', '', ''],
  ['GR BF LEAN', 'Ground Beef, Lean', 'Meat', '', '', ''],
  ['GRD BEEF XLN', 'Ground Beef, Extra Lean', 'Meat', '', '', ''],
  ['PORK LN CHOP', 'Pork Loin Chops', 'Meat', '', '', ''],
  ['BACON', 'Bacon', 'Meat', 375, 'g', ''],
  ['SALMON ATL', 'Salmon, Atlantic', 'Seafood', '', '', ''],

  ['PC ', "President's Choice item", 'Unmapped', '', '', ''],
  ['NN ', 'No Name item', 'Unmapped', '', '', ''],
  ['GV ', 'Great Value item', 'Unmapped', '', '', 'Walmart'],
  ['KS ', 'Kirkland Signature item', 'Unmapped', '', '', 'Costco'],
  ['COMPLIMENTS', 'Compliments item', 'Unmapped', '', '', 'Sobeys'],
  ['SELECTION', 'Selection item', 'Unmapped', '', '', 'Metro'],

  ['RICE BSMTI', 'Rice, Basmati', 'Pantry', '', '', ''],
  ['PASTA SPAG', 'Pasta, Spaghetti', 'Pantry', 900, 'g', ''],
  ['FLOUR AP', 'Flour, All-Purpose', 'Pantry', '', '', ''],
  ['SUGAR GRAN', 'Sugar, Granulated', 'Pantry', '', '', ''],
  ['CNOLA OIL', 'Oil, Canola', 'Pantry', '', '', ''],
  ['OLIVE OIL EV', 'Oil, Extra Virgin Olive', 'Pantry', '', '', ''],
  ['PB SMOOTH', 'Peanut Butter, Smooth', 'Pantry', 1, 'kg', ''],
  ['COFFEE', 'Coffee', 'Pantry', '', '', ''],
  ['TP ', 'Toilet Paper', 'Household', '', '', ''],
  ['PAPER TWL', 'Paper Towels', 'Household', '', '', ''],
];

// Lines that are not products. Each returns a line_type.
export const NON_PRODUCT_PATTERNS = [
  [/\b(DEPOSIT|DEP\b|BTL DEP|CONTAINER DEP)/i, 'deposit'],
  [/\b(ECO ?FEE|ENVIRO|ENV FEE|EHF)\b/i, 'eco_fee'],
  [/\b(HST|GST|PST|QST|TAX)\b/i, 'tax'],
  [/\b(SUBTOTAL|SUB-TOTAL|SUB TOTAL)\b/i, 'subtotal'],
  [/^\s*TOTAL\b/i, 'total'],
  [/\b(VISA|MASTERCARD|MC|DEBIT|INTERAC|AMEX|CASH|CHANGE|TENDER|APPROVED)\b/i, 'payment'],
  [/\b(PC OPTIMUM|OPTIMUM PTS|POINTS|SCENE\+?|AIR MILES|MOI)\b/i, 'loyalty'],
  [/\b(SAVINGS|INSTANT SAVINGS|COUPON|TPD|MULTI ?BUY|DISC|PRICE REDUCTION|YOU SAVED)\b/i, 'discount'],
];

export function classifyLine(raw) {
  for (const [re, type] of NON_PRODUCT_PATTERNS) if (re.test(raw)) return type;
  return 'item';
}

export function cleanKey(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/\b\d{6,}\b/g, ' ')   // UPC / PLU-style codes
    .replace(/\$?\d+\.\d{2}\b/g, ' ') // prices
    .replace(/\b[HGPC]{1,2}\s*$/g, ' ') // trailing tax flags e.g. "H", "HC"
    .replace(/[^A-Z0-9%&\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find the best mapping for a raw receipt description.
 * mappings: array of {pattern, canonical_name, category, size_value, size_unit, store}
 * Exact match beats prefix match beats contains match; store-specific beats generic; longer pattern wins ties.
 */
export function findMapping(raw, store, mappings) {
  const key = cleanKey(raw);
  if (!key) return null;
  const s = (store || '').toLowerCase();
  let best = null, bestScore = -1;
  for (const m of mappings) {
    const pat = cleanKey(m.pattern);
    if (!pat) continue;
    if (m.store && s && !s.includes(m.store.toLowerCase())) continue;
    let score = -1;
    if (key === pat) score = 3000;
    else if ((key + ' ').startsWith(pat + ' ') || key.startsWith(pat)) score = 2000;
    else if ((' ' + key + ' ').includes(' ' + pat + ' ')) score = 1000;
    if (score < 0) continue;
    if (m.category === 'Unmapped') score = 1; // brand-prefix catch-alls only win when nothing specific matches
    score += pat.length + (m.store ? 500 : 0) + (m.user ? 100 : 0);
    if (score > bestScore) { best = m; bestScore = score; }
  }
  return best;
}

export function seedAsObjects() {
  return SEED_MAPPINGS.map(([pattern, canonical_name, category, size_value, size_unit, store]) =>
    ({ pattern, canonical_name, category, size_value, size_unit, store, user: false }));
}
