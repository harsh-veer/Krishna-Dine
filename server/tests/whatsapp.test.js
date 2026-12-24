'use strict';
// Unit tests for the WhatsApp bill helpers (no database needed): node --test tests/whatsapp.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const wa = require('../services/whatsappService');

const restaurant = { name: 'Krishna Hotel and Restaurant', address: 'Akbarpur', invoiceFooter: 'Thank you for dining with us!' };
const order = {
  orderNumber: 'KD-0001', invoiceNumber: 'INV/2026-27/00007', tableNumber: '04', customerName: 'Ravi',
  items: [{ name: 'Paneer Butter Masala', quantity: 2, price: 180, lineTotal: 360 }, { name: 'Butter Naan', quantity: 4, price: 40, lineTotal: 160 }],
  subtotal: 520, serviceCharge: 0, serviceChargeRate: 0, tax: 0, gstRate: 0, roundOff: 0, totalAmount: 520,
  paymentStatus: 'paid', paymentMethod: 'upi', billGeneratedAt: new Date('2026-12-01T13:00:00Z'),
};

test('normalizes Indian mobile numbers and rejects others', () => {
  for (const ok of ['9876543210', '+91 98765 43210', '91-9876543210', '09876543210', '+919876543210']) assert.equal(wa.normalizeIndianMobile(ok), '919876543210', ok);
  for (const bad of ['', '12345', '5876543210', '98765432101', '+1 202 555 0101', 'abc']) assert.equal(wa.normalizeIndianMobile(bad), null, bad);
});

test('share tokens are long, random and URL-safe', () => {
  const a = wa.newShareToken();
  const b = wa.newShareToken();
  assert.match(a, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(a, b);
  assert.equal(wa.isShareToken(a), true);
  assert.equal(wa.isShareToken('../../etc'), false);
  assert.equal(wa.isShareToken({ $ne: 1 }), false);
});

test('bill message lists items and totals, no GST, with the link', () => {
  const m = wa.buildBillMessage({ restaurant, order }, 'https://x.test/bill/abc');
  assert.match(m, /\*Krishna Hotel and Restaurant\*/);
  assert.match(m, /2 x Paneer Butter Masala = ₹360\.00/);
  assert.match(m, /\*Total: ₹520\.00\*/);
  assert.match(m, /Paid by UPI/);
  assert.match(m, /https:\/\/x\.test\/bill\/abc/);
  assert.doesNotMatch(m, /GST/);
  const url = wa.waLink('919876543210', m);
  assert.match(url, /^https:\/\/wa\.me\/919876543210\?text=/);
  assert.equal(decodeURIComponent(url.split('?text=')[1]), m);
});

test('cloud mode stays off until token and number id are set', () => {
  const keep = { ...process.env };
  process.env.WHATSAPP_MODE = 'cloud';
  delete process.env.WHATSAPP_TOKEN;
  assert.equal(wa.cloudConfig().enabled, false);
  process.env.WHATSAPP_TOKEN = 't';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123';
  assert.equal(wa.cloudConfig().enabled, true);
  process.env = keep;
});

test('cloud sender posts an approved-template message to the Graph API', async () => {
  const keep = { ...process.env };
  Object.assign(process.env, { WHATSAPP_MODE: 'cloud', WHATSAPP_TOKEN: 'secret', WHATSAPP_PHONE_NUMBER_ID: '555', WHATSAPP_TEMPLATE: 'krishnaa_bill' });
  let call;
  const fake = async (url, opts) => { call = { url, opts }; return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) }; };
  const r = await wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'https://x.test/bill/abc' }, fake);
  assert.equal(r.messageId, 'wamid.1');
  assert.match(call.url, /graph\.facebook\.com\/v[\d.]+\/555\/messages$/);
  assert.equal(call.opts.headers.Authorization, 'Bearer secret');
  const body = JSON.parse(call.opts.body);
  assert.equal(body.to, '919876543210');
  assert.equal(body.template.name, 'krishnaa_bill');
  assert.deepEqual(body.template.components[0].parameters.map((p) => p.text), ['INV/2026-27/00007', '520.00', 'https://x.test/bill/abc']);

  const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid OAuth access token' } }) });
  await assert.rejects(wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l' }, failing), /Invalid OAuth/);
  process.env = keep;
});

