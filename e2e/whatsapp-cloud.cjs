/* Browser check with a mocked API (only Vite :5173 needed): owner sets up the WhatsApp Business Cloud API,
   checks the template, then a bill goes out from the order page without opening WhatsApp.
   The mock uses the real server helpers, with Meta's Graph API faked.
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/whatsapp-cloud.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const wa = require('../server/services/whatsappService');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'owner@krishnadine.local', role: 'admin', isOwner: true };
const restaurant = { name: 'Krishna Hotel and Restaurant', brandName: 'Krishna Dine', address: 'Akbarpur', phone: '+91 98765 00000', invoiceFooter: 'Thank you!' };
const settings = { restaurantName: restaurant.name, brandName: 'Krishna Dine', address: 'Akbarpur', phone: '', serviceChargeEnabled: false, serviceChargeRate: 0, roundTotal: true, invoiceFooter: 'Thank you!', upiId: '', gameEnabled: true, gameMaxDiscount: 5 };
const items = [{ menuItem: 'm1', name: 'Paneer Butter Masala', price: 220, quantity: 2, isVegetarian: true, lineTotal: 440, notes: '' }];
const order = { id: 'o1', orderNumber: 'KD-014', tableId: 't4', tableNumber: '04', customerName: 'Ravi', customerPhone: '9876543210', items, subtotal: 440, serviceCharge: 0, tax: 0, roundOff: 0, totalAmount: 440, orderStatus: 'served', paymentStatus: 'paid', paymentMethod: 'upi', isClosed: false, createdAt: '2026-12-20T13:10:00Z', statusHistory: [], invoiceNumber: 'INV/2026-27/00014', billGeneratedAt: '2026-12-20T13:40:00Z', billSharedAt: null, localDate: '2026-12-20', version: 3 };
const payments = [{ id: 'p1', paymentStatus: 'paid', paymentMethod: 'upi', verification: 'staff', recordedByName: 'Owner' }];

// "Database" for the WhatsApp settings, like Settings.whatsapp on the server.
let db = { mode: 'link', templateName: 'restaurant_bill', templateLang: 'en' };
const view = () => {
  const c = wa.buildConfig(db, {});
  return { mode: c.mode, enabled: c.enabled, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, tokenSet: !!c.token, tokenSource: c.tokenSource, tokenHint: db.tokenHint || '', templateName: c.template, templateLang: c.lang, bodyParams: c.bodyParams, paramNames: c.paramNames, headerParam: c.headerParam, urlButtons: c.urlButtons, autoSend: c.autoSend, envLocked: c.envLocked, valueOptions: wa.VALUE_KEYS.map((k) => ({ value: k, label: wa.VALUE_LABELS[k] })), billLinkBase: 'http://localhost:5173/bill/' };
};
// Fake Meta Graph API: one approved template with 3 numbered variables and a link button.
const graphCalls = [];
const fakeGraph = async (url, opts = {}) => {
  graphCalls.push({ url, opts });
  if (/\/\d+\?fields=/.test(url)) return { ok: true, json: async () => ({ display_phone_number: '+91 90000 11111', verified_name: 'Krishna Hotel', quality_rating: 'GREEN', platform_type: 'CLOUD_API' }) };
  if (url.includes('/message_templates')) return { ok: true, json: async () => ({ data: [{ name: 'kh_bill', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
    { type: 'HEADER', format: 'TEXT', text: 'Your bill' },
    { type: 'BODY', text: 'Namaste {{1}}, thank you for dining with us. Your bill {{2}} is {{3}}. Tap below to view it.' },
    { type: 'BUTTONS', buttons: [
      { type: 'URL', text: 'Book Now', url: 'https://krishnaahotel.in/{{1}}', example: ['https://krishnaahotel.in/'] },
      { type: 'PHONE_NUMBER', text: 'Reserve Table', phone_number: '+919876500000' },
    ] },
  ] }] }) };
  if (url.endsWith('/messages')) return { ok: true, json: async () => ({ messages: [{ id: 'wamid.TEST' }] }) };
  return { ok: false, status: 404, json: async () => ({ error: { message: 'unknown' } }) };
};

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // Hide the floating "order alerts" pill so it does not sit over buttons in the screenshot/clicks.
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.no-print.fixed.right-4{display:none!important}'; document.head.appendChild(st);
  }));
  let popups = 0;
  ctx.on('page', () => { popups += 1; });
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()); const pth = u.pathname.replace(/^\/api/, ''); const m = r.request().method();
    const body = m === 'GET' ? null : r.request().postDataJSON();
    let data = [];
    try {
      if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
      else if (pth === '/settings') data = settings;
      else if (pth === '/payments/gateway') data = { gateway: 'none', configured: false };
      else if (pth === '/settings/whatsapp' && m === 'GET') data = view();
      else if (pth === '/settings/whatsapp' && m === 'PUT') {
        const { accessToken, clearToken, ...rest } = body;
        Object.assign(db, rest, { updatedAt: new Date() });
        if (accessToken) Object.assign(db, { accessToken: wa.encryptSecret(accessToken), tokenHint: accessToken.slice(-4) });
        data = view();
      } else if (pth === '/settings/whatsapp/check') data = await wa.checkSetup(wa.buildConfig(db, {}), fakeGraph);
      else if (pth === '/settings/whatsapp/test') {
        const r2 = await wa.sendViaCloud({ phone91: wa.normalizeIndianMobile(body.phone), restaurant, order: { ...order, customerName: 'Test' }, link: 'l', buttonText: 'test-message-only' }, fakeGraph, wa.buildConfig(db, {}));
        data = { sent: true, messageId: r2.messageId, phone: `+${wa.normalizeIndianMobile(body.phone)}` };
      } else if (pth === '/orders/o1/bill') data = { restaurant, order, payments, gateway: 'none' };
      else if (pth === '/orders/o1/whatsapp') {
        const phone91 = wa.normalizeIndianMobile(body.phone || order.customerPhone);
        await wa.sendViaCloud({ phone91, restaurant, order, link: 'http://localhost:5173/bill/TOKEN123', buttonText: 'TOKEN123' }, fakeGraph, wa.buildConfig(db, {}));
        Object.assign(order, { billSharedAt: new Date().toISOString(), billSharedVia: 'cloud' });
        data = { mode: 'cloud', sent: true, warning: '', phone: `+${phone91}`, waUrl: 'https://wa.me/x', billUrl: 'x', bill: { restaurant, order, payments, gateway: 'none' } };
      }
    } catch (e) {
      return r.fulfill({ status: 400, json: { success: false, error: { message: e.message } } });
    }
    r.fulfill({ json: { success: true, data } });
  });

  await p.goto('http://localhost:5173/login');
  await p.fill('#email', 'owner@krishnadine.local'); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/admin/);
  await p.goto('http://localhost:5173/admin/settings');
  const card = p.locator('[data-testid=whatsapp-settings]');
  await card.waitFor();
  ok((await p.textContent('[data-testid=wa-status]')).includes('Manual'), 'starts in manual link mode');

  await card.getByLabel('Use WhatsApp Business API').click();
  await p.fill('[data-testid=wa-phone-id]', '106540352242922');
  await p.fill('[data-testid=wa-waba-id]', '102290129340398');
  await p.fill('[data-testid=wa-token]', 'EAAGtestTOKENabcd');
  await p.fill('[data-testid=wa-template]', 'kh_bill');
  await p.click('[data-testid=wa-save]');
  await p.waitForSelector('[data-testid=wa-status]:has-text("Automatic sending on")');
  ok(true, 'saving token + number id turns automatic sending on');
  ok(!(await p.content()).includes('EAAGtestTOKENabcd'), 'token is never shown back on the page');
  ok(db.accessToken && !db.accessToken.includes('EAAGtest'), 'token is stored encrypted');

  await p.click('[data-testid=wa-check]');
  await p.waitForSelector('[data-testid=wa-check-result]');
  const res1 = await p.textContent('[data-testid=wa-check-result]');
  ok(res1.includes('Krishna Hotel') && res1.includes('Namaste {{1}}'), 'check shows the business number and template text');
  ok(/3 variable/.test(res1) && /Book Now.*needs a value/.test(res1), 'check spots the 5-vs-3 variable mismatch and the Book Now button');
  ok(res1.includes('Reserve Table') && res1.includes('Call'), 'check lists the static Call button');
  await card.screenshot({ path: path.join(out, 'whatsapp-cloud-1-check.png') });

  await p.click('[data-testid=wa-fill]');
  await p.click('[data-testid=wa-save]');
  await p.waitForTimeout(300);
  ok(JSON.stringify(db.bodyParams) === JSON.stringify(['name', 'bill', 'total']) && JSON.stringify(db.urlButtons) === JSON.stringify([{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }]), 'fill-from-template sets 3 slots and Book Now {{1}} = ?from=whatsapp');
  ok((await p.textContent('[data-testid=wa-buttons]')).includes('Opens: https://krishnaahotel.in/?from=whatsapp'), 'shows where Book Now will open');
  await p.click('[data-testid=wa-check]');
  await p.waitForSelector('[data-testid=wa-check-result]:has-text("Everything matches")');
  ok(true, 'check passes after filling slots');

  await p.fill('[data-testid=wa-test-phone]', '98765 43210');
  await p.click('[data-testid=wa-test]');
  await p.waitForSelector('text=Test bill sent to +919876543210');
  const testMsg = JSON.parse(graphCalls.filter((c) => c.url.endsWith('/messages')).pop().opts.body);
  ok(testMsg.template.name === 'kh_bill' && testMsg.template.components[0].parameters.length === 3, 'test message uses the approved template with 3 variables');
  await p.waitForTimeout(5000);
  await card.screenshot({ path: path.join(out, 'whatsapp-cloud-2-settings.png') });

  await p.goto('http://localhost:5173/admin/orders/o1');
  await p.waitForSelector('[data-testid=whatsapp-bill]');
  await p.waitForTimeout(300);
  const before = popups;
  await p.click('[data-testid=whatsapp-send]');
  await p.waitForSelector('[data-testid=whatsapp-sent]');
  ok(popups === before, 'cloud mode sends without opening a WhatsApp tab');
  const msg = JSON.parse(graphCalls.filter((c) => c.url.endsWith('/messages')).pop().opts.body);
  ok(msg.to === '919876543210', 'sent to the customer number on the order');
  ok(JSON.stringify(msg.template.components[0].parameters.map((x) => x.text)) === JSON.stringify(['Ravi', 'INV/2026-27/00014', '₹440.00']), 'body variables are name, bill number, total');
  const btns = msg.template.components.filter((x) => x.type === 'button');
  ok(btns.length === 1 && btns[0].index === '0' && btns[0].parameters[0].text === '?from=whatsapp', 'only Book Now gets a value; the Call button sends nothing');
  await p.locator('[data-testid=whatsapp-bill]').scrollIntoViewIfNeeded();
  await p.locator('[data-testid=whatsapp-bill]').screenshot({ path: path.join(out, 'whatsapp-cloud-3-order-sent.png') });
  ok(errors.length === 0, `no page errors ${errors.join('; ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
