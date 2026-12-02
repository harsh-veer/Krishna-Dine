/* Browser check with a mocked API (only Vite :5173 needed): the customer QR menu shows
   categories as Drinks, Snacks, Chinese, Soup, Main Course, Roti, Rice, Raita, Salad, South Indian,
   Ice-Cream, Thali, and dishes inside each in the printed menu card's order, even when the database
   spells them differently and returns them A-Z (as the server does).
   Usage: node e2e/menu-order.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Expected order, with dish names spelled the way staff might type them into admin.
const menuCard = [
  ['Beverages', ['Chai', 'Coffee', 'Cold Drink', 'Cold Coffee', 'Mineral Water', 'Lassi']],
  ['Snacks', ['Paneer Pakora', 'Onion Pakoda', 'French Fries', 'Veg Burger', 'Bun Maska', 'Papad Fry', 'Samosa']],
  ['Chinese', ['Chilli Paneer', 'Veg Manchurian', 'Veg Chowmein', 'Hakka Noodles', 'Veg Fried Rice', 'Chilli Potato']],
  ['Soup', ['Hot and Sour Soup', 'Veg Manchow Soup', 'Mushroom Soup']],
  ['Main Course', ['Paneer Handi', 'Kadhai Paneer', 'Mutter Paneer', 'Paneer Butter Masala', 'Shahi Paneer', 'Malai Kofta', 'Mix Veg', 'Dal Fry', 'Dal Tadka']],
  ['Roti', ['Butter Roti', 'Aloo Paratha', 'Tawa Roti', 'Missi Roti']],
  ['Rice', ['Plain Rice', 'Jeera Rice', 'Veg Pulao', 'Veg Biryani']],
  ['Raita', ['Boondi Raita', 'Mix Raita', 'Dahi']],
  ['Salad', ['Onion Salad', 'Green Salad']],
  ['South Indian', ['Idli Sambar', 'Plain Dosa', 'Masala Dosa']],
  ['Ice-Cream', ['Matka Kulfi', 'Butter Scotch', 'Chocolate']],
  ['Thali', ['Normal Thali', 'Veg Thali', 'Krishna Special Thali']],
];
// The admin display order is scrambled on purpose.
const scrambled = [4, 11, 7, 6, 5, 3, 2, 1, 9, 10, 8, 0];
const categories = scrambled.map((k, i) => ({ id: `c${k}`, name: menuCard[k][0], description: '', displayOrder: i + 1, isActive: true }));
const items = menuCard
  .flatMap(([, dishes], k) => dishes.map((name, j) => ({ id: `m${k}-${j}`, name, description: '', price: 100, category: `c${k}`, isVegetarian: true, isAvailable: true, preparationTime: 10, options: [] })))
  .sort((a, b) => a.name.localeCompare(b.name)); // server returns dishes A-Z
const table = { id: 't1', tableNumber: '01', tableName: 'Table 1', qrToken: 'tok' };

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = {};
    if (pth.startsWith('/public/tables/')) data = table;
    else if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: true };
    else if (pth === '/menu') data = { categories, items };
    r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/menu/tok');
  await p.waitForSelector('section[data-cat]');
  const got = await p.$$eval('main section', (els) => els.map((s) => [s.querySelector('h2').textContent.trim(), [...s.querySelectorAll('h3')].map((h) => h.textContent.trim())]));
  ok(same(got.map((g) => g[0]), menuCard.map((m) => m[0])), 'categories: ' + got.map((g) => g[0]).join(' | '));
  for (const [cat, dishes] of menuCard) {
    const g = got.find((x) => x[0] === cat);
    ok(g && same(g[1], dishes), `${cat}: ${g ? g[1].join(', ') : 'missing'}`);
  }
  const chips = await p.$$eval('nav[aria-label="Menu categories"] button', (els) => els.map((e) => e.textContent.trim()));
  ok(same(chips, menuCard.map((m) => m[0])), 'category chips are in the same order');
  await p.waitForTimeout(600);
  const active = await p.$eval('nav[aria-label="Menu categories"] button.bg-\\[\\#7A4A32\\]', (e) => e.textContent.trim()).catch(() => null);
  ok(active === menuCard[0][0], `drinks chip is highlighted on open (got ${active})`);
  await p.screenshot({ path: path.join(out, 'menu-order.png') });
  await p.evaluate(() => window.scrollTo(0, document.querySelector('section[data-cat="c4"]').offsetTop - 120));
  await p.waitForTimeout(800);
  await p.screenshot({ path: path.join(out, 'menu-order-main-course.png') });
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
