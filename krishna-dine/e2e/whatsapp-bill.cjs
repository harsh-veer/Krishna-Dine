/* Browser check with a mocked API (only Vite :5173 needed): owner sends a bill on WhatsApp, customer opens the private bill link.
   Usage: node e2e/whatsapp-bill.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const wa = require('../server/services/whatsappService');
const out = process.argv[2] || require('os').tmpdir();
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'admin@krishnadine.local', role: 'admin', isOwner: true };
const restaurant = { name: 'Krishna Hotel and Restaurant', brandName: 'Krishna Dine', address: 'Akbarpur, Ambedkar Nagar, Uttar Pradesh', phone: '+91 98765 00000', invoiceFooter: 'Thank you for dining with us!' };
const items = [
  { menuItem: 'm1', name: 'Paneer Butter Masala', price: 220, quantity: 2, isVegetarian: true, lineTotal: 440, notes: '' },
  { menuItem: 'm2', name: 'Butter Naan', price: 45, quantity: 4, isVegetarian: true, lineTotal: 180, notes: '' },
  { menuItem: 'm3', name: 'Sweet Lassi', price: 80, quantity: 2, isVegetarian: true, lineTotal: 160, notes: 'less sugar' },
];
const order = { id: 'o1', orderNumber: 'KD-20261201-014', tableId: 't4', tableNumber: '04', customerName: 'Ravi', customerPhone: '', items, specialInstructions: '', subtotal: 780, serviceChargeRate: 0, serviceCharge: 0, gstRate: 0, cgst: 0, sgst: 0, tax: 0, roundOff: 0, totalAmount: 780, orderStatus: 'served', paymentStatus: 'paid', paymentMethod: 'upi', isClosed: false, createdAt: '2026-12-01T13:10:00Z', updatedAt: '2026-12-01T13:40:00Z', statusHistory: [{ status: 'pending', at: '2026-12-01T13:10:00Z', byName: '' }], invoiceNumber: 'INV/2026-27/00014', billGeneratedAt: '2026-12-01T13:40:00Z', paidAt: '2026-12-01T13:41:00Z', billSharedAt: null, localDate: '2026-12-01', feedback: null, version: 3 };
const payments = [{ id: 'p1', paymentStatus: 'paid', paymentMethod: 'upi', verification: 'staff', recordedByName: 'Owner', confirmedAt: '2026-12-01T13:41:00Z' }];
const TOKEN = 'Qm9vX2xpbmtfdGVzdF8xMjM0';
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  let sentBody = null;
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()); const pth = u.pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (pth === '/orders/o1/bill') data = { restaurant, order, payments, gateway: 'none' };
    else if (pth === '/orders/o1/whatsapp') {
      sentBody = r.request().postDataJSON();
      const phone91 = wa.normalizeIndianMobile(sentBody.phone || order.customerPhone);
      if (!phone91) return r.fulfill({ status: 400, json: { success: false, error: { message: 'Enter a valid 10-digit Indian mobile number' } } });
      const link = `http://localhost:5173/bill/${TOKEN}`;
      const message = wa.buildBillMessage({ restaurant, order }, link);
      Object.assign(order, { customerPhone: phone91.slice(2), billSharedAt: new Date().toISOString(), billSharedVia: 'link' });
      data = { mode: 'link', sent: false, warning: '', phone: `+${phone91}`, waUrl: wa.waLink(phone91, message), billUrl: link, message, bill: { restaurant, order, payments, gateway: 'none' } };
    } else if (pth === `/public/bills/${TOKEN}`) {
      const { id, tableId, customerPhone, statusHistory, ...pub } = order;
      data = { restaurant, bill: pub };
    } else if (pth.startsWith('/public/bills/')) return r.fulfill({ status: 404, json: { success: false, error: { message: 'Bill not found' } } });
    r.fulfill({ json: { success: true, data } });
  });
  // Don't actually hit wa.me: capture the popup navigation instead.
  await ctx.route('https://wa.me/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>WhatsApp</h1>' }));

  await p.goto('http://localhost:5173/login');
  await p.fill('#email', 'admin@krishnadine.local'); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/admin/);
  await p.goto('http://localhost:5173/admin/orders/o1');
  await p.waitForSelector('[data-testid=whatsapp-bill]');
  await p.locator('[data-testid=whatsapp-bill]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(out, 'whatsapp-1-order.png') });

  await p.fill('[data-testid=whatsapp-phone]', '12345');
  await p.click('[data-testid=whatsapp-send]');
  ok(await p.locator('[data-testid=whatsapp-error]').isVisible(), 'invalid number is rejected before calling the API');
  ok(sentBody === null, 'no API call for an invalid number');

  await p.fill('[data-testid=whatsapp-phone]', '98765 43210');
  const [popup] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=whatsapp-send]')]);
  await popup.waitForURL(/wa\.me/);
  const url = new URL(popup.url());
  ok(url.pathname === '/919876543210', 'opens WhatsApp chat with +91 number');
  const text = url.searchParams.get('text');
  ok(/Total: ₹780\.00/.test(text) && /Paneer Butter Masala/.test(text) && !/GST/.test(text), 'message has items and total, no GST');
  ok(text.includes(`/bill/${TOKEN}`), 'message includes the private bill link');
  await popup.close();
  await p.waitForSelector('[data-testid=whatsapp-result]');
  ok(await p.locator('[data-testid=whatsapp-open]').getAttribute('href') === url.href, 'fallback "Open WhatsApp again" link present');
  await p.screenshot({ path: path.join(out, 'whatsapp-2-sent.png') });

  const m = await ctx.newPage();
  await m.setViewportSize({ width: 390, height: 844 });
  await m.goto(`http://localhost:5173/bill/${TOKEN}`);
  await m.waitForSelector('[data-testid=public-bill]');
  ok((await m.textContent('[data-testid=public-bill-total]')).includes('780'), 'customer bill page shows the total');
  ok(!(await m.textContent('body')).includes('43210'), 'customer bill page does not show the phone number');
  await m.screenshot({ path: path.join(out, 'whatsapp-3-customer-bill.png'), fullPage: true });
  await m.goto('http://localhost:5173/bill/not-a-real-token-xxxxxxxxx');
  await m.waitForSelector('text=This bill link is not valid');
  ok(true, 'wrong link shows "not valid"');

  ok(errors.length === 0, 'no page errors ' + errors.join('; '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
