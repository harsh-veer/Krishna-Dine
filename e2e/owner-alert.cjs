/* Browser check with a mocked API (only Vite :5173 needed): the owner turns on "Alert me when a
   message goes to a customer", saves their own number and template, sends a test alert and sees
   the recent alerts list. Meta's Graph API is faked; the real server helpers build the messages.
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/owner-alert.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const wa = require('../server/services/whatsappService');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'owner@krishnadine.local', role: 'admin', isOwner: true };
const settings = { restaurantName: 'Krishna Hotel and Restaurant', brandName: 'Krishna Dine', address: 'Akbarpur', phone: '', serviceChargeEnabled: false, serviceChargeRate: 0, roundTotal: true, invoiceFooter: 'Thank you!', upiId: '', gameEnabled: true, gameMaxDiscount: 5 };

let db = { mode: 'cloud', phoneNumberId: '1234567890', wabaId: '99887766', accessToken: wa.encryptSecret('EAAGtesttoken1234'), tokenHint: '1234', templateName: 'restaurant_bill', templateLang: 'en', updatedAt: new Date() };
const log = [{ at: new Date(Date.now() - 600000), event: 'Bill sent to customer on WhatsApp', kind: 'bill', ok: true, orderNumber: 'INV/2026-27/00041', customer: '+91 9123456789', whatsapp: 'sent', push: 'sent to 1 device', error: '' }];
const view = () => {
  const c = wa.buildConfig(db, {});
  const { phone91, ...ownerAlert } = c.ownerAlert;
  return { mode: c.mode, enabled: c.enabled, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, tokenSet: !!c.token, tokenSource: c.tokenSource, tokenHint: db.tokenHint, templateName: c.template, templateLang: c.lang, bodyParams: c.bodyParams, paramNames: c.paramNames, headerParam: c.headerParam, urlButtons: c.urlButtons, autoSend: c.autoSend, thanks: c.thanks, apology: c.apology, ratingAuto: c.ratingAuto, apologyMax: c.apologyMax, ownerAlert, ownerAlertLog: log, envLocked: [], valueOptions: wa.VALUE_KEYS.map((k) => ({ value: k, label: wa.VALUE_LABELS[k] })), billLinkBase: 'http://localhost:5173/bill/' };
};
const sent = [];
const fakeGraph = async (url, opts = {}) => {
  if (url.endsWith('/messages')) { sent.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.OWNER' }] }) }; }
  if (/\/\d+\?fields=/.test(url)) return { ok: true, json: async () => ({ display_phone_number: '+91 90000 11111', verified_name: 'Krishna Hotel', quality_rating: 'GREEN', platform_type: 'CLOUD_API' }) };
  if (url.includes('/message_templates')) return { ok: true, json: async () => ({ data: [{ name: 'kh_owner_alert', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
    { type: 'BODY', text: 'Krishna Dine update: {{1}}. Customer {{2}}, bill {{3}}, amount {{4}}, at {{5}}. No reply needed.' },
  ] }] }) };
  return { ok: false, status: 404, json: async () => ({ error: { message: 'unknown' } }) };
};

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.no-print.fixed.right-4{display:none!important}'; document.head.appendChild(st);
  }));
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
        if (rest.ownerAlert && rest.ownerAlert.phone) rest.ownerAlert.phone = wa.normalizeIndianMobile(rest.ownerAlert.phone).slice(2);
        Object.assign(db, rest, { updatedAt: new Date() });
        data = view();
      } else if (pth === '/settings/whatsapp/check') data = await wa.checkSetup(wa.buildConfig(db, {}), fakeGraph);
      else if (pth === '/settings/whatsapp/owner-alert-test') {
        const c = wa.buildConfig(db, {});
        const values = wa.templateValues({ restaurant: { name: 'Krishna Hotel' }, order: { invoiceNumber: 'TEST-001', customerPhone: '9876543210', totalAmount: 450, items: [] }, extra: { event: 'Test alert sent to customer on WhatsApp', sentAt: wa.istDateTime(new Date()) } });
        const r2 = await wa.sendOwnerAlert({ values }, fakeGraph, c);
        log.unshift({ at: new Date(), event: values.event, ok: true, orderNumber: 'TEST-001', customer: values.customerPhone, whatsapp: 'sent', push: 'sent to 1 device' });
        data = { event: values.event, whatsapp: 'sent', via: r2.via, push: 'sent to 1 device', error: '' };
      } else if (pth.startsWith('/settings')) data = {};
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
  const box = p.getByTestId('wa-owner-alert');
  await box.waitFor();
  await box.getByLabel('Owner alerts').click();
  await p.getByTestId('wa-owner-phone').fill('98390 12345');
  await p.getByTestId('wa-owner-template').fill('kh_owner_alert');
  await p.getByTestId('wa-save').click();
  await p.waitForTimeout(500);
  ok(db.ownerAlert && db.ownerAlert.enabled && db.ownerAlert.phone === '9839012345', 'owner alert number saved');
  await p.getByTestId('wa-check').click();
  await p.getByTestId('wa-check-ownerAlertTemplate').waitFor();
  ok(true, 'check setup shows the owner alert template');
  await p.getByTestId('wa-owner-test').click();
  await p.getByTestId('wa-owner-test-result').waitFor();
  const msg = sent[sent.length - 1];
  ok(msg.to === '919839012345' && msg.template.name === 'kh_owner_alert', 'test alert goes to the owner number with the template');
  ok(msg.template.components[0].parameters.length === 5, 'five template variables filled');
  await box.scrollIntoViewIfNeeded();
  await p.waitForTimeout(4500); // let the toasts go
  await box.screenshot({ path: path.join(out, 'owner-alert-settings.png') });
  ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