test('config: secrets from env win, template details from saved settings', () => {
  const tok = wa.encryptSecret('EAAG-saved-token');
  assert.notEqual(tok, 'EAAG-saved-token');
  assert.equal(wa.decryptSecret(tok), 'EAAG-saved-token');
  assert.equal(wa.decryptSecret('v1:bad:bad:bad'), '');
  const db = { mode: 'cloud', accessToken: tok, phoneNumberId: '111', templateName: 'kh_bill', templateLang: 'en_US', bodyParams: ['name', 'total'], updatedAt: new Date() };
  let c = wa.buildConfig(db, { WHATSAPP_TEMPLATE: 'krishnaa_bill' });
  assert.equal(c.enabled, true);
  assert.equal(c.token, 'EAAG-saved-token');
  assert.equal(c.tokenSource, 'settings');
  assert.equal(c.template, 'kh_bill');
  assert.equal(c.lang, 'en_US');
  c = wa.buildConfig(db, { WHATSAPP_TOKEN: 'envtok', WHATSAPP_PHONE_NUMBER_ID: '222' });
  assert.equal(c.token, 'envtok');
  assert.equal(c.phoneNumberId, '222');
  assert.deepEqual(c.envLocked, ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']);
  assert.equal(wa.buildConfig({ ...db, mode: 'link' }, {}).enabled, false);
});

test('template payload: named variables, header, link button, cleaned values', () => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '1', templateName: 'kh_bill', templateLang: 'hi', bodyParams: ['name', 'total', 'items'], paramNames: ['customer', 'amount', 'dishes'], headerParam: 'restaurant', buttonParam: 'billToken', buttonIndex: 0, updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  const values = wa.templateValues({ restaurant: { name: 'Krishna' }, order: { ...order, customerName: 'Ravi\n\tKumar' }, link: 'https://x/bill/abc' });
  const p = wa.buildTemplatePayload(c, { phone91: '919876543210', values, buttonText: 'abc' });
  assert.equal(p.template.name, 'kh_bill');
  assert.equal(p.template.language.code, 'hi');
  const [h, b, btn] = p.template.components;
  assert.deepEqual(h, { type: 'header', parameters: [{ type: 'text', text: 'Krishna' }] });
  assert.deepEqual(b.parameters.map((x) => [x.parameter_name, x.text]), [['customer', 'Ravi Kumar'], ['amount', '₹520.00'], ['dishes', '2 x Paneer Butter Masala, 4 x Butter Naan']]);
  assert.deepEqual(btn, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'abc' }] });
  assert.equal(wa.cleanParam(''), '-');
  assert.equal(wa.cleanParam('a     b'), 'a   b');
});

test('Graph errors become plain hints', async () => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '1' }, { WHATSAPP_TOKEN: 't' });
  const fail = (code) => async () => ({ ok: false, status: 400, json: async () => ({ error: { code, message: 'raw' } }) });
  await assert.rejects(wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l' }, fail(132001), c), /no approved template/);
  await assert.rejects(wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l' }, fail(190), c), /access token/);
  await assert.rejects(wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l' }, fail(999), c), /raw/);
});

test('check setup reads the number and the template and spots mismatches', async () => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '555', wabaId: '777', templateName: 'kh_bill', templateLang: 'en', bodyParams: ['name', 'restaurant'], updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  const calls = [];
  const fake = async (url) => {
    calls.push(url);
    if (url.includes('/555?')) return { ok: true, json: async () => ({ display_phone_number: '+91 90000 00000', verified_name: 'Krishna Hotel', quality_rating: 'GREEN', platform_type: 'CLOUD_API' }) };
    return { ok: true, json: async () => ({ data: [{ name: 'kh_bill', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
      { type: 'BODY', text: 'Hi {{1}}, your bill {{2}} of {{3}} from Krishna.' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View bill', url: 'https://krishna-dine.vercel.app/bill/{{1}}' }] },
    ] }] }) };
  };
  const r = await wa.checkSetup(c, fake);
  assert.equal(r.number.name, 'Krishna Hotel');
  assert.equal(r.template.bodyVars.length, 3);
  assert.equal(r.template.urlButtonIndex, 0);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /3 variable/.test(p)));
  assert.ok(r.problems.some((p) => /View bill.*needs a value/.test(p)));
  assert.match(calls[1], /777\/message_templates/);

  const good = wa.buildConfig({ mode: 'cloud', phoneNumberId: '555', wabaId: '777', templateName: 'kh_bill', templateLang: 'en', bodyParams: ['name', 'bill', 'total'], buttonParam: 'billToken', updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  assert.equal((await wa.checkSetup(good, fake)).ok, true);
});

