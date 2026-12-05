'use strict';
// Unit test for the Android staff app alarm messages (FCM). No database, no network:
// models and fetch are replaced with fakes.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.VAPID_PUBLIC_KEY = 'BPubKeyForTest';
process.env.VAPID_PRIVATE_KEY = 'privKeyForTest';
process.env.PUSH_REPEAT_SECONDS = '0.1';
process.env.PUSH_REPEAT_COUNT = '2';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.FIREBASE_SERVICE_ACCOUNT = Buffer.from(JSON.stringify({
  type: 'service_account', project_id: 'kd-test', client_email: 'fcm@kd-test.iam.gserviceaccount.com',
  private_key: pem.replace(/\n/g, '\\n'), token_uri: 'https://oauth2.googleapis.com/token',
})).toString('base64');
process.env.FIREBASE_ANDROID_CONFIG = JSON.stringify({
  project_info: { project_number: '123456789', project_id: 'kd-test' },
  client: [
    { client_info: { mobilesdk_app_id: '1:123:android:other', android_client_info: { package_name: 'com.other' } }, api_key: [{ current_key: 'x' }] },
    { client_info: { mobilesdk_app_id: '1:123456789:android:abc', android_client_info: { package_name: 'com.krishnadine.staff' } }, api_key: [{ current_key: 'AIzaTest' }] },
  ],
});

let devices = [];
const match = (d, q) => Object.entries(q).every(([k, v]) => {
  if (k === 'role' && v.$in) return v.$in.includes(d.role);
  if (k === '_id' && v && v.$ne) return d._id !== v.$ne;
  return String(d[k]) === String(v);
});
const fakeFcm = {
  find: async (q) => devices.filter((d) => match(d, q)),
  findOne: async (q) => { const d = devices.find((x) => match(x, q)); return d ? Object.assign(d, { save: async () => {} }) : null; },
  deleteOne: async (q) => { devices = devices.filter((d) => !match(d, q)); },
  updateOne: async (q, u) => { const d = devices.find((x) => match(x, q)); if (d) Object.assign(d, u.$set || {}); },
  findOneAndUpdate: async (q, doc) => { devices = devices.filter((d) => d.token !== q.token); devices.push({ _id: 'd' + devices.length + Math.random(), ...doc }); },
  aggregate: async () => [],
};
const fakeWeb = { find: async () => [], aggregate: async () => [], findOne: async () => null };
const modelsPath = require.resolve(path.join(__dirname, '..', 'models'));
require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Settings: {}, PushSubscription: fakeWeb, FcmDevice: fakeFcm } };
const wpPath = require.resolve('web-push');
require.cache[wpPath] = { id: wpPath, filename: wpPath, loaded: true, exports: { setVapidDetails: () => {}, generateVAPIDKeys: () => ({}), sendNotification: async () => {} } };

const fcm = require('../services/fcmService');
const push = require('../services/pushService');

