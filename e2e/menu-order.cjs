/* Browser check with a mocked API (only Vite :5173 needed): the customer QR menu shows
   categories as Drinks, Snacks, Chinese, Soup, Main Course, Roti & Paratha, Rice, Raita, then the rest.
   Usage: node e2e/menu-order.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

// Admin display order is deliberately scrambled, using the owner's names and the seeded variants.
const catNames = ['Main Course', 'Desserts', 'RAITA', 'Rice and Biryani', 'Roti & Paratha', 'Soups', 'Chinese', 'Starters', 'South Indian', 'Beverages'];
const expected = ['Beverages', 'Starters', 'Chinese', 'Soups', 'Main Course', 'Roti & Paratha', 'Rice and Biryani', 'RAITA', 'Desserts', 'South Indian'];
const categories = catNames.map((name, i) => ({ id: `c${i}`, name, description: '', displayOrder: i + 1, isActive: true }));
const items = categories.map((c, i) => ({ id: `m${i}`, name: `${c.name} dish`, description: 'Tasty', price: 100 + i, category: c.id, categoryName: c.name, isVegetarian: true, isAvailable: true, preparationTime: 10, options: [] }));
const table = { id: 't1', tableNumber: '01', tableName: 'Table 1', qrToken: 'tok' };
const settings = { restaurantName: 'Krishna Hotel and Restaurant', serviceChargeRate: 0, gameEnabled: true };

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
    else if (pth === '/public/settings') data = settings;
    else if (pth === '/menu') data = { categories, items };
    r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/menu/tok');
  await p.waitForSelector('section[data-cat]');
  const headings = await p.$$eval('main section h2', (els) => els.map((e) => e.textContent.trim()));
  console.log('sections:', headings.join(' | '));
  ok(JSON.stringify(headings) === JSON.stringify(expected), 'sections are in the requested order');
  const chips = await p.$$eval('nav[aria-label="Menu categories"] button', (els) => els.map((e) => e.textContent.trim()));
  ok(JSON.stringify(chips) === JSON.stringify(expected), 'category chips are in the same order');
  await p.waitForTimeout(600);
  const active = await p.$eval('nav[aria-label="Menu categories"] button.bg-\\[\\#7A4A32\\]', (e) => e.textContent.trim()).catch(() => null);
  ok(active === 'Beverages', `first chip (drinks) is highlighted on open (got ${active})`);
  await p.screenshot({ path: path.join(out, 'menu-order.png') });
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
