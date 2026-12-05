'use strict';
// Unit test for background order alerts. No database: models and web-push are replaced with fakes.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.VAPID_PUBLIC_KEY = 'BPubKeyForTest';
process.env.VAPID_PRIVATE_KEY = 'privKeyForTest';
process.env.PUBLIC_MENU_URL = 'https://krishna-dine.vercel.app';
process.env.PUSH_REPEAT_SECONDS = '0.2';
process.env.PUSH_REPEAT_COUNT = '3';

let subs = [];
const sent = [];
let failFor = {};
const match = (s, q) => Object.entries(q).every(([k, v]) => {
  if (k === 'role' && v.$in) return v.$in.includes(s.role);
  if (k === '_id' && v && v.$ne) return s._id !== v.$ne;
  return String(s[k]) === String(v);
});
const fakeSub = {
  find: async (q) => subs.filter((s) => match(s, q)),
  findOne: async (q) => { const s = subs.find((x) => match(x, q)); return s ? Object.assign(s, { save: async () => {} }) : null; },
  deleteOne: async (q) => { subs = subs.filter((s) => !match(s, q)); },
  updateOne: async (q, u) => { const s = subs.find((x) => match(x, q)); if (s) Object.assign(s, u.$set || {}); },
  findOneAndUpdate: async (q, doc) => { subs = subs.filter((s) => s.endpoint !== q.endpoint); subs.push({ _id: 'id' + subs.length + Date.now(), ...doc }); },
  aggregate: async () => [],
};
const modelsPath = require.resolve(path.join(__dirname, '..', 'models'));
require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Settings: {}, PushSubscription: fakeSub } };
const wpPath = require.resolve('web-push');
let vapid;
require.cache[wpPath] = { id: wpPath, filename: wpPath, loaded: true, exports: {
  setVapidDetails: (...a) => { vapid = a; },
  generateVAPIDKeys: () => ({}),
  sendNotification: async (sub, body, opts) => {
    if (failFor[sub.endpoint]) { const e = new Error('fail'); e.statusCode = failFor[sub.endpoint]; throw e; }
    sent.push({ endpoint: sub.endpoint, body: JSON.parse(body), opts });
  },
} };

const push = require('../services/pushService');
const order = { _id: { toString: () => 'o1' }, tableNumber: 4, customerName: 'Ravi', orderNumber: 'KD-12', items: [{ quantity: 2 }, { quantity: 1 }] };
const user = (role) => ({ _id: 'u-' + role, role });
const keys = { p256dh: 'p', auth: 'a' };

test('owner, kitchen and waiter phones all get the new-order alert, each opening its own page', async () => {
  subs = []; sent.length = 0;
  await push.subscribe(user('admin'), { endpoint: 'https://fcm/admin', keys });
  await push.subscribe(user('kitchen'), { endpoint: 'https://fcm/kitchen', keys });
  await push.subscribe(user('waiter'), { endpoint: 'https://fcm/waiter', keys });
  assert.deepStrictEqual(subs.map((s) => s.role).sort(), ['admin', 'kitchen', 'waiter']);
  push.notifyNewOrder(order, { stillPending: async () => false });
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(sent.length, 3);
  const by = Object.fromEntries(sent.map((s) => [s.endpoint.split('/').pop(), s]));
  assert.strictEqual(by.admin.body.url, '/admin/orders/o1');
  assert.strictEqual(by.kitchen.body.url, '/kitchen');
  assert.strictEqual(by.waiter.body.url, '/waiter/orders/o1');
  assert.match(by.kitchen.body.title, /Table 4/);
  assert.match(by.kitchen.body.body, /3 items · Ravi/);
  assert.strictEqual(by.waiter.opts.urgency, 'high');
});

test('VAPID subject is a real https address (Apple rejects fake mailto addresses)', async () => {
  assert.match(vapid[0], /^https:\/\//);
  assert.strictEqual(vapid[1], 'BPubKeyForTest');
});

test('expired (410) and wrong-key (403) subscriptions are removed; other errors are recorded', async () => {
  failFor = { 'https://fcm/admin': 410, 'https://fcm/kitchen': 403, 'https://fcm/waiter': 500 };
  const r = await push.sendToStaff({ title: 't' });
  assert.strictEqual(r.devices, 3);
  assert.strictEqual(r.sent, 0);
  assert.deepStrictEqual(subs.map((s) => s.role), ['waiter']);
  assert.match(subs[0].lastError || '', /500/);
  failFor = {};
});

test('test alert goes only to the asking device', async () => {
  sent.length = 0;
  await push.subscribe(user('kitchen'), { endpoint: 'https://fcm/k2', keys });
  const r = await push.sendToStaff({ title: 'Test' }, { filter: { endpoint: 'https://fcm/k2' } });
  assert.strictEqual(r.sent, 1);
  assert.deepStrictEqual(sent.map((s) => s.endpoint), ['https://fcm/k2']);
});

test('service worker can renew a rotated subscription using the old endpoint', async () => {
  const ok = await push.renew('https://fcm/k2', { endpoint: 'https://fcm/k3', keys });
  assert.strictEqual(ok, true);
  assert.ok(subs.find((s) => s.endpoint === 'https://fcm/k3' && s.role === 'kitchen'));
  assert.strictEqual(await push.renew('https://fcm/unknown', { endpoint: 'https://fcm/x', keys }), false);
});

test('the alert repeats on every staff phone until the order is accepted', async () => {
  subs = []; sent.length = 0; failFor = {};
  await push.subscribe(user('admin'), { endpoint: 'https://fcm/a', keys });
  await push.subscribe(user('kitchen'), { endpoint: 'https://fcm/k', keys });
  await push.subscribe(user('waiter'), { endpoint: 'https://fcm/w', keys });
  let pending = true;
  push.notifyNewOrder(order, { stillPending: async () => pending });
  await new Promise((r) => setTimeout(r, 300)); // first alert + one repeat
  pending = false; // kitchen accepts
  await new Promise((r) => setTimeout(r, 700));
  const repeats = sent.filter((s) => /Still waiting/.test(s.body.title));
  assert.deepStrictEqual(repeats.map((s) => s.endpoint.split('/').pop()).sort(), ['a', 'k', 'w']);
  assert.strictEqual(sent.length, 6);
  assert.strictEqual(repeats[0].body.tag, 'order-o1', 'same tag, so it replaces the old notification and rings again');
});
