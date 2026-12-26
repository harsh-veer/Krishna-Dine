'use strict';
// Offer (marketing) template sending, no database: node --test tests/offers.unit.test.js
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const wa = require('../services/whatsappService');

const restaurant = { name: 'Krishna Hotel and Restaurant', phone: '9876500000' };
const merry = {
  name: 'krishna_merry', language: 'en', status: 'APPROVED', category: 'MARKETING', parameter_format: 'POSITIONAL',
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Merry Christmas!!!' },
    { type: 'BODY', text: 'Hello Sir ! Merry Christmas from Krishna Hotel & Restaurant, Akbarpur!' },
    { type: 'FOOTER', text: 'Reply STOP to opt out' },
    { type: 'BUTTONS', buttons: [
      { type: 'URL', text: 'View Menu', url: 'https://krishna-dine.vercel.app/view-menu{{1}}', example: ['https://krishna-dine.vercel.app/view-menu'] },
      { type: 'PHONE_NUMBER', text: 'Call Now', phone_number: '+919876500000' },
    ] },
  ],
};
const config = (marketing = {}) => wa.buildConfig({ mode: 'link', phoneNumberId: '555', wabaId: '777', accessToken: wa.encryptSecret('tok'), marketing }, {});

function fakeGraph(templates, onSend = () => ({ messages: [{ id: 'wamid.m1' }] })) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/message_templates')) return { ok: true, json: async () => ({ data: templates }) };
    const r = onSend(JSON.parse(opts.body), calls.length);
    return r.error ? { ok: false, status: 400, json: async () => r } : { ok: true, json: async () => r };
  };
  f.calls = calls;
  return f;
}

beforeEach(() => wa.clearTemplateCache());

test('the button value fits the button URL', () => {
  assert.equal(wa.marketingButtonValue('https://krishna-dine.vercel.app/view-menu{{1}}'), '?from=whatsapp');
  assert.equal(wa.marketingButtonValue('https://krishna-dine.vercel.app/{{1}}'), 'view-menu?from=whatsapp');
  assert.equal(wa.marketingButtonValue('https://krishna-dine.vercel.app/view-menu/{{1}}'), '?from=whatsapp');
  assert.equal(wa.marketingButtonValue('https://x.in/p?a=1{{1}}'), '&from=whatsapp');
  assert.equal(wa.marketingButtonValue('https://x.in/{{1}}', 'offers'), 'offers');
});

test('marketing settings default to krishna_merry in English with no variables', () => {
  const c = config();
  assert.deepEqual(c.marketing, { templateName: 'krishna_merry', templateLang: 'en', bodyParams: [], paramNames: [], headerParam: 'none', buttonValue: '' });
});

test('krishna_merry goes out with only the View Menu button value, nothing for Call Now', async () => {
  const f = fakeGraph([merry]);
  const r = await wa.sendMarketing({ phone91: '919876543210', name: 'Ravi', restaurant }, f, config());
  assert.equal(r.messageId, 'wamid.m1');
  const sent = f.calls.find((x) => x.url.endsWith('/555/messages')).body;
  assert.equal(sent.to, '919876543210');
  assert.equal(sent.template.name, 'krishna_merry');
  assert.equal(sent.template.language.code, 'en');
  assert.deepEqual(sent.template.components, [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '?from=whatsapp' }] }]);
});

test('without the WABA ID, Meta\'s answer fixes the button layout', async () => {
  const c = wa.buildConfig({ phoneNumberId: '555', accessToken: wa.encryptSecret('tok') }, {});
  const f = fakeGraph([], (body) => {
    const btn = (body.template.components || []).find((x) => x.type === 'button');
    if (btn && btn.index === '0') return { messages: [{ id: 'ok' }] };
    return { error: { code: 131008, message: 'Button at index 0 of type Url requires a parameter' } };
  });
  const r = await wa.sendMarketing({ phone91: '919876543210', restaurant }, f, c);
  assert.equal(r.messageId, 'ok');
});

test('a template with a name variable gets the customer name', async () => {
  const withName = { ...merry, name: 'kh_offer', components: [{ type: 'BODY', text: 'Hello {{1}}, see {{2}}' }] };
  const f = fakeGraph([withName]);
  await wa.sendMarketing({ phone91: '919876543210', name: 'Ravi', restaurant }, f, config({ templateName: 'kh_offer', templateLang: 'en', bodyParams: ['name', 'menuLink'] }));
  const sent = f.calls.find((x) => x.url.endsWith('/messages')).body;
  assert.equal(sent.template.components[0].parameters[0].text, 'Ravi');
  assert.match(sent.template.components[0].parameters[1].text, /\/view-menu$/);
});