test('Book Now website button gets a fixed {{1}}, Call button sends nothing', async () => {
  const tpl = { name: 'kh_bill', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
    { type: 'BODY', text: 'Namaste {{1}}, bill {{2}} total {{3}}' },
    { type: 'BUTTONS', buttons: [
      { type: 'URL', text: 'Book Now', url: 'https://krishnaahotel.in/{{1}}', example: ['https://krishnaahotel.in/'] },
      { type: 'PHONE_NUMBER', text: 'Reserve Table', phone_number: '+919876500000' },
    ] },
  ] };
  const fake = async (url) => (url.includes('message_templates')
    ? { ok: true, json: async () => ({ data: [tpl] }) }
    : { ok: true, json: async () => ({ verified_name: 'Krishna', display_phone_number: '+91 1', platform_type: 'CLOUD_API' }) });
  const base = { mode: 'cloud', phoneNumberId: '1', wabaId: '2', templateName: 'kh_bill', templateLang: 'en', bodyParams: ['name', 'bill', 'total'], updatedAt: new Date() };
  const t = wa.analyseTemplate(tpl);
  assert.deepEqual(t.buttons.map((b) => [b.index, b.type, b.dynamic]), [[0, 'URL', true], [1, 'PHONE_NUMBER', false]]);
  let r = await wa.checkSetup(wa.buildConfig(base, { WHATSAPP_TOKEN: 't' }), fake);
  assert.ok(r.problems.some((p) => /Book Now.*needs a value/.test(p)));
  r = await wa.checkSetup(wa.buildConfig({ ...base, urlButtons: [{ index: 0, source: 'fixed', fixed: '' }] }, { WHATSAPP_TOKEN: 't' }), fake);
  assert.ok(r.problems.some((p) => /fixed text/.test(p)));
  r = await wa.checkSetup(wa.buildConfig({ ...base, urlButtons: [{ index: 1, source: 'fixed', fixed: 'x' }] }, { WHATSAPP_TOKEN: 't' }), fake);
  assert.ok(r.problems.some((p) => /Button 2 .*no \{\{1\}\}/.test(p)));
  const c = wa.buildConfig({ ...base, urlButtons: [{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }] }, { WHATSAPP_TOKEN: 't' });
  assert.equal((await wa.checkSetup(c, fake)).ok, true);
  const p = wa.buildTemplatePayload(c, { phone91: '919876543210', values: wa.templateValues({ restaurant, order, link: 'l' }), buttonText: 'TOKEN' });
  const btns = p.template.components.filter((x) => x.type === 'button');
  assert.deepEqual(btns, [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '?from=whatsapp' }] }]);
  // bill code in the button instead
  const c2 = wa.buildConfig({ ...base, urlButtons: [{ index: 0, source: 'billToken' }] }, { WHATSAPP_TOKEN: 't' });
  const p2 = wa.buildTemplatePayload(c2, { phone91: '1', values: {}, buttonText: 'TOKEN' });
  assert.equal(p2.template.components.find((x) => x.type === 'button').parameters[0].text, 'TOKEN');
});

