'use strict';
// Regression: the live settings record was created before alerts existed, so it has NO vapid fields.
// Key setup used to match only '' and left the keys unset, so "Turn on" alerts failed with a 500.
// No database: a tiny fake applies MongoDB's rule that {field: ''} does not match a missing field.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.NODE_ENV = 'test';
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;

const doc = { key: 'restaurant', restaurantName: 'Krishna Hotel' }; // old record: no vapid fields at all
const cond = (v, c) => (c && typeof c === 'object' && c.$in ? c.$in.some((x) => (x === null ? v === undefined || v === null : v === x)) : v === c);
const matches = (q) => Object.entries(q).every(([k, c]) => (k === '$or' ? c.some((sub) => matches(sub)) : cond(doc[k], c)));
const query = () => { const q = { select: () => q, lean: () => q, then: (res, rej) => Promise.resolve({ ...doc }).then(res, rej) }; return q; };
const Settings = {
  get: async () => doc,
  findOne: () => query(),
  updateOne: async (q, u) => { if (matches(q)) Object.assign(doc, u.$set); },
};
const modelsPath = require.resolve(path.join(__dirname, '..', 'models'));
require.cache[modelsPath] = { id: modelsPath, filename: modelsPath, loaded: true, exports: { Settings, PushSubscription: {} } };

const push = require('../services/pushService');

test('keys are generated and saved even when the old settings record has no vapid fields', async () => {
  const key = await push.publicKey();
  assert.match(key, /^B[A-Za-z0-9_-]{80,}$/);
  assert.strictEqual(doc.vapidPublicKey, key);
  assert.ok(doc.vapidPrivateKey);
  assert.strictEqual(await push.publicKey(), key, 'same key on later calls');
});
