/* Browser check with a mocked API (only Vite :5173 needed): owner sets the thank-you and sorry templates,
   then sends the right one from the Food ratings page and the order page. Graph API faked; server helpers real.
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/rating-reply.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const wa = require('../server/services/whatsappService');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'owner@krishnadine.local', role: 'admin', isOwner: true };
const restaurant = { name: 'Krishna Hotel and Restaurant', phone: '' };
const settings = { restaurantName: restaurant.name, brandName: 'Krishna Dine', address: 'Akbarpur', phone: '', serviceChargeEnabled: false, serviceChargeRate: 0, roundTotal: true, invoiceFooter: '', upiId: '', gameEnabled: true, gameMaxDiscount: 5 };
let db = { mode: 'cloud', phoneNumberId: '555', wabaId: '777', accessToken: wa.encryptSecret('EAAtok'), tokenHint: 'atok', templateName: 'kh_bill', templateLang: 'en', updatedAt: new Date() };
const view = () => {
  const c = wa.buildConfig(db, {});
  return { mode: c.mode, enabled: c.enabled, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, tokenSet: !!c.token, tokenSource: c.tokenSource, tokenHint: 'atok', templateName: c.template, templateLang: c.lang, bodyParams: c.bodyParams, paramNames: c.paramNames, headerParam: c.headerParam, urlButtons: c.urlButtons, autoSend: c.autoSend, thanks: c.thanks, apology: c.apology, ratingAuto: c.ratingAuto, apologyMax: c.apologyMax, envLocked: [], valueOptions: wa.VALUE_KEYS.map((k) => ({ value: k, label: wa.VALUE_LABELS[k] })), billLinkBase: 'http://localhost:5173/bill/' };
};
const tpls = [
  { name: 'kh_bill', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: '{{1}} {{2}} {{3}} {{4}} {{5}}' }] },
  { name: 'kh_thank_you', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Thank you sir for the lovely rating! We are happy you enjoyed your meal at {{1}}.', example: { body_text: [['Krishna Hotel and Restaurant']] } }] },
  { name: 'kh_sorry', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Dear {{1}}, we are sorry your meal at {{2}} was not up to the mark. You rated us {{3}}.' }] },
];
const sent = [];
const fakeGraph = async (url, opts = {}) => {
  if (/\/555\?fields=/.test(url)) return { ok: true, json: async () => ({ display_phone_number: '+91 90000 11111', verified_name: 'Krishna Hotel', platform_type: 'CLOUD_API' }) };
  if (url.includes('/message_templates')) return { ok: true, json: async () => ({ data: tpls }) };
  sent.push(JSON.parse(opts.body));
  return { ok: true, json: async () => ({ messages: [{ id: 'wamid.' + sent.length }] }) };
};
const now = new Date().toISOString();
const orders = {
  o1: { id: 'o1', orderNumber: 'KD-021', tableNumber: '03', customerName: 'Ravi', customerPhone: '9876543210', items: [{ name: 'Dal Makhani', quantity: 1 }], feedback: { rating: 2, comment: 'Roti was cold', at: now }, feedbackReply: null },
  o2: { id: 'o2', orderNumber: 'KD-022', tableNumber: '05', customerName: 'Sita', customerPhone: '9876543211', items: [{ name: 'Paneer Tikka', quantity: 2 }], feedback: { rating: 5, comment: 'Superb', at: now }, feedbackReply: null },
  o3: { id: 'o3', orderNumber: 'KD-023', tableNumber: '07', customerName: 'Guest', customerPhone: '', items: [{ name: 'Lassi', quantity: 1 }], feedback: { rating: 4, comment: '', at: now }, feedbackReply: null },
};
const fullOrder = (o) => ({ ...o, tableId: 't', items: o.items.map((i) => ({ ...i, menuItem: 'm', price: 200, lineTotal: 200 * i.quantity, isVegetarian: true, notes: '' })), subtotal: 200, totalAmount: 200, serviceCharge: 0, tax: 0, roundOff: 0, orderStatus: 'served', paymentStatus: 'paid', paymentMethod: 'cash', isClosed: false, createdAt: now, statusHistory: [], invoiceNumber: 'INV/1', billGeneratedAt: now, localDate: '2026-12-20', version: 1 });

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 } });
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.no-print.fixed.right-4{display:none!important}'; document.head.appendChild(st);
  }));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()); const pth = u.pathname.replace(/^\/api/, ''); const m = r.request().method();
    const body = m === 'GET' ? null : r.request().postDataJSON();
    let data = [];
    try {
      if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
      else if (pth === '/settings') data = settings;
      else if (pth === '/payments/gateway') data = { gateway: 'none', configured: false };
      else if (pth === '/settings/whatsapp' && m === 'GET') data = view();
      else if (pth === '/settings/whatsapp' && m === 'PUT') { const { accessToken, clearToken, ...rest } = body; Object.assign(db, rest, { updatedAt: new Date() }); data = view(); }
      else if (pth === '/settings/whatsapp/check') data = await wa.checkSetup(wa.buildConfig(db, {}), fakeGraph);
      else if (pth.startsWith('/orders/ratings')) {
        const list = Object.values(orders).map((o) => ({ id: o.id, orderNumber: o.orderNumber, tableNumber: o.tableNumber, customerName: o.customerName, items: o.items.map((i) => `${i.quantity}× ${i.name}`), rating: o.feedback.rating, comment: o.feedback.comment, at: o.feedback.at, hasPhone: !!o.customerPhone, reply: o.feedbackReply }));
        data = { days: 1, count: list.length, average: 3.7, breakdown: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 1 }, ratings: list };
      } else if (/^\/orders\/o\d\/rating-reply$/.test(pth)) {
        const o = orders[pth.split('/')[2]];
        if (o.feedbackReply) return r.fulfill({ status: 409, json: { success: false, error: { message: 'A message was already sent for this order' } } });
        const c = wa.buildConfig(db, {});
        const kind = body.kind || wa.replyKindFor(o.feedback.rating, c);
        await wa.sendRatingReply({ phone91: wa.normalizeIndianMobile(o.customerPhone), restaurant, order: o, kind }, fakeGraph, c);
        o.feedbackReply = { kind, at: new Date().toISOString(), auto: false };
        data = { sent: true, kind, phone: `+91${o.customerPhone}`, feedbackReply: o.feedbackReply };
      } else if (/^\/orders\/o\d\/bill$/.test(pth)) data = { restaurant, order: fullOrder(orders[pth.split('/')[2]]), payments: [], gateway: 'none' };
    } catch (e) {
      return r.fulfill({ status: 400, json: { success: false, error: { message: e.message } } });
    }
    r.fulfill({ json: { success: true, data } });
  });

  await p.goto('http://localhost:5173/login');
  await p.fill('#email', user.email); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/admin/);

  // 0. Not set up yet: the ratings page says why there are no buttons.
  await p.goto('http://localhost:5173/admin/ratings');
  await p.waitForSelector('[data-testid=rating-reply-hint]');
  ok((await p.textContent('[data-testid=rating-reply-hint]')).includes('No thank-you or sorry template saved'), 'ratings page explains why there are no buttons');
  await p.screenshot({ path: path.join(out, 'rating-reply-0-hint.png') });

  // 1. Settings: name both templates, check, fill slots, save.
  await p.goto('http://localhost:5173/admin/settings');
  await p.waitForSelector('[data-testid=wa-rating-replies]');
  await p.fill('[data-testid=wa-thanks-name]', 'kh_thank_you');
  await p.fill('[data-testid=wa-apology-name]', 'kh_sorry');
  await p.click('[data-testid=wa-save]');
  await p.waitForTimeout(300);
  await p.click('[data-testid=wa-check]');
  await p.waitForSelector('[data-testid=wa-check-result]');
  const chk = await p.textContent('[data-testid=wa-check-result]');
  ok(chk.includes('Thank you sir for the lovely rating') && chk.includes('we are sorry'), 'check shows both reply templates');
  ok(/Thank-you template has 1 variable/.test(chk), 'check spots the "sir" thank-you template has only 1 variable');
  await p.click('[data-testid=wa-thanks-fill]');
  ok(/Apology template has 3 variable/.test(chk), 'check spots the sorry template needs 3 variables');
  await p.click('[data-testid=wa-apology-fill]');
  await p.click('[data-testid=wa-save]');
  await p.waitForTimeout(300);
  ok(JSON.stringify(db.apology.bodyParams) === JSON.stringify(['name', 'restaurant', 'rating']), 'sorry slots: name, restaurant, rating');
  ok(JSON.stringify(db.thanks.bodyParams) === JSON.stringify(['restaurant']), '"sir" thank-you slot: restaurant name only');
  await p.click('[data-testid=wa-check]');
  await p.waitForSelector('[data-testid=wa-check-result]:has-text("Everything matches")');
  ok(true, 'check passes for bill, thank-you and sorry templates');
  await p.waitForTimeout(4500);
  await p.locator('[data-testid=wa-rating-replies]').screenshot({ path: path.join(out, 'rating-reply-1-settings.png') });

  // 2. Food ratings page: 2 stars -> sorry suggested; 5 stars -> thank you; no phone -> note.
  await p.goto('http://localhost:5173/admin/ratings');
  await p.waitForSelector('[data-testid=rating-reply]');
  const rows = p.locator('[data-testid=rating-row]');
  ok((await rows.nth(0).locator('[data-testid=rating-reply] button').first().textContent()).includes('sorry'), '2 stars: sorry is the main button');
  ok((await rows.nth(1).locator('[data-testid=rating-reply] button').first().textContent()).includes('thank you'), '5 stars: thank you is the main button');
  ok(await rows.nth(2).locator('[data-testid=rating-reply-nophone]').isVisible(), 'no number: explains no WhatsApp reply');
  await rows.nth(0).locator('[data-testid=rating-reply-apology]').click();
  await rows.nth(0).locator('[data-testid=rating-reply-done]').waitFor();
  ok(sent[0].template.name === 'kh_sorry' && sent[0].to === '919876543210', 'sorry template sent to Ravi');
  ok(JSON.stringify(sent[0].template.components[0].parameters.map((x) => x.text)) === JSON.stringify(['Ravi', 'Krishna Hotel and Restaurant', '2/5']), 'sorry variables filled: name, restaurant, 2/5');
  await rows.nth(1).locator('[data-testid=rating-reply-thanks]').click();
  await rows.nth(1).locator('[data-testid=rating-reply-done]').waitFor();
  ok(sent[1].template.name === 'kh_thank_you' && JSON.stringify(sent[1].template.components[0].parameters.map((x) => x.text)) === JSON.stringify(['Krishna Hotel and Restaurant']), 'thank-you sent to Sita with only the restaurant name');
  await p.waitForTimeout(4500);
  await p.locator('[data-testid=ratings-page-list]').screenshot({ path: path.join(out, 'rating-reply-2-ratings.png') });

  // 3. Order page shows it was sent (and does not offer to send again).
  await p.goto('http://localhost:5173/admin/orders/o1');
  await p.waitForSelector('[data-testid=order-feedback]');
  await p.waitForSelector('[data-testid=rating-reply-done]');
  ok((await p.textContent('[data-testid=rating-reply-done]')).includes('Sorry message sent'), 'order page shows the sorry message was sent');
  ok(await p.locator('[data-testid=rating-reply-apology]').count() === 0, 'no second send button');
  ok(sent.length === 2, 'exactly two messages sent');
  ok(errors.length === 0, `no page errors ${errors.join('; ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
