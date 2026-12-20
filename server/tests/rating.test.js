'use strict';
// Unit tests for food ratings with the Order model and Socket.IO stubbed (no database needed):
// node --test tests/rating.test.js
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const emitted = [];
let store = [];

// Tiny in-memory stand-in for the Mongoose queries ratingService uses.
const matches = (doc, q) =>
  Object.entries(q).every(([k, v]) => {
    if (k === '$or') return v.some((sub) => matches(doc, sub));
    const val = k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), doc);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('$exists' in v && (val !== undefined && val !== null) !== v.$exists) return false;
      if ('$ne' in v && val === v.$ne) return false;
      if ('$nin' in v && v.$nin.includes(val)) return false;
      if ('$gte' in v && !(val >= v.$gte)) return false;
      if ('$lt' in v && !(val < v.$lt)) return false;
      return true;
    }
    return val === v;
  });
const chain = (list) => ({ sort: () => chain(list), limit: () => chain(list), select: () => Promise.resolve(list), then: (r) => r(list) });
const Order = {
  async findOneAndUpdate(q, u) {
    const doc = store.find((d) => matches(d, q));
    if (!doc) return null;
    Object.assign(doc, u.$set);
    return doc;
  },
  findOne: (q) => ({ select: async () => store.find((d) => matches(d, q)) || null }),
  findById: async (id) => store.find((d) => d._id === id) || null,
  async updateOne(q, u) { const d = store.find((x) => matches(x, q)); if (d) Object.assign(d, u.$set); },
  find: (q) => chain(store.filter((d) => matches(d, q)).sort((a, b) => b.feedback.at - a.feedback.at)),
};

const stub = (rel, exports) => {
  const id = require.resolve(path.join(__dirname, '..', rel));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
// WhatsApp settings for the thank-you / apology tests (token encrypted like the real Settings page does).
let waSettings = {};
const Settings = {
  get: async () => ({ restaurantName: 'Krishna Hotel', phone: '' }),
  findOne: () => ({ select: () => ({ lean: async () => ({ whatsapp: waSettings }) }) }),
};
stub('models', { Order, Settings });
stub('sockets/emitter', { emitOrderEvent: (event, order, extra) => emitted.push({ event, order, extra }) });
const { submitRating, todaysRatings, ratingsForDays } = require('../services/ratingService');

const order = (over = {}) => ({
  _id: 'o' + Math.random().toString(36).slice(2, 8), orderNumber: 'KD-0007', tableNumber: '04', customerName: 'Ravi',
  items: [{ name: 'Dal Makhani', quantity: 1 }], orderStatus: 'ready', invoiceNumber: null, totalAmount: 250, ...over,
});

beforeEach(() => {
  store = [];
  emitted.length = 0;
});

test('cannot rate before the food is served or the bill is ready', async () => {
  const o = order();
  store.push(o);
  await assert.rejects(submitRating({ _id: o._id }, { rating: 5 }), /once it has been served/);
  assert.equal(emitted.length, 0);
});

test('bill ready is enough, rating is saved once and pushed live without money', async () => {
  const o = order({ invoiceNumber: 'INV/2026-27/00001', billShareToken: 'tok' });
  store.push(o);
  const saved = await submitRating({ billShareToken: 'tok' }, { rating: 4, comment: 'Tasty' });
  assert.equal(saved.feedback.rating, 4);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].event, 'order-rated');
  assert.deepEqual({ ...emitted[0].extra.rating, at: undefined }, { id: o._id, orderNumber: 'KD-0007', tableNumber: '04', customerName: 'Ravi', items: ['1× Dal Makhani'], rating: 4, comment: 'Tasty', at: undefined, hasPhone: false, reply: null });
  await assert.rejects(submitRating({ billShareToken: 'tok' }, { rating: 1 }), /already received/);
  assert.equal(o.feedback.rating, 4, 'first rating kept');
});