test('rating replies: thanks for good stars, apology for low, own template and slots', async () => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '9', apologyMax: 3,
    thanks: { templateName: 'kh_thanks', templateLang: 'en', bodyParams: ['name', 'restaurant'] },
    apology: { templateName: 'kh_sorry', templateLang: 'hi', bodyParams: ['name', 'rating'] } }, { WHATSAPP_TOKEN: 't' });
  assert.equal(wa.replyKindFor(5, c), 'thanks');
  assert.equal(wa.replyKindFor(4, c), 'thanks');
  assert.equal(wa.replyKindFor(3, c), 'apology');
  assert.equal(wa.replyKindFor(1, c), 'apology');
  let call;
  const fake = async (url, opts) => { call = JSON.parse(opts.body); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.r' }] }) }; };
  const rated = { ...order, feedback: { rating: 2, comment: 'cold' } };
  const r = await wa.sendRatingReply({ phone91: '919876543210', restaurant, order: rated, kind: 'apology' }, fake, c);
  assert.equal(r.messageId, 'wamid.r');
  assert.equal(call.template.name, 'kh_sorry');
  assert.equal(call.template.language.code, 'hi');
  assert.deepEqual(call.template.components, [{ type: 'body', parameters: [{ type: 'text', text: 'Ravi' }, { type: 'text', text: '2/5' }] }]);
  await wa.sendRatingReply({ phone91: '919876543210', restaurant, order: rated, kind: 'thanks' }, fake, c);
  assert.deepEqual(call.template.components[0].parameters.map((x) => x.text), ['Ravi', 'Krishna Hotel and Restaurant']);
  const none = wa.buildConfig({ mode: 'cloud', phoneNumberId: '9' }, { WHATSAPP_TOKEN: 't' });
  await assert.rejects(wa.sendRatingReply({ phone91: '1', restaurant, order: rated, kind: 'thanks' }, fake, none), /No thank-you template/);
});

test('check setup also checks the thank-you and apology templates', async () => {
  const tpls = [
    { name: 'kh_bill', language: 'en', status: 'APPROVED', components: [{ type: 'BODY', text: '{{1}} {{2}} {{3}} {{4}} {{5}}' }] },
    { name: 'kh_thanks', language: 'en', status: 'APPROVED', components: [{ type: 'BODY', text: 'Thanks {{1}} from {{2}}' }] },
    { name: 'kh_sorry', language: 'en', status: 'PENDING', components: [{ type: 'BODY', text: 'Sorry {{1}}' }] },
  ];
  const fake = async (url) => (url.includes('message_templates') ? { ok: true, json: async () => ({ data: tpls }) } : { ok: true, json: async () => ({ verified_name: 'K', platform_type: 'CLOUD_API' }) });
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '1', wabaId: '2', templateName: 'kh_bill', templateLang: 'en', updatedAt: new Date(),
    thanks: { templateName: 'kh_thanks', templateLang: 'en', bodyParams: ['name', 'restaurant'] },
    apology: { templateName: 'kh_sorry', templateLang: 'en', bodyParams: ['name', 'restaurant'] } }, { WHATSAPP_TOKEN: 't' });
  const r = await wa.checkSetup(c, fake);
  assert.equal(r.thanksTemplate.name, 'kh_thanks');
  assert.ok(r.problems.some((p) => /Apology template "kh_sorry" is PENDING/.test(p)));
  assert.ok(r.problems.some((p) => /Apology template has 1 variable/.test(p)));
  assert.ok(!r.problems.some((p) => /Thank-you/.test(p)));
});

test('bill send: Call button never gets a parameter, website {{1}} button gets one at its real index', async () => {
  wa.clearTemplateCache();
  const tpl = { name: 'krishnaa_bill', language: 'en', status: 'APPROVED', components: [
    { type: 'BODY', text: 'Bill {{1}}' },
    { type: 'BUTTONS', buttons: [
      { type: 'PHONE_NUMBER', text: 'Reserve Table', phone_number: '+919876500000' },
      { type: 'URL', text: 'Book Now', url: 'https://krishnaahotel.in/{{1}}' },
    ] },
  ] };
  const posts = [];
  const fake = async (url, opts = {}) => {
    if (url.includes('message_templates')) return { ok: true, json: async () => ({ data: [tpl] }) };
    posts.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.b' }] }) };
  };
  // Saved settings wrongly point at index 1 (the Call button) like the owner's error.
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '1', wabaId: '2', templateName: 'krishnaa_bill', templateLang: 'en', bodyParams: ['bill'], urlButtons: [{ index: 1, source: 'fixed', fixed: '?x=1' }, { index: 0, source: 'billToken' }], updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  await wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l', buttonText: 'TOK' }, fake, c);
  const btns = posts[0].template.components.filter((x) => x.type === 'button');
  assert.deepEqual(btns, [{ type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: '?x=1' }] }], 'only the Book Now button (index 1 here), never the Call button');

  // Without the WABA ID (template unknown) and a bad saved index: Meta refuses, we drop that button and retry once.
  wa.clearTemplateCache();
  const sent = [];
  const meta = async (url, opts) => {
    const b = JSON.parse(opts.body);
    sent.push(b);
    const bad = (b.template.components || []).find((x) => x.type === 'button' && x.index === '1');
    if (bad) return { ok: false, status: 400, json: async () => ({ error: { code: 132018, message: "(#132018) There's an issue with the parameters in your template", error_data: { details: 'buttons: Button at index 1 is of type Call and does not support parameters' } } }) };
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.ok' }] }) };
  };
  const c2 = wa.buildConfig({ mode: 'cloud', phoneNumberId: '1', templateName: 'krishnaa_bill', templateLang: 'en', bodyParams: ['bill'], urlButtons: [{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }, { index: 1, source: 'billToken' }], updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  const r = await wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l', buttonText: 'TOK' }, meta, c2);
  assert.equal(r.messageId, 'wamid.ok');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].template.components.filter((x) => x.type === 'button').map((x) => x.index), ['0']);
});

