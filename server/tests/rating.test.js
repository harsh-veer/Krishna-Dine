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
  find: (q) => chain(store.filter((d) => matches(d, q)).sort((a, b) => b.feedback.at - a.feedback.at)),
};

const stub = (rel, exports) => {
  const id = require.resolve(path.join(__dirname, '..', rel));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub('models', { Order });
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
  assert.deepEqual({ ...emitted[0].extra.rating, at: undefined }, { id: o._id, orderNumber: 'KD-0007', tableNumber: '04', customerName: 'Ravi', items: ['1× Dal Makhani'], rating: 4, comment: 'Tasty', at: undefined });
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
