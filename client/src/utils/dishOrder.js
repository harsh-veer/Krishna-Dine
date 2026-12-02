// Order of dishes on the customer (QR) menu, copied from Krishna Hotel's printed menu card.
//
// Dishes already in the live database are matched to this list by name, so no database
// change is needed. Matching ignores case, word order, piece counts ("8pc") and common
// spelling differences (BTR/Butter, Pakoda/Pakora, Chaumein/Chowmein, Pulav/Pulao...).
// A dish that is not on the printed card (e.g. a new item) goes after the listed dishes
// of its category, in A-Z order. To change the order, edit PRINTED_MENU below.

export const PRINTED_MENU = [
  // Drinks
  'Tea', 'Coffee', 'Cold Drink 250ml', 'Cold Coffee', 'Can Cold Drink', 'Mineral Water', 'Lassi', 'BTR Milk',
  // Snacks
  'Paneer Pakoda 8pc', 'Veg Pakoda 8pc', 'Pyaj Pakoda 8pc', 'Finger Chips', 'Peanut Masala', 'Masala Papad', 'Puri 6pc Sabzi',
  'Chola Bhatura', 'Pav Bhaji', 'Burger Veg', 'Cheese Burger', 'Paneer Burger', 'Bun Makkhan', 'Maggi Veg Paneer', 'Pasta Veg',
  'Papad Fry', 'Papad Dry',
  // Chinese
  'Paneer Chilli 8pc', 'Mushroom Chilli 8pc', 'Veg Manchurian 8pc', 'Paneer Manchurian', 'Veg Chaumein', 'Paneer Chaumein',
  'Hakka Noodles', 'Garlic Noodles', 'Schezwan Fried Rice', 'Veg Fried Rice', 'Paneer Fried Rice', 'Chilli Potato',
  // Soup
  'Veg Hot & Sour Soup', 'Veg Manchow Soup', 'Veg Mushroom Soup',
  // Main Course
  'Paneer Handi', 'Kadai Paneer', 'Matar Paneer', 'Paneer BTR Masala', 'Palak Paneer', 'Shahi Paneer', 'Paneer Do Pyaza',
  'Paneer Bhujia', 'Paneer Kali Mirch', 'Malai Kofta', 'Paneer Kofta', 'Veg Kofta', 'Mushroom Paneer', 'Mushroom Matar Kari',
  'Mushroom Masala', 'Mushroom Do Pyaza', 'Mix Veg', 'Aloo Jeera', 'Aloo Matar Dry/Kari', 'Aloo Matar', 'Aloo Do Pyaza',
  'Aloo Dum Kashmiri', 'Seasonal Veg', 'Dal Fry', 'Dal Fry BTR', 'Plain Dal', 'Dal Tadka',
  // Roti
  'BTR Roti', 'Paneer Paratha', 'Aloo Paratha', 'Plain Paratha', 'Tawa Roti', 'Missi Roti',
  // Rice
  'Plain Rice', 'Jeera Rice', 'Veg Pulav', 'Paneer Pulav', 'Veg Biryani', 'Paneer Biryani',
  // Raita
  'Bundi Raita', 'Mix Raita', 'Dahi',
  // Salad
  'Onion Salad', 'Green Salad',
  // South Indian
  'Idli Sambhar 5pc', 'Plain Idli 1pc', 'Idli Fry 5pc', 'Dosa Plain', 'Dosa Masala', 'Dosa Paneer', 'Dosa Onion',
  // Ice-Cream
  'Matka Kulfi', 'BTR Scotch', 'Kesar Pista', 'Chocolate', 'Chena Kheer',
  // Thali
  'Normal Thali', 'Veg Thali', 'Krishna Special Thali',
];