test('owner alert: config defaults, plain text and template payloads', async () => {
  const off = wa.buildConfig({}, {}).ownerAlert;
  assert.equal(off.enabled, false);
  assert.equal(off.failures, true);
  assert.deepEqual(off.bodyParams, wa.DEFAULT_OWNER_ALERT_PARAMS);

  const db = { mode: 'cloud', phoneNumberId: '123', ownerAlert: { enabled: true, phone: '98765 00000', templateName: '', templateLang: 'en' } };
  const c = { ...wa.buildConfig(db, { WHATSAPP_TOKEN: 'tok' }) };
  assert.equal(c.ownerAlert.phone91, '919876500000');
  const values = wa.templateValues({ restaurant, order: { ...order, customerPhone: '9123456789' }, link: '', extra: { event: 'Bill sent to customer on WhatsApp', sentAt: '21 Dec 2026, 7:30 pm' } });
  assert.equal(values.customerPhone, '+91 9123456789');

  const calls = [];
  const fake = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) }; };
  const r1 = await wa.sendOwnerAlert({ values }, fake, c);
  assert.equal(r1.via, 'text');
  assert.equal(calls[0].body.to, '919876500000');
  assert.equal(calls[0].body.type, 'text');
  assert.match(calls[0].body.text.body, /\*Bill sent to customer on WhatsApp\*/);
  assert.match(calls[0].body.text.body, /Customer: \+91 9123456789 \(Ravi\)/);
  assert.match(calls[0].body.text.body, /₹520\.00/);

  const c2 = wa.buildConfig({ ...db, ownerAlert: { ...db.ownerAlert, templateName: 'kh_owner_alert' } }, { WHATSAPP_TOKEN: 'tok' });
  const r2 = await wa.sendOwnerAlert({ values }, fake, c2);
  assert.equal(r2.via, 'template');
  const t = calls[1].body.template;
  assert.equal(t.name, 'kh_owner_alert');
  assert.deepEqual(t.components, [{ type: 'body', parameters: ['Bill sent to customer on WhatsApp', '+91 9123456789', 'INV/2026-27/00007', '₹520.00', '21 Dec 2026, 7:30 pm'].map((text) => ({ type: 'text', text })) }]);
});

test('owner alert: check setup warns when the alert number is the business number', async () => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '123', ownerAlert: { enabled: true, phone: '9876500000' } }, { WHATSAPP_TOKEN: 'tok' });
  const fake = async () => ({ ok: true, json: async () => ({ display_phone_number: '+91 98765 00000', verified_name: 'KH', platform_type: 'CLOUD_API' }) });
  const r = await wa.checkSetup(c, fake);
  assert.ok(r.problems.some((p) => /business number itself/.test(p)), r.problems.join(' | '));
  assert.match(r.ownerAlertNote, /24 hours/);
});

