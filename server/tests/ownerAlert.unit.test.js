'use strict';
// Owner alerts without a database: models and push are replaced by small fakes.
// node --test tests/ownerAlert.unit.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const log = [];
const pushes = [];
const fake = (file, exports) => { const id = require.resolve(path.join(__dirname, '..', file)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
fake('models/index.js', {
  Settings: { get: async () => ({ restaurantName: 'Krishna Hotel', phone: '' }), updateOne: async (_q, u) => { log.unshift(u.$push.ownerAlertLog.$each[0]); } },
  User: { find: () => ({ select: () => ({ lean: async () => [{ _id: 'owner1' }] }) }) },
});
fake('services/pushService.js', { sendToStaff: async (payload, opts) => { pushes.push({ payload, opts }); return { devices: 1, sent: 1 }; } });
process.env.OWNER_EMAIL = process.env.OWNER_EMAIL || 'owner@test.local';

const wa = require('../services/whatsappService');
const { notifyOwner } = require('../services/ownerAlertService');
const order = { _id: 'o1', invoiceNumber: 'INV-7', orderNumber: 'KD-7', customerName: 'Ravi', customerPhone: '9123456789', totalAmount: 450, items: [] };

function config(alert) {
  const c = wa.buildConfig({ mode: 'cloud', phoneNumberId: '123', ownerAlert: alert }, { WHATSAPP_TOKEN: 'tok' });
  return c;
}

test('alerts the owner on WhatsApp and phone after a bill, and logs it', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.X' }] }) }; });
  const r = await notifyOwner({ kind: 'bill', ok: true, order, config: config({ enabled: true, phone: '9876500000', templateName: 'kh_owner_alert' }) });
  assert.equal(r.whatsapp, 'sent');
  assert.equal(r.push, 'sent to 1 device');
  assert.equal(calls[0].to, '919876500000');
  assert.equal(calls[0].template.components[0].parameters[0].text, 'Bill sent to customer on WhatsApp');
  assert.equal(pushes[0].payload.type, 'info');
  assert.deepEqual(pushes[0].opts.roles, ['admin']);
  assert.equal(log[0].ok, true);
  assert.equal(log[0].orderNumber, 'INV-7');
});

test('does nothing when off, and skips failures when told to', async () => {
  assert.equal(await notifyOwner({ kind: 'bill', ok: true, order, config: config({ enabled: false, phone: '9876500000' }) }), null);
  assert.equal(await notifyOwner({ kind: 'thanks', ok: false, order, config: config({ enabled: true, phone: '9876500000', failures: false }) }), null);
});

test('a failed customer send is reported; a failed owner alert is logged, never thrown', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131047, message: 'Re-engagement message' } }) }));
  const r = await notifyOwner({ kind: 'apology', ok: false, order, error: 'WhatsApp API: The customer could not be reached.', config: config({ enabled: true, phone: '9876500000', push: false }) });
  assert.equal(r.event, 'Sorry message NOT sent to customer');
  assert.equal(r.whatsapp, 'failed');
  assert.match(r.error, /24 hours/);
  assert.equal(r.push, 'off');
  assert.equal(log[0].ok, false);
});
