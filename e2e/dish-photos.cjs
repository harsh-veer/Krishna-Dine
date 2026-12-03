/* Browser check with a mocked API (only Vite :5173 needed): dishes on the printed menu card show
   their AI photo on the customer menu, an uploaded photo wins over it, dishes with no photo file
   fall back to the illustrated placeholder, and the ADD button still sits under each photo.
   Usage: node e2e/dish-photos.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

const categories = [
  { id: 'c1', name: 'Beverages', description: '', displayOrder: 1, isActive: true },
  { id: 'c2', name: 'Snacks', description: '', displayOrder: 2, isActive: true },
  { id: 'c3', name: 'Main Course', description: '', displayOrder: 3, isActive: true },
];
const dish = (id, name, category, extra = {}) => ({ id, name, description: '', price: 120, category, isVegetarian: true, isAvailable: true, preparationTime: 10, options: [], image: '', ...extra });
const items = [
  dish('a', 'Chai', 'c1'), // spelling differs from the card ("Tea"): still matches
  dish('b', 'Lassi', 'c1'),
  dish('c', 'Paneer Pakora', 'c2'),
  dish('d', 'Veg Burger', 'c2', { image: 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=' }), // owner upload wins
  dish('e', 'Special Fruit Bowl', 'c2'), // not on the card: placeholder
  dish('f', 'Paneer Handi', 'c3'), // on the card, but no photo file yet: placeholder
];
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
    else if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: false };
    else if (pth === '/menu') data = { categories, items };
    r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/menu/tok');
  await p.waitForSelector('[data-testid="menu-item"]');
  await p.waitForTimeout(1500);
  const rows = await p.$$eval('[data-testid="menu-item"]', (els) => els.map((a) => ({
    name: a.querySelector('h3').textContent.trim(),
    src: a.querySelector('img')?.getAttribute('src') || '',
    loaded: a.querySelector('img') ? a.querySelector('img').naturalWidth > 0 : false,
    addBelow: (() => { const i = a.querySelector('img') || a.querySelector('[role=img]'); const bt = a.querySelector('button'); return !!bt && bt.getBoundingClientRect().top > i.getBoundingClientRect().top + 60; })(),
  })));
  const by = (n) => rows.find((r) => r.name === n);
  ok(/dishes\/tea\.webp$/.test(by('Chai').src) && by('Chai').loaded, 'Chai matches the Tea photo');
  ok(/dishes\/lassi\.webp$/.test(by('Lassi').src) && by('Lassi').loaded, 'Lassi has its photo');
  ok(/dishes\/paneer-pakoda-8pc\.webp$/.test(by('Paneer Pakora').src) && by('Paneer Pakora').loaded, 'Paneer Pakora matches the card spelling');
  ok(by('Veg Burger').src.startsWith('data:'), 'owner-uploaded photo wins over the AI photo');
  ok(by('Special Fruit Bowl').src === '', 'dish not on the card shows the placeholder');
  ok(rows.every((r) => r.addBelow), 'ADD button sits under every photo');
  await p.screenshot({ path: path.join(out, 'dish-photos.png') });
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