test('check shows the final button link and flags a Call button without a number', async () => {
  const noPhone = JSON.parse(JSON.stringify(merry));
  noPhone.components[3].buttons[1].phone_number = '';
  const ok = await wa.checkMarketing(config(), fakeGraph([merry]));
  assert.equal(ok.ok, true, ok.problems.join('; '));
  assert.deepEqual(ok.buttonUrls, [{ text: 'View Menu', url: 'https://krishna-dine.vercel.app/view-menu?from=whatsapp', value: '?from=whatsapp' }]);
  const bad = await wa.checkMarketing(config(), fakeGraph([noPhone]));
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(' '), /Call Now/);
  const pending = await wa.checkMarketing(config(), fakeGraph([{ ...merry, status: 'PENDING' }]));
  assert.match(pending.problems.join(' '), /PENDING/);
});

test('a wrong Business Account ID is found from the token and the check says which to save', async () => {
  const c = wa.buildConfig({ phoneNumberId: '555', wabaId: '555', accessToken: wa.encryptSecret('tok') }, {});
  const f = async (url) => {
    if (url.includes('/debug_token')) return { ok: true, json: async () => ({ data: { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['888'] }] } }) };
    if (url.includes('/555/message_templates')) return { ok: false, status: 400, json: async () => ({ error: { code: 100, error_subcode: 33, message: 'Unsupported get request. Object with ID 555 does not exist' } }) };
    if (url.includes('/888/message_templates')) return { ok: true, json: async () => ({ data: [merry] }) };
    return { ok: true, json: async () => ({}) };
  };
  const r = await wa.checkMarketing(c, f);
  assert.equal(r.ok, true, r.problems.join('; '));
  assert.equal(r.wabaId, '888');
  assert.match(r.note, /888/);
});

test('when nothing works the reason names the Business Account ID and keeps Meta\'s words', async () => {
  const c = wa.buildConfig({ phoneNumberId: '555', wabaId: '555', accessToken: wa.encryptSecret('tok') }, {});
  const f = async (url) => (url.includes('/debug_token')
    ? { ok: true, json: async () => ({ data: {} }) }
    : { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'Unsupported get request.' } }) });
  const r = await wa.checkMarketing(c, f);
  assert.equal(r.unchecked, true);
  assert.equal(r.problems.length, 0, 'not reading the template is a warning, not a blocker');
  assert.match(r.warning, /same as the Phone number ID/);
  assert.match(r.warning, /Unsupported get request/);
  assert.match(r.hint, /still send/);
});

test('templates are read with no filters when Meta says "Invalid parameter" to the filtered read', async () => {
  const seen = [];
  const f = async (url) => {
    seen.push(url);
    if (url.includes('/debug_token')) return { ok: true, json: async () => ({ data: {} }) };
    if (/message_templates\?/.test(url)) return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'Invalid parameter' } }) };
    return { ok: true, json: async () => ({ data: [merry, { ...merry, name: 'other' }] }) };
  };
  const r = await wa.checkMarketing(config(), f);
  assert.equal(r.ok, true, r.problems.join('; ') + (r.warning || ''));
  assert.ok(seen.some((u) => u.endsWith('/777/message_templates')));
});

test('sending works when the template cannot be read, and asks Meta for it only once per 10 minutes', async () => {
  let reads = 0;
  const sent = [];
  const f = async (url, opts) => {
    if (url.includes('message_templates') || url.includes('debug_token')) { reads += 1; return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'Invalid parameter' } }) }; }
    sent.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ messages: [{ id: 'w' }] }) };
  };
  const c = config();
  await wa.sendMarketing({ phone91: '919876543210', restaurant }, f, c);
  const after1 = reads;
  await wa.sendMarketing({ phone91: '919876543211', restaurant }, f, c);
  assert.equal(reads, after1, 'second send does not read again');
  assert.deepEqual(sent[0].template.components, [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '?from=whatsapp' }] }]);
});

test('if Meta refuses the parameter_format field, templates are read without it', async () => {
  const f = async (url) => (url.includes('parameter_format')
    ? { ok: false, status: 400, json: async () => ({ error: { code: 100, message: '(#100) Tried accessing nonexisting field (parameter_format)' } }) }
    : { ok: true, json: async () => ({ data: [merry] }) });
  const r = await wa.checkMarketing(config(), f);
  assert.equal(r.ok, true, r.problems.join('; '));
});

test('a full link typed in the button box is not added to the button link', async () => {
  assert.equal(wa.marketingButtonValue('https://krishna-dine.vercel.app/view-menu{{1}}', 'https://krishna-dine.vercel.app/view-menu'), '?from=whatsapp');
  assert.equal(wa.marketingButtonValue('https://krishna-dine.vercel.app/{{1}}', 'https://krishna-dine.vercel.app/view-menu'), 'view-menu');
  const r = await wa.checkMarketing(config({ templateName: 'krishna_merry', templateLang: 'en', buttonValue: 'https://krishna-dine.vercel.app/view-menu' }), fakeGraph([merry]));
  assert.equal(r.buttonUrls[0].url, 'https://krishna-dine.vercel.app/view-menu?from=whatsapp');
  assert.match(r.buttonNote, /Leave the box empty/);
});