const calls = [];
let tokenCalls = 0;
const gone = new Set();
fcm._setFetch(async (url, opts) => {
  if (url === 'https://oauth2.googleapis.com/token') {
    tokenCalls += 1;
    const assertion = new URLSearchParams(opts.body).get('assertion');
    const claims = jwt.verify(assertion, publicKey, { algorithms: ['RS256'] });
    assert.strictEqual(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
    return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.test', expires_in: 3600 }) };
  }
  const body = JSON.parse(opts.body);
  calls.push({ url, auth: opts.headers.Authorization, message: body.message });
  if (gone.has(body.message.token)) {
    return { ok: false, status: 404, json: async () => ({ error: { status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } }) };
  }
  return { ok: true, status: 200, json: async () => ({ name: 'projects/kd-test/messages/1' }) };
});

const order = { _id: { toString: () => 'o9' }, tableNumber: 7, customerName: 'Asha', orderNumber: 'KD-3', orderStatus: 'accepted', items: [{ quantity: 1 }] };
const user = (role) => ({ _id: 'u-' + role, role });
const tok = (n) => `fcm-token-${n}-abcdefghijklmnopqrstuvwxyz`;

test('the app gets the public Firebase settings for its own package name', () => {
  assert.strictEqual(fcm.setupProblem(), '');
  assert.deepStrictEqual(fcm.androidConfig(), {
    projectId: 'kd-test', senderId: '123456789', appId: '1:123456789:android:abc', apiKey: 'AIzaTest', packageName: 'com.krishnadine.staff',
  });
});

test('every new order goes to owner, kitchen and waiter app phones as a high-priority data message', async () => {
  devices = []; calls.length = 0;
  await fcm.register(user('admin'), { token: tok('a') });
  await fcm.register(user('kitchen'), { token: tok('k') });
  await fcm.register(user('waiter'), { token: tok('w') });
  push.notifyNewOrder(order, { stillPending: async () => false });
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(calls.length, 3);
  assert.ok(calls.every((c) => c.url === 'https://fcm.googleapis.com/v1/projects/kd-test/messages:send'));
  assert.ok(calls.every((c) => c.auth === 'Bearer ya29.test'));
  const by = Object.fromEntries(calls.map((c) => [c.message.data.role, c.message]));
  assert.strictEqual(by.admin.android.priority, 'HIGH');
  assert.strictEqual(by.admin.data.type, 'new-order');
  assert.strictEqual(by.admin.data.orderId, 'o9');
  assert.strictEqual(by.admin.data.url, '/admin/orders/o9');
  assert.strictEqual(by.kitchen.data.url, '/kitchen');
  assert.strictEqual(by.waiter.data.url, '/waiter/orders/o9');
  assert.match(by.waiter.data.title, /Table 7/);
  assert.ok(Object.values(by.waiter.data).every((v) => typeof v === 'string'), 'FCM data values must be strings');
  assert.strictEqual(by.admin.notification, undefined, 'data-only, so the app itself rings');
  assert.strictEqual(tokenCalls, 1, 'Google access token is reused');
});

test('repeats are flagged so a phone that already rang does not ring again', async () => {
  devices = []; calls.length = 0;
  await fcm.register(user('kitchen'), { token: tok('k') });
  let pending = true;
  push.notifyNewOrder(order, { stillPending: async () => pending });
  await new Promise((r) => setTimeout(r, 150));
  pending = false;
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(calls.length >= 2);
  assert.strictEqual(calls[0].message.data.repeat, '');
  assert.strictEqual(calls[1].message.data.repeat, '1');
});

test('accepting an order sends "order-handled" so every phone stops ringing', async () => {
  devices = []; calls.length = 0;
  await fcm.register(user('kitchen'), { token: tok('k') });
  await fcm.register(user('waiter'), { token: tok('w') });
  push.notifyOrderHandled(order);
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(calls.length, 2);
  assert.ok(calls.every((c) => c.message.data.type === 'order-handled' && c.message.data.orderId === 'o9'));
});

test('uninstalled apps are removed; token renewal needs the old token', async () => {
  devices = []; calls.length = 0;
  await fcm.register(user('waiter'), { token: tok('old') });
  assert.strictEqual(await fcm.renew(tok('nope'), tok('new')), false);
  assert.strictEqual(await fcm.renew(tok('old'), tok('new')), true);
  assert.deepStrictEqual(devices.map((d) => d.token), [tok('new')]);
  gone.add(tok('new'));
  const r = await push.sendToStaff({ type: 'test', title: 't' }, { filter: null, fcmFilter: { token: tok('new') } });
  assert.strictEqual(r.app.devices, 1);
  assert.strictEqual(r.sent, 0);
  assert.strictEqual(devices.length, 0);
});

test('test alert to one app phone only', async () => {
  devices = []; calls.length = 0; gone.clear();
  await fcm.register(user('kitchen'), { token: tok('k1') });
  await fcm.register(user('kitchen'), { token: tok('k2') });
  const r = await push.sendToStaff({ type: 'test', title: 'Test' }, { filter: null, fcmFilter: { token: tok('k2') } });
  assert.strictEqual(r.sent, 1);
  assert.strictEqual(calls[0].message.token, tok('k2'));
});
