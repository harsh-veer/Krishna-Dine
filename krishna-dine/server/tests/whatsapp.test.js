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
  Object.assign(process.env, { WHATSAPP_MODE: 'cloud', WHATSAPP_TOKEN: 'secret', WHATSAPP_PHONE_NUMBER_ID: '555', WHATSAPP_TEMPLATE: 'restaurant_bill' });
  let call;
  const fake = async (url, opts) => { call = { url, opts }; return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) }; };
  const r = await wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'https://x.test/bill/abc' }, fake);
  assert.equal(r.messageId, 'wamid.1');
  assert.match(call.url, /graph\.facebook\.com\/v[\d.]+\/555\/messages$/);
  assert.equal(call.opts.headers.Authorization, 'Bearer secret');
  const body = JSON.parse(call.opts.body);
  assert.equal(body.to, '919876543210');
  assert.equal(body.template.name, 'restaurant_bill');
  assert.deepEqual(body.template.components[0].parameters.map((p) => p.text), ['Ravi', 'Krishna Hotel and Restaurant', 'INV/2026-27/00007', '₹520.00', 'https://x.test/bill/abc']);

  const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid OAuth access token' } }) });
  await assert.rejects(wa.sendViaCloud({ phone91: '919876543210', restaurant, order, link: 'l' }, failing), /Invalid OAuth/);
  process.env = keep;
});
