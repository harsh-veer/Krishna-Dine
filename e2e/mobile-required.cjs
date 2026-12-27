/* Browser check with a mocked API (only Vite :5173 needed): the QR cart refuses to place an order
   without a valid mobile number (EN + HI), and the mock runs the real server validator on the order.
   Usage: node e2e/mobile-required.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const v = require('../server/validators');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const BASE = 'http://localhost:5173';
const table = { id: 't4', tableNumber: '04', tableName: 'Table 4', qrToken: 'tok' };
const menu = { categories: [{ id: 'c1', name: 'Main Course', description: '', displayOrder: 1, isActive: true }], items: [{ id: '0123456789abcdef01234567', name: 'Paneer Butter Masala', description: '', price: 220, category: 'c1', isVegetarian: true, isAvailable: true, preparationTime: 15, options: [] }] };
const placed = [];

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: false, gameMaxDiscount: 5, christmasOffer: { active: false } };
    else if (pth.startsWith('/public/tables/')) data = table;
    else if (pth === '/menu') data = menu;
    else if (pth === '/orders' && r.request().method() === 'POST') {
      const body = r.request().postDataJSON();
      const res = v.orders.create.safeParse({ ...body, qrToken: 'tok-123456789' });
      if (!res.success) return r.fulfill({ status: 400, json: { success: false, error: { message: res.error.issues[0].message } } });
      placed.push(res.data);
      return r.fulfill({ status: 201, json: { success: true, data: { order: { id: 'o1', orderNumber: 'KD-1', items: [], orderStatus: 'pending', statusHistory: [] }, accessToken: 'tok.o1' } } });
    }
    return r.fulfill({ json: { success: true, data } });
  });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/menu/tok-123456789`);
  await p.click('button[aria-label="Add Paneer Butter Masala"]');
  await p.click('[data-testid=view-cart]');
  await p.fill('#customerName', 'Ravi');
  await p.fill('#customerPhone', '');
  ok((await p.textContent('label[for=customerPhone]')).includes('*'), 'mobile field is marked required');
  await p.click('[data-testid=place-order]');
  await p.getByText('Please enter your mobile number').waitFor();
  await p.screenshot({ path: path.join(out, 'mobile-required-empty.png') });
  ok(placed.length === 0, 'empty mobile: order is not placed, message shown');
  await p.fill('#customerPhone', '12345');
  await p.click('[data-testid=place-order]');
  await p.getByText('Enter a valid 10-digit mobile number').waitFor();
  ok(placed.length === 0, 'short number: order is not placed');
  await p.fill('#customerPhone', '98765 43210');
  await p.click('[data-testid=place-order]');
  await p.waitForTimeout(1500);
  ok(placed.length === 1 && placed[0].customerPhone === '9876543210', 'valid number: order placed with the mobile number');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
