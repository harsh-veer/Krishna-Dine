// Order of menu categories on the customer (QR) menu.
//
// The owner asked for: Drinks, Snacks, Chinese, Soup, Main Course, Roti & Paratha,
// Rice, Raita, then everything else. Category names are matched loosely (case does not
// matter, "&" = "and", common variants like "Beverages", "Starters", "Indian Breads").
// Categories that match none of these keep the admin's display order, after the list.
// The admin Menu page is not affected.

const GROUPS = [
  { key: 'drinks', words: ['drink', 'drinks', 'beverage', 'beverages', 'juice', 'juices', 'shake', 'shakes', 'lassi', 'tea', 'chai', 'coffee', 'mocktail', 'mocktails', 'soda', 'cold drink', 'cold drinks'] },
  { key: 'snacks', words: ['snack', 'snacks', 'starter', 'starters', 'appetizer', 'appetizers', 'appetiser', 'appetisers', 'chaat', 'pakora', 'pakoda', 'pakode', 'nashta', 'fast food'] },
  { key: 'chinese', words: ['chinese', 'indo chinese', 'noodle', 'noodles', 'manchurian', 'chowmein', 'chow mein'] },
  { key: 'soup', words: ['soup', 'soups', 'shorba'] },
  { key: 'main', words: ['main course', 'main courses', 'maincourse', 'mains', 'main', 'curry', 'curries', 'sabzi', 'sabji', 'gravy', 'dal', 'daal'] },
  { key: 'bread', words: ['roti', 'rotis', 'paratha', 'parathas', 'parantha', 'paranthe', 'naan', 'naans', 'bread', 'breads', 'kulcha', 'chapati', 'chapatti', 'phulka', 'tandoori roti'] },
  { key: 'rice', words: ['rice', 'biryani', 'biriyani', 'pulao', 'pulav', 'jeera rice'] },
  { key: 'raita', words: ['raita', 'raitas', 'curd', 'dahi'] },
];

// When a name fits two groups (e.g. "Chinese Soup", "Chinese Rice", "Paneer Paratha
// & Curd"), the more specific dish type wins: check these first.
const CHECK_ORDER = ['raita', 'soup', 'rice', 'bread', 'drinks', 'chinese', 'snacks', 'main'];

const norm = (s) =>
  ` ${String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

const RANK = Object.fromEntries(GROUPS.map((g, i) => [g.key, i]));
const BY_KEY = Object.fromEntries(GROUPS.map((g) => [g.key, g]));

/** Position of a category name in the customer order (0-7), or GROUPS.length for "other". */
export function categoryRank(name) {
  const n = norm(name);
  for (const key of CHECK_ORDER) {
    if (BY_KEY[key].words.some((w) => n.includes(` ${w} `))) return RANK[key];
  }
  return GROUPS.length;
}

/** Returns a new array in customer order. Ties keep their incoming (admin) order. */
export function sortCustomerCategories(categories) {
  return categories
    .map((c, i) => ({ c, i, r: categoryRank(c.name) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}
