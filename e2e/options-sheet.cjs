/* Browser check with a mocked API (only Vite :5173 needed): on a phone, the "choose size" sheet
   covers the menu completely (no other dish's ADD button floats over it) and adding still works.
   Usage: node e2e/options-sheet.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const categories = [{ id: 'c1', name: 'Chinese', description: '', displayOrder: 1, isActive: true }];
const mk = (id, name, extra = {}) => ({ id, name, description: '', price: 140, category: 'c1', isVegetarian: true, isAvailable: true, preparationTime: 10, ...extra });
const sizes = [{ label: 'Half', price: 140 }, { label: 'Full', price: 220 }];
const items = [mk('m1', 'Paneer Chilli 8pc', { sizes }), mk('m2', 'Mushroom Chilli 8pc', { sizes }), mk('m3', 'Veg Manchurian 8pc', { sizes }), mk('m4', 'Hakka Noodles')];

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = {};
    if (pth.startsWith('/public/tables/')) data = { id: 't1', tableNumber: '01', qrToken: 'tok' };
    else if (pth === '/public/settings') data = { serviceChargeRate: 0 };
    else if (pth === '/menu') data = { categories, items };
    r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/menu/tok');
  await p.waitForSelector('[data-testid=menu-item]');
  const card = p.locator('[data-testid=menu-item]').first();
  await card.scrollIntoViewIfNeeded();
  await p.waitForTimeout(800);
  await card.hover(); // a tap leaves the card in its raised (hover) state on phones
  await card.getByRole('button', { name: /add/i }).click();
  await p.waitForSelector('[role=dialog]');
  await p.waitForTimeout(500);
  // Every other ADD button that is on screen must be covered by the sheet or its backdrop.
  const floating = await p.evaluate(() => {
    const dialog = document.querySelector('[role=dialog]');
    return [...document.querySelectorAll('[data-testid=menu-item] button')].filter((btn) => {
      const r = btn.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return false;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && !dialog.contains(top);
    }).length;
  });
  await p.screenshot({ path: path.join(out, 'options-sheet.png') });
  ok(floating === 0, `no ADD button floats over the size sheet (found ${floating})`);
  await p.locator('[data-testid=opt-size]').nth(1).check();
  await p.click('[data-testid=opt-add]');
  await p.waitForSelector('[data-testid=view-cart]');
  ok((await p.textContent('[data-testid=view-cart]')).includes('220'), 'Full plate added to the cart (Rs 220)');
  await p.locator('[data-testid=menu-item]').nth(3).getByRole('button', { name: /add/i }).click();
  ok((await p.textContent('[data-testid=view-cart]')).includes('360'), 'dish without sizes adds straight from the menu');
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
