/* Browser check with a mocked API (only Vite :5173 needed): the "Reserved table" QR code.
   Guests open /reserved, see only tables 1-6, pick one, order, and the order carries reserved: true
   (checked with the real server validator); staff and the owner see the Reserved badge.
   The mock filters tables with the real server rule (server/utils/reservedTables.js).
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/reserved-table-qr.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const v = require('../server/validators');
const { isReservedTableNumber } = require('../server/utils/reservedTables');
const { computeTotals } = require('../server/services/pricingService');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const BASE = 'http://localhost:5173';
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'admin@krishnadine.local', role: 'admin', isOwner: true };
const allTables = ['01', '02', '03', '04', '05', '06', '07', '08', '10', '12'].map((n) => ({ id: `t${n}`, tableNumber: n, label: '' }));
const menu = { categories: [{ id: 'c1', name: 'Main Course', description: '', displayOrder: 1, isActive: true }], items: [{ id: '0123456789abcdef01234567', name: 'Paneer Butter Masala', description: '', price: 220, category: 'c1', isVegetarian: true, isAvailable: true, preparationTime: 15, options: [] }] };
const items = [{ menuItem: '0123456789abcdef01234567', name: 'Paneer Butter Masala', price: 220, quantity: 1, isVegetarian: true, notes: '' }];
const now = new Date().toISOString();
const order = (id, reserved) => ({ id, orderNumber: `KD-20261227-00${id.slice(1)}`, tableId: 't03', tableNumber: reserved ? '03' : '09', customerName: reserved ? 'Sharma ji' : 'Ravi', customerPhone: '9876543210', specialInstructions: '', reserved, items, ...computeTotals(items, { roundTotal: true }), discountSource: null, orderStatus: 'pending', paymentStatus: 'pending', paymentMethod: null, isClosed: false, createdAt: now, updatedAt: now, statusHistory: [{ status: 'pending', at: now, byName: 'Customer' }], invoiceNumber: null, localDate: '2026-12-27', feedback: null, version: 1 });
const orders = { o1: order('o1', true), o2: order('o2', false) };
const placed = [];
const selects = [];
const errors = [];

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  // ---- Guest with a booking
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url());
    const pth = u.pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: false, gameMaxDiscount: 5, christmasOffer: { active: false }, newYearOffer: { active: false } };
    else if (pth === '/public/tables') data = u.searchParams.get('reserved') === '1' ? allTables.filter((t) => isReservedTableNumber(t.tableNumber)) : allTables;
    else if (pth === '/public/select-table') {
      const body = r.request().postDataJSON();
      selects.push(body);
      const t = allTables.find((x) => x.id === body.tableId);
      if (body.reserved && !isReservedTableNumber(t.tableNumber)) return r.fulfill({ status: 400, json: { success: false, error: { message: 'Reserved guests can choose tables 1 to 6 only.' } } });
      data = { token: `tok-table-${t.tableNumber}xx`, reserved: Boolean(body.reserved) };
    } else if (pth.startsWith('/public/tables/')) data = { id: 't03', tableNumber: '03', label: '' };
    else if (pth === '/menu') data = menu;
    else if (pth === '/orders' && r.request().method() === 'POST') {
      const res = v.orders.create.safeParse(r.request().postDataJSON());
      if (!res.success) return r.fulfill({ status: 400, json: { success: false, error: { message: res.error.issues[0].message } } });
      placed.push(res.data);
      return r.fulfill({ status: 201, json: { success: true, data: { order: { ...orders.o1 }, trackingToken: 'tok.o1' } } });
    } else if (pth === '/orders/o1') data = orders.o1;
    return r.fulfill({ json: { success: true, data } });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/reserved`);
  await p.waitForSelector('[data-testid=pick-table]');
  const shown = await p.$$eval('[data-testid=pick-table]', (els) => els.map((e) => e.dataset.tableNumber));
  ok(JSON.stringify(shown) === JSON.stringify(['01', '02', '03', '04', '05', '06']), `reserved QR shows only tables 1-6 (${shown.join(', ')})`);
  ok((await p.textContent('h1')).includes('reserved table'), 'page says "Choose your reserved table"');
  await p.screenshot({ path: path.join(out, 'reserved-1-pick-table.png') });
  await p.evaluate(() => localStorage.setItem('kd_lang', JSON.stringify('hi')));
  await p.reload();
  await p.waitForSelector('[data-testid=pick-table]');
  ok((await p.textContent('h1')).includes('रिज़र्व टेबल'), 'Hindi heading shown');
  await p.screenshot({ path: path.join(out, 'reserved-2-pick-table-hindi.png') });
  await p.evaluate(() => localStorage.setItem('kd_lang', JSON.stringify('en')));
  await p.reload();
  await p.click('[data-testid=pick-table][data-table-number="03"]');
  await p.waitForURL(/\/menu\/tok-table-03/);
  ok(selects.at(-1).reserved === true, 'picking a table tells the server it is a reserved guest');
  await p.waitForSelector('[data-testid=reserved-badge]');
  ok((await p.textContent('[data-testid=table-number]')).includes('03'), 'menu opens for table 03');
  await p.screenshot({ path: path.join(out, 'reserved-3-menu.png') });
  await p.click('button[aria-label="Add Paneer Butter Masala"]');
  await p.click('[data-testid=view-cart]');
  await p.fill('#customerName', 'Sharma ji');
  await p.fill('#customerPhone', '9876543210');
  await p.click('[data-testid=place-order]');
  await p.waitForTimeout(1500);
  ok(placed.length === 1 && placed[0].reserved === true, 'order is sent with reserved: true and passes the server validator');

  // Normal table QR on a fresh tab: not reserved.
  const p2 = await ctx.newPage();
  await p2.goto(`${BASE}/menu/tok-normal-12345`);
  await p2.waitForSelector('[data-testid=table-number]');
  ok(!(await p2.locator('[data-testid=reserved-badge]').count()), 'a normal table QR shows no Reserved badge');
  await p2.click('button[aria-label="Add Paneer Butter Masala"]');
  await p2.click('[data-testid=view-cart]');
  await p2.fill('#customerName', 'Ravi');
  await p2.fill('#customerPhone', '9876543211');
  await p2.click('[data-testid=place-order]');
  await p2.waitForTimeout(1500);
  ok(placed.length === 2 && placed[1].reserved === false, 'normal order goes in with reserved: false');

  // ---- Owner and staff
  const sctx = await b.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2 });
  await sctx.route('**/socket.io/**', (r) => r.abort());
  await sctx.route('**/api/**', async (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (pth === '/tables') data = allTables.map((t) => ({ ...t, seats: 4, isActive: true, status: 'available', openOrders: 0, qrCodeUrl: `${BASE}/menu/x` }));
    else if (pth === '/tables/qr/reserved') {
      const QRCode = require('../server/node_modules/qrcode');
      const url = `${BASE}/reserved`;
      data = { id: 'reserved', tableNumber: 'RESERVED', posterLabel: 'RESERVED TABLES 1 - 6', qrCodeUrl: url, isActive: true, qrDataUrl: await QRCode.toDataURL(url, { width: 720, margin: 2 }) };
    } else if (pth === '/settings') data = {};
    else if (pth === '/payments/gateway') data = { gateway: 'none', configured: false };
    else if (pth === '/orders/o1/bill') data = { restaurant: { name: 'Krishna Hotel and Restaurant' }, order: orders.o1, payments: [], gateway: 'none' };
    else if (pth === '/orders/o1') data = orders.o1;
    else if (pth === '/orders') return r.fulfill({ json: { success: true, data: [orders.o1, orders.o2], meta: { page: 1, limit: 20, total: 2, pages: 1 } } });
    return r.fulfill({ json: { success: true, data } });
  });
  const st = await sctx.newPage();
  st.on('pageerror', (e) => errors.push(e.message));
  await st.goto(`${BASE}/login`);
  await st.fill('#email', 'admin@krishnadine.local'); await st.fill('#password', 'Admin@12345x1');
  await st.click('button[type=submit]');
  await st.waitForURL(/\/admin/);
  await st.goto(`${BASE}/admin/tables`);
  await st.click('[data-testid=reserved-qr]');
  await st.waitForSelector('[data-testid=qr-image]');
  ok((await st.textContent('[data-testid=qr-link]')).includes('/reserved'), 'owner gets one Reserved table QR pointing to /reserved');
  await st.waitForTimeout(400);
  await st.screenshot({ path: path.join(out, 'reserved-4-owner-qr.png') });
  await st.goto(`${BASE}/admin/orders`);
  await st.waitForSelector('[data-testid=reserved-order-badge]');
  ok((await st.locator('[data-testid=reserved-order-badge]').count()) === 1, 'orders list marks only the reserved order');
  await st.screenshot({ path: path.join(out, 'reserved-5-orders-list.png') });
  await st.goto(`${BASE}/admin/orders/o1`);
  await st.waitForTimeout(2500);
  await st.screenshot({ path: path.join(out, 'reserved-7-order-detail.png') });
  ok((await st.textContent('body')).includes('Reserved table'), 'order page shows the Reserved table badge');
  await st.goto(`${BASE}/kitchen`);
  await st.waitForTimeout(1500);
  ok((await st.locator('[data-testid=reserved-order-badge]').count()) === 1, 'kitchen card shows Reserved on the reserved order only');
  await st.screenshot({ path: path.join(out, 'reserved-6-kitchen.png') });
  user.role = 'waiter'; user.isOwner = false;
  await st.goto(`${BASE}/waiter`);
  await st.waitForTimeout(1500);
  await st.screenshot({ path: path.join(out, 'reserved-8-waiter.png') });
  ok((await st.locator('[data-testid=reserved-order-badge]').count()) === 1, 'waiter list shows Reserved on the reserved order only');
  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
