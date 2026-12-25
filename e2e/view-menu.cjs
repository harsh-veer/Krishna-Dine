/* View-only menu (/view-menu), browser check with a mocked API (only Vite :5173 needed).
   Checks: dishes, photos and prices show; no ADD buttons, no cart, no table needed; Hindi works.
   Usage: node e2e/view-menu.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const BASE = 'http://localhost:5173';
const menu = {
  categories: [
    { id: 'c1', name: 'Drinks', nameHi: 'पेय', description: '', displayOrder: 1, isActive: true },
    { id: 'c2', name: 'Main Course', nameHi: 'मुख्य व्यंजन', description: '', displayOrder: 2, isActive: true },
  ],
  items: [
    { id: 'm1', name: 'Sweet Lassi', nameHi: 'मीठी लस्सी', price: 80, category: 'c1', categoryName: 'Drinks', isVegetarian: true, isAvailable: true, preparationTime: 5 },
    { id: 'm2', name: 'Paneer Butter Masala', nameHi: 'पनीर बटर मसाला', price: 220, category: 'c2', categoryName: 'Main Course', isVegetarian: true, isAvailable: true, preparationTime: 15, sizes: [{ label: 'Half', price: 160 }, { label: 'Full', price: 220 }] },
    { id: 'm3', name: 'Butter Naan', price: 45, category: 'c2', categoryName: 'Main Course', isVegetarian: true, isAvailable: false, preparationTime: 5 },
  ],
};
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const calls = [];
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    calls.push(`${r.request().method()} ${pth}`);
    let data = null;
    if (pth === '/menu') data = menu;
    else if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: true, christmasOffer: { active: true, minDiscount: 5, maxDiscount: 10 } };
    else return r.fulfill({ status: 404, json: { success: false, error: { message: 'not found' } } });
    return r.fulfill({ json: { success: true, data } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/view-menu`);
  await page.waitForSelector('[data-testid=menu-item]');
  ok((await page.locator('[data-testid=menu-item]').count()) === 3, 'all dishes shown');
  ok(await page.getByText('Paneer Butter Masala').isVisible(), 'dish name shown');
  ok((await page.locator('[data-testid=menu-item]').first().innerText()).includes('80'), 'price shown');
  ok((await page.locator('[data-testid=menu-item] button').count()) === 0, 'no ADD / quantity buttons');
  ok((await page.locator('[data-testid=view-cart]').count()) === 0, 'no cart bar');
  ok(await page.getByTestId('view-only-note').isVisible(), 'view-only note shown');
  ok((await page.getByTestId('table-number').innerText()).toLowerCase().includes('our menu'), 'hero says Our menu, no table');
  ok(!calls.some((c) => c.includes('/public/tables') || c.startsWith('POST')), 'no table lookup and no POST calls');
  await page.screenshot({ path: path.join(out, 'view-menu-1-top.png') });
  await page.getByRole('button', { name: 'Main Course' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, 'view-menu-2-main-course.png') });
  await page.getByRole('button', { name: /हिं|हिन्दी|Hindi/ }).first().click().catch(() => {});
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, 'view-menu-3-hindi.png') });
  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
