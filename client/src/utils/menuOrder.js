// Order of menu categories on the customer (QR) menu.
//
// The owner asked for: Drinks, Snacks, Chinese, Soup, Main Course, Roti & Paratha,
// Rice, Raita, then the rest in the printed menu card's order: Salad, South Indian,
// Ice-Cream, Thali, and after those anything else. A category is placed by:
//   1. its English name (case does not matter, "&" = "and", common variants such as
//      "Beverages", "Starters", "Indian Breads", "Rice and Biryani"), then
//   2. its Hindi name, then
//   3. if the name says nothing (e.g. "Krishna Specials", "Today's Menu"), by the dishes
//      inside it: "Masala Chai, Cold Coffee" makes it a drinks section.
// Categories that still match nothing keep the admin's display order, after Raita.
// The admin Menu page is not affected.

const KEYS = ['drinks', 'snacks', 'chinese', 'soup', 'main', 'bread', 'rice', 'raita', 'salad', 'south', 'icecream', 'thali'];
const OTHER = KEYS.length;
const RANK = Object.fromEntries(KEYS.map((k, i) => [k, i]));

// Words that identify a category from its name.
const CATEGORY_WORDS = {
  drinks: ['drink', 'drinks', 'beverage', 'beverages', 'juice', 'juices', 'shake', 'shakes', 'milkshake', 'milkshakes', 'lassi', 'tea', 'chai', 'coffee', 'mocktail', 'mocktails', 'soda', 'cold drink', 'cold drinks', 'thanda', 'thande', 'sharbat', 'sherbet', 'refreshment', 'refreshments', 'cooler', 'coolers', 'hot and cold'],
  snacks: ['snack', 'snacks', 'starter', 'starters', 'appetizer', 'appetizers', 'appetiser', 'appetisers', 'chaat', 'chat', 'pakora', 'pakoras', 'pakoda', 'pakode', 'pakore', 'nashta', 'fast food', 'fastfood', 'tandoori starters', 'kebab', 'kebabs', 'tikka', 'sandwich', 'sandwiches', 'burger', 'burgers', 'pizza', 'pizzas', 'fries', 'maggi', 'pasta', 'quick bites', 'bites', 'evening snacks'],
  chinese: ['chinese', 'indo chinese', 'chineese', 'chinise', 'noodle', 'noodles', 'manchurian', 'chowmein', 'chow mein', 'momo', 'momos', 'oriental', 'chilli'],
  soup: ['soup', 'soups', 'shorba', 'shorbas'],
  main: ['main course', 'main courses', 'maincourse', 'mains', 'main', 'curry', 'curries', 'sabzi', 'sabzii', 'sabji', 'subzi', 'subji', 'gravy', 'gravies', 'dal', 'dals', 'daal', 'paneer', 'veg main course', 'kofta'],
  bread: ['roti', 'rotis', 'paratha', 'parathas', 'parantha', 'paranthe', 'paranthas', 'prantha', 'naan', 'naans', 'nan', 'bread', 'breads', 'kulcha', 'kulchas', 'chapati', 'chapatti', 'chapatis', 'phulka', 'puri', 'poori', 'tandoor', 'tandoori breads', 'tawa'],
  rice: ['rice', 'biryani', 'biriyani', 'biryanis', 'pulao', 'pulav', 'pulaos', 'khichdi', 'chawal'],
  raita: ['raita', 'raitas', 'raeta', 'curd', 'dahi', 'yogurt', 'yoghurt'],
  salad: ['salad', 'salads', 'salaad'],
  south: ['south indian', 'south', 'dosa', 'dosas', 'idli', 'idly', 'uttapam', 'dosa and idli'],
  icecream: ['ice cream', 'ice creams', 'icecream', 'icecreams', 'kulfi', 'dessert', 'desserts', 'sweet', 'sweets', 'mithai'],
  thali: ['thali', 'thalis', 'thaali', 'combo', 'combos', 'meal', 'meals'],
};

// Hindi words (Devanagari) for the same groups, matched against the Hindi name.
const HINDI_WORDS = {
  drinks: ['पेय', 'ड्रिंक', 'पेय पदार्थ', 'चाय', 'कॉफी', 'लस्सी', 'शेक', 'जूस', 'ठंडा', 'शरबत'],
  snacks: ['नाश्ता', 'नाश्ते', 'स्नैक', 'स्टार्टर', 'चाट', 'पकौड़', 'पकोड़'],
  chinese: ['चाइनीज', 'चाइनीज़', 'चायनीज', 'चीनी', 'नूडल', 'मंचूरियन', 'मोमो'],
  soup: ['सूप', 'शोरबा'],
  main: ['मुख्य', 'मेन कोर्स', 'सब्जी', 'सब्ज़ी', 'दाल', 'करी'],
  bread: ['रोटी', 'पराठा', 'परांठा', 'नान', 'कुलचा', 'चपाती', 'पूरी', 'तंदूर'],
  rice: ['चावल', 'बिरयानी', 'पुलाव', 'राइस', 'खिचड़ी'],
  raita: ['रायता', 'दही'],
  salad: ['सलाद'],
  south: ['साउथ', 'दक्षिण', 'डोसा', 'इडली'],
  icecream: ['आइसक्रीम', 'आइस क्रीम', 'कुल्फी', 'मिठाई', 'मीठा'],
  thali: ['थाली'],
};