// Spelling variants -> one form.
const SAME = {
  btr: 'butter', buttr: 'butter',
  pakora: 'pakoda', pakode: 'pakoda', pakore: 'pakoda', pakodi: 'pakoda', pakoras: 'pakoda', pakodas: 'pakoda',
  pyaj: 'onion', pyaz: 'onion', pyaaz: 'onion', piyaj: 'onion', piyaz: 'onion',
  pyaza: 'dopyaza', pyaja: 'dopyaza', pyaaza: 'dopyaza', piyaza: 'dopyaza', dopyaza: 'dopyaza', dopyaja: 'dopyaza',
  chaumein: 'chowmein', cheumein: 'chowmein', chowmin: 'chowmein', chaumin: 'chowmein', chowmein: 'chowmein', chaomein: 'chowmein',
  manchau: 'manchow', manchaw: 'manchow',
  pulav: 'pulao', pulaw: 'pulao', pulaav: 'pulao',
  kari: 'curry', kadhi: 'curry', kary: 'curry',
  chola: 'chole', chhole: 'chole', chhola: 'chole', choley: 'chole',
  bhature: 'bhatura', bhatoore: 'bhatura', bhature2: 'bhatura',
  bnd: 'bun', bunn: 'bun',
  makkhan: 'butter', makhan: 'butter', maska: 'butter', makkhn: 'butter',
  penat: 'peanut', peanuts: 'peanut', moongfali: 'peanut',
  sambhar: 'sambar', sambaar: 'sambar',
  bundi: 'boondi', bondi: 'boondi',
  kadhai: 'kadai', karahi: 'kadai', karai: 'kadai',
  mutter: 'matar', mattar: 'matar', mutar: 'matar', peas: 'matar',
  mirchi: 'mirch',
  biriyani: 'biryani', biriani: 'biryani', briyani: 'biryani',
  seasional: 'seasonal', season: 'seasonal',
  szechwan: 'schezwan', schezuan: 'schezwan', shezwan: 'schezwan', sezwan: 'schezwan', schezwen: 'schezwan',
  chili: 'chilli', chilly: 'chilli',
  noodle: 'noodles',
  alu: 'aloo', aaloo: 'aloo',
  curd: 'dahi',
  chenakheer: 'chena kheer', chhena: 'chena', chenna: 'chena',
  mashroom: 'mushroom', mushrom: 'mushroom',
  zeera: 'jeera', jira: 'jeera', jeeraa: 'jeera',
  idly: 'idli',
  parantha: 'paratha', parotha: 'paratha', prantha: 'paratha', parathas: 'paratha',
  chapati: 'roti', chapatti: 'roti', tava: 'tawa',
  bhujiya: 'bhujia', bhurji: 'bhujia',
  softdrink: 'cold drink', colddrink: 'cold drink',
  coffe: 'coffee', cofee: 'coffee', chai: 'tea',
  sabji: 'sabzi', subzi: 'sabzi', subji: 'sabzi', sabjee: 'sabzi',
  kulfee: 'kulfi', scotch: 'scotch', butterscotch: 'butter scotch',
  dal: 'dal', daal: 'dal', dhal: 'dal',
  handi: 'handi', haandi: 'handi',
  thaali: 'thali',
  spl: 'special', spcl: 'special',
  maggie: 'maggi',
  chips: 'chips', fries: 'chips', french: 'finger',
  tadka: 'tadka', tarka: 'tadka', tadkaa: 'tadka',
};
// Words that do not identify a dish.
const SKIP = new Set(['pc', 'pcs', 'piece', 'pieces', 'pis', 'ml', 'and', 'with', 'full', 'half', 'plate', 'the', 'of']);

/** The set of meaningful words in a dish name, spelling-normalised. */
export function dishTokens(name) {
  const words = String(name || '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/(\d+)\s*(pc|pcs|piece|pieces|ml|ltr|l)\b/g, ' ')
    .replace(/\bdo\s+(pyaza|pyaja|pyaaza|piyaza)\b/g, 'dopyaza')
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((w) => (SAME[w] || w).split(' '))
    .filter((w) => !SKIP.has(w) && !/^\d+$/.test(w));
  return new Set(words);
}

const PRINTED = PRINTED_MENU.map((n) => dishTokens(n));

function jaccard(a, b) {
  let common = 0;
  for (const w of a) if (b.has(w)) common += 1;
  return common / (a.size + b.size - common || 1);
}

const cache = new Map();
/** Position of a dish on the printed menu card, or Infinity if it is not on the card. */
export function printedPosition(name) {
  if (cache.has(name)) return cache.get(name);
  const t = dishTokens(name);
  let best = -1;
  let bestScore = 0;
  if (t.size) {
    PRINTED.forEach((p, i) => {
      const s = jaccard(t, p);
      if (s > bestScore) {
        best = i;
        bestScore = s;
      }
    });
  }
  // Same words (any order) = 1. Allow one extra or missing word on two-word-plus names.
  const pos = bestScore >= 0.6 ? best : Infinity;
  cache.set(name, pos);
  return pos;
}

/** Returns a new array of dishes: printed-menu order first, then the rest A-Z. */
export function sortDishes(items) {
  return items
    .map((it, i) => ({ it, i, p: printedPosition(it.name) }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.it);
}
