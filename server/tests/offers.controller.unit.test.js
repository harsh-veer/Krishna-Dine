'use strict';
// Offer batch sending with in-memory models (no database): dedupe, STOP list, stop on fatal errors.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

process.env.OFFER_SEND_GAP_MS = '0';
const rows = new Map();
const settings = { key: 'restaurant', restaurantName: 'Krishna Hotel', phone: '', marketingOptOut: [], whatsapp: {} };
const fakeModels = {
  Settings: {
    get: async () => settings,
    findOne: () => ({ select: () => ({ lean: async () => settings }) }),
    updateOne: async (_q, op) => {
      if (op.$addToSet) for (const v of [op.$addToSet.marketingOptOut]) if (!settings.marketingOptOut.includes(v)) settings.marketingOptOut.push(v);
      if (op.$pull) settings.marketingOptOut = settings.marketingOptOut.filter((p) => p !== op.$pull.marketingOptOut);
    },
  },
  OfferSend: {
    find: () => ({ lean: async () => [...rows.values()] }),
    findOneAndUpdate: async (q, upd) => {
      const k = `${q.campaign}|${q.phone}`;
      const have = rows.get(k);
      const blocked = q.$or[0].status.$nin;
      if (have && blocked.includes(have.status)) { const e = new Error('dup'); e.code = 11000; throw e; }
      const row = { _id: k, campaign: q.campaign, phone: q.phone, ...(have || {}), ...upd.$set };
      rows.set(k, row);
      return row;
    },
    updateOne: async ({ _id }, { $set }) => Object.assign(rows.get(_id), $set),
  },
};
require.cache[path.resolve(__dirname, '../models/index.js')] = { id: 'models', filename: 'models', loaded: true, exports: fakeModels };

const wa = require('../services/whatsappService');
const ctl = require('../controllers/offerController');

let sendImpl;
wa.loadConfig = async () => wa.buildConfig({ phoneNumberId: '555', accessToken: wa.encryptSecret('tok'), marketing: {} }, {});
const realSend = wa.sendMarketing;
wa.sendMarketing = async (args) => sendImpl(args);

async function call(fn, body) {
  let out;
  await fn({ body }, { json: (x) => { out = x; } });
  return out.data;
}

beforeEach(() => {
  rows.clear();
  settings.marketingOptOut = [];
  sendImpl = async ({ phone91 }) => ({ messageId: `id-${phone91}` });
});

test('sends once per customer; second batch skips already sent', async () => {
  const customers = [{ phone: '9876543210', name: 'Ravi' }, { phone: '+91 98765 43211' }, { phone: '98765 43210' }, { phone: '12345' }];
  const a = await call(ctl.send, { customers });
  assert.deepEqual(a.results.map((r) => r.result), ['sent', 'sent', 'skipped']);
  assert.equal(a.campaign, 'krishna_merry:en');
  const b = await call(ctl.send, { customers: customers.slice(0, 2) });
  assert.deepEqual(b.results.map((r) => r.reason), ['Already sent', 'Already sent']);
  const again = await call(ctl.send, { customers: customers.slice(0, 1), resend: true });
  assert.equal(again.results[0].result, 'sent');
});

test('customers who stopped offers are never sent; 131050 adds them to the list', async () => {
  settings.marketingOptOut = ['919876543210'];
  sendImpl = async ({ phone91 }) => { const e = new Error('WhatsApp API: stopped'); e.metaCode = 131050; if (phone91.endsWith('1')) throw e; return { messageId: 'x' }; };
  const r = await call(ctl.send, { customers: [{ phone: '9876543210' }, { phone: '9876543211' }, { phone: '9876543212' }] });
  assert.deepEqual(r.results.map((x) => x.result), ['skipped', 'failed', 'sent']);
  assert.ok(settings.marketingOptOut.includes('919876543211'));
  assert.equal(r.stopped, null);
});

test('a token or template error stops the batch, and failed customers can be tried again', async () => {
  sendImpl = async () => { const e = new Error('WhatsApp API: token expired'); e.metaCode = 190; throw e; };
  const r = await call(ctl.send, { customers: [{ phone: '9876543210' }, { phone: '9876543211' }] });
  assert.deepEqual(r.results.map((x) => x.result), ['failed', 'skipped']);
  assert.equal(r.stopped, 'token expired');
  sendImpl = async () => ({ messageId: 'ok' });
  const again = await call(ctl.send, { customers: [{ phone: '9876543210' }] });
  assert.equal(again.results[0].result, 'sent');
});

test('status lists sends and the STOP list; opt-out can be undone', async () => {
  await call(ctl.send, { customers: [{ phone: '9876543210' }] });
  const s = await call(ctl.status, {});
  assert.equal(s.ready, true);
  assert.equal(s.sends['919876543210'].status, 'sent');
  assert.deepEqual((await call(ctl.optOut, { phone: '9876543299', optedOut: true })).optOut, ['919876543299']);
  assert.deepEqual((await call(ctl.optOut, { phone: '9876543299', optedOut: false })).optOut, []);
  assert.ok(realSend);
});