// Words that identify a single dish, used only when the category name says nothing.
const DISH_WORDS = {
  drinks: ['tea', 'chai', 'coffee', 'lassi', 'shake', 'milkshake', 'juice', 'soda', 'lemonade', 'nimbu', 'shikanji', 'cold drink', 'coke', 'pepsi', 'sprite', 'thums up', 'limca', 'fanta', 'water', 'mojito', 'buttermilk', 'chaas', 'chhach', 'milk', 'mocktail', 'cola', 'jaljeera', 'sharbat', 'frappe', 'cold coffee'],
  snacks: ['pakora', 'pakoda', 'samosa', 'tikki', 'chaat', 'fries', 'sandwich', 'burger', 'pizza', 'kebab', 'kabab', 'tikka', 'cutlet', 'maggi', 'pasta', 'bhel', 'pav bhaji', 'vada pav', 'nuggets', 'finger', 'papad', 'peanut masala', 'chilla', 'poha'],
  chinese: ['manchurian', 'noodles', 'noodle', 'chowmein', 'chow mein', 'hakka', 'chilli', 'momo', 'momos', 'spring roll', 'fried rice', 'schezwan', 'szechuan', 'american chopsuey', 'chopsuey', 'honey chilli', 'dragon'],
  soup: ['soup', 'shorba'],
  main: ['butter masala', 'kadai', 'kadhai', 'kofta', 'korma', 'dal', 'daal', 'curry', 'sabzi', 'sabji', 'matar', 'chole', 'chana masala', 'rajma', 'palak', 'malai', 'do pyaza', 'bhurji', 'makhani', 'handi', 'jalfrezi', 'kadhi', 'aloo gobi', 'dum aloo', 'mix veg', 'thali', 'paneer masala', 'shahi'],
  bread: ['roti', 'naan', 'nan', 'paratha', 'parantha', 'kulcha', 'chapati', 'phulka', 'puri', 'poori', 'bhatura', 'lachha'],
  rice: ['rice', 'biryani', 'biriyani', 'pulao', 'pulav', 'khichdi'],
  raita: ['raita', 'curd', 'dahi'],
  salad: ['salad'],
  south: ['dosa', 'idli', 'idly', 'uttapam', 'vada', 'sambar', 'sambhar'],
  icecream: ['ice cream', 'kulfi', 'scotch', 'kesar pista', 'chocolate', 'kheer', 'gulab jamun', 'rasgulla', 'halwa'],
  thali: ['thali'],
};

// When a name fits two groups, the more specific dish type wins: check these first.
// ("Chinese Soup" -> Soup, "Chinese Starters" -> Chinese, "Paneer Paratha" -> Roti & Paratha.)
const NAME_CHECK = ['thali', 'icecream', 'south', 'salad', 'raita', 'soup', 'rice', 'bread', 'drinks', 'chinese', 'snacks', 'main'];
// For single dishes, Chinese is checked early so "Veg Fried Rice" and "Chilli Paneer" count as Chinese.
const DISH_CHECK = ['thali', 'icecream', 'south', 'salad', 'raita', 'soup', 'chinese', 'bread', 'rice', 'drinks', 'snacks', 'main'];

const norm = (s) =>
  ` ${String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

function matchLatin(text, words, order) {
  const n = norm(text);
  if (!n.trim()) return OTHER;
  for (const key of order) {
    if (words[key].some((w) => n.includes(` ${w} `))) return RANK[key];
  }
  return OTHER;
}

function matchHindi(text) {
  const s = String(text || '');
  if (!s.trim()) return OTHER;
  for (const key of NAME_CHECK) {
    if (HINDI_WORDS[key].some((w) => s.includes(w))) return RANK[key];
  }
  return OTHER;
}

/** Position of a category name in the customer order (0-11), or 12 for "other". */
export function categoryRank(name, nameHi) {
  const r = matchLatin(name, CATEGORY_WORDS, NAME_CHECK);
  return r !== OTHER ? r : matchHindi(nameHi);
}

/** Position of a single dish (used to place categories whose name says nothing). */
export function dishRank(name) {
  return matchLatin(name, DISH_WORDS, DISH_CHECK);
}

function rankFromDishes(items) {
  const votes = new Array(OTHER).fill(0);
  for (const it of items || []) {
    const r = dishRank(it.name);
    if (r !== OTHER) votes[r] += 1;
  }
  const best = Math.max(...votes);
  // Need at least half the dishes to agree, so a mixed "Specials" section stays where it is.
  if (!best || best * 2 < (items || []).length) return OTHER;
  return votes.indexOf(best);
}

/**
 * Returns a new array of categories in customer order. Ties keep their incoming
 * (admin display) order. `items` is optional: when given, categories with an unhelpful
 * name are placed by the dishes inside them.
 */
export function sortCustomerCategories(categories, items = []) {
  return categories
    .map((c, i) => {
      let r = categoryRank(c.name, c.nameHi);
      if (r === OTHER) r = rankFromDishes(items.filter((it) => it.category === c.id));
      return { c, i, r };
    })
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}