test('served orders can be rated; cancelled ones cannot', async () => {
  const a = order({ orderStatus: 'served' });
  const c = order({ orderStatus: 'cancelled', invoiceNumber: 'INV/1' });
  store.push(a, c);
  await submitRating({ _id: a._id }, { rating: 5 });
  await assert.rejects(submitRating({ _id: c._id }, { rating: 5 }), /not found/i);
});

test("today's ratings: newest first with the average", async () => {
  const now = Date.now();
  store.push(
    order({ _id: 'a', feedback: { rating: 5, comment: '', at: new Date(now - 60000) } }),
    order({ _id: 'b', feedback: { rating: 2, comment: 'Cold', at: new Date(now) } }),
    order({ _id: 'c', feedback: { rating: 1, comment: '', at: new Date(now - 3 * 86400000) } })
  );
  const r = await todaysRatings();
  assert.equal(r.count, 2);
  assert.equal(r.average, 3.5);
  assert.deepEqual(r.ratings.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(r.breakdown, { 1: 0, 2: 1, 3: 0, 4: 0, 5: 1 });
  const week = await ratingsForDays(7);
  assert.equal(week.count, 3);
  assert.equal(week.average, 2.7);
});

test('thank-you / apology: right template by stars, sent once, auto only when turned on', async () => {
  const wa = require('../services/whatsappService');
  const { sendRatingReply } = require('../services/ratingService');
  waSettings = { mode: 'cloud', phoneNumberId: '55', accessToken: wa.encryptSecret('tok'), apologyMax: 3, ratingAuto: false,
    thanks: { templateName: 'kh_thanks', templateLang: 'en', bodyParams: ['name', 'restaurant'] },
    apology: { templateName: 'kh_sorry', templateLang: 'en', bodyParams: ['name'] } };
  const sent = [];
  const keep = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.x' }] }) }; };
  try {
    const low = order({ _id: 'low', customerPhone: '9876543210', invoiceNumber: 'INV/1', feedback: { rating: 2, comment: 'Cold', at: new Date() } });
    const high = order({ _id: 'high', customerPhone: '9876543211', invoiceNumber: 'INV/2', feedback: { rating: 5, comment: '', at: new Date() } });
    const nophone = order({ _id: 'np', invoiceNumber: 'INV/3', feedback: { rating: 5, at: new Date() } });
    store.push(low, high, nophone);

    assert.equal(await sendRatingReply('low', { auto: true }), null, 'auto is off');
    assert.equal(sent.length, 0);
    const r = await sendRatingReply('low', {});
    assert.equal(r.kind, 'apology');
    assert.equal(sent[0].template.name, 'kh_sorry');
    assert.equal(sent[0].to, '919876543210');
    await assert.rejects(sendRatingReply('low', {}), /already sent/);
    assert.equal(sent.length, 1, 'never twice');

    waSettings.ratingAuto = true;
    const a = await sendRatingReply('high', { auto: true });
    assert.equal(a.kind, 'thanks');
    assert.equal(sent[1].template.name, 'kh_thanks');
    assert.equal(high.feedbackReply.auto, true);
    assert.equal(await sendRatingReply('high', { auto: true }), null);

    await assert.rejects(sendRatingReply('np', {}), /did not give a mobile/);
    const typed = await sendRatingReply('np', { kind: 'apology', phone: '9123456789' });
    assert.equal(typed.kind, 'apology', 'owner can choose the kind');

    // A failed send is not counted, so the owner can try again.
    const f = order({ _id: 'f', customerPhone: '9876543212', invoiceNumber: 'INV/4', feedback: { rating: 4, at: new Date() } });
    store.push(f);
    globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 132001, message: 'x' } }) });
    await assert.rejects(sendRatingReply('f', {}), /no approved template/);
    assert.equal(f.feedbackReply.at, undefined);
    assert.match(f.feedbackReply.error, /no approved template/);
  } finally {
    globalThis.fetch = keep;
  }
});