test('bill send without the template: fixes both Meta button errors (#132018 Call, #131008 Url needs value)', async () => {
  wa.clearTemplateCache();
  // Real layout: index 0 = website https://krishnaahotel.in/{{1}}, index 1 = Call.
  const meta = (sent) => async (url, opts) => {
    const b = JSON.parse(opts.body);
    sent.push(b);
    const btns = (b.template.components || []).filter((x) => x.type === 'button');
    if (btns.some((x) => x.index === '1')) return { ok: false, status: 400, json: async () => ({ error: { code: 132018, message: "(#132018) There's an issue with the parameters in your template", error_data: { details: 'buttons: Button at index 1 is of type Call and does not support parameters' } } }) };
    if (!btns.some((x) => x.index === '0')) return { ok: false, status: 400, json: async () => ({ error: { code: 131008, message: '(#131008) Required parameter is missing', error_data: { details: 'buttons: Button at index 0 of type Url requires a parameter' } } }) };
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.ok' }] }) };
  };
  const base = { mode: 'cloud', phoneNumberId: '1', templateName: 'krishnaa_bill', templateLang: 'en', bodyParams: ['bill'], updatedAt: new Date() };
  const send = (cfg, sent) => wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l', buttonText: 'TOK' }, meta(sent), wa.buildConfig(cfg, { WHATSAPP_TOKEN: 't' }));

  // Saved value on the wrong button (index 1): it is moved to the website button.
  let sent = [];
  assert.equal((await send({ ...base, urlButtons: [{ index: 1, source: 'fixed', fixed: '?from=whatsapp' }] }, sent)).messageId, 'wamid.ok');
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2].template.components.filter((x) => x.type === 'button'), [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '?from=whatsapp' }] }]);

  // Nothing saved for buttons: the website button gets the safe default.
  sent = [];
  assert.equal((await send(base, sent)).messageId, 'wamid.ok');
  assert.equal(sent.length, 2);
  assert.equal(sent[1].template.components.find((x) => x.type === 'button').parameters[0].text, '?from=whatsapp');

  // Saved with an empty fixed text: still sends a value first time.
  sent = [];
  await send({ ...base, urlButtons: [{ index: 0, source: 'fixed', fixed: '' }] }, sent);
  assert.equal(sent.length, 1);

  // Right setting: one call, Call button untouched.
  sent = [];
  await send({ ...base, urlButtons: [{ index: 0, source: 'fixed', fixed: '?from=whatsapp' }] }, sent);
  assert.equal(sent.length, 1);
});

test('krishnaa_bill is the default: bill no., Rs. amount (number only), link; old restaurant_bill env ignored', async (t) => {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '9' }, { WHATSAPP_TOKEN: 't', WHATSAPP_TEMPLATE: 'restaurant_bill' });
  assert.equal(c.template, 'krishnaa_bill');
  assert.equal(c.lang, 'en');
  assert.deepEqual(c.bodyParams, ['bill', 'amount', 'link']);
  const v = wa.templateValues({ restaurant, order, link: 'https://x.test/bill/abc' });
  assert.equal(v.amount, '520.00');
  assert.equal(v.total, '₹520.00');
  // Live send reads the template: website button {{1}} gets ?from=whatsapp, Call button nothing.
  wa.clearTemplateCache();
  const tpl = { name: 'krishnaa_bill', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
    { type: 'BODY', text: 'Hello sir, thank you for dining at *Krishna Hotel & Restaurant*. 🙏\nYour bill no. {{1}} is Rs. {{2}}.\nView or download your bill here: {{3}}\nWe hope to see you again', example: { body_text: [['Bill  No', 'Bill Total', 'Bill Link']] } },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Rooms & Events', url: 'https://krishnaahotel.in/{{1}}', example: ['https://krishnaahotel.in/'] }, { type: 'PHONE_NUMBER', text: 'Call Now', phone_number: '+919999999999' }] },
  ] };
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    if (!o || o.method !== 'POST') return { ok: true, json: async () => ({ data: [tpl] }) };
    sent.push(JSON.parse(o.body));
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.N' }] }) };
  });
  // Even if "Bill total (₹)" was picked for {{2}}, the customer must not see "Rs. ₹520.00".
  const cfg = wa.buildConfig({ mode: 'cloud', phoneNumberId: '9', wabaId: '8', templateName: 'krishnaa_bill', templateLang: 'en', bodyParams: ['bill', 'total', 'link'], updatedAt: new Date() }, { WHATSAPP_TOKEN: 't' });
  await wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'https://x.test/bill/abc', buttonText: 'abc' }, globalThis.fetch, cfg);
  const body = sent[0];
  assert.equal(body.template.name, 'krishnaa_bill');
  assert.deepEqual(body.template.components[0].parameters.map((p) => p.text), ['INV/2026-27/00007', '520.00', 'https://x.test/bill/abc']);
  assert.deepEqual(body.template.components.slice(1), [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '?from=whatsapp' }] }]);
});
