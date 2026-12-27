'use strict';
// Customer game ("Match the dishes") and discount maths. No database needed: node --test tests/game.test.js
// The database calls are replaced by a small in-memory fake so the full start -> flip -> win -> bill flow runs here.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// ---- In-memory fakes for the models and socket emitter used by gameService.
const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : o);
const revive = (o) => (o ? { ...o, startedAt: new Date(o.startedAt), endedAt: o.endedAt ? new Date(o.endedAt) : undefined } : o);
const thenable = (fn) => ({ select: () => thenable(fn), then: (res, rej) => Promise.resolve().then(fn).then(res, rej) });
const db = { sessions: new Map(), orders: new Map(), settings: {}, events: [], voided: 0 };
let nextId = 1;

const GameSession = {
  findOne: ({ order }) => thenable(() => revive(clone([...db.sessions.values()].find((s) => s.order === String(order))))),
  create: async (doc) => {
    if ([...db.sessions.values()].some((s) => s.order === String(doc.order))) throw Object.assign(new Error('dup'), { code: 11000 });
    const s = { _id: `g${nextId++}`, matched: [], open: null, turns: 0, flips: 0, status: 'playing', discountRate: 0, applied: false, ...doc, order: String(doc.order) };
    db.sessions.set(s._id, clone(s));
    return revive(clone(s));
  },
  findOneAndUpdate: (filter, update) =>
    thenable(() => {
      const s = db.sessions.get(filter._id);
      if (!s) return null;
      for (const [k, v] of Object.entries(filter)) if (k !== '_id' && s[k] !== v) return null;
      Object.assign(s, clone(update.$set));
      return revive(clone(s));
    }),
};
const Order = {
  findById: async (id) => {
    const o = db.orders.get(String(id));
    if (!o) return null;
    const doc = clone(o);
    doc.save = async () => {
      const cur = db.orders.get(doc._id);
      if (cur.__v !== doc.__v) throw Object.assign(new Error('version'), { name: 'VersionError' });
      const { save, ...rest } = doc;
      db.orders.set(doc._id, { ...clone(rest), __v: doc.__v + 1 });
    };
    return doc;
  },
};
const models = { Order, GameSession, Settings: { get: async () => db.settings }, Payment: { updateMany: async () => { db.voided += 1; } } };
require.cache[path.join(__dirname, '../models/index.js')] = { id: 'models', filename: 'models', loaded: true, exports: models };
require.cache[path.join(__dirname, '../sockets/emitter.js')] = { id: 'emitter', filename: 'emitter', loaded: true, exports: { emitOrderEvent: (e, o, m) => db.events.push({ e, reason: m && m.reason, total: o.totalAmount }) } };

const game = require('../services/gameService');
const { computeTotals } = require('../services/pricingService');

const items = [
  { menuItem: 'm1', name: 'Paneer Butter Masala', price: 180, quantity: 2, isVegetarian: true, notes: '' },
  { menuItem: 'm2', name: 'Butter Naan', price: 40, quantity: 4, isVegetarian: true, notes: '' },
];

function addOrder(extra = {}) {
  const totals = computeTotals(items, { serviceChargeRate: 0, roundTotal: true });
  const o = { _id: `o${nextId++}`, orderStatus: 'pending', paymentStatus: 'pending', isClosed: false, serviceChargeRate: 0, statusHistory: [], __v: 0, ...totals, ...extra };
  db.orders.set(o._id, clone(o));
  return o._id;
}

/** Plays a game with perfect memory, from the cards the server reveals. Returns the final response. */
async function playPerfectly(orderId, { missFirst = 0 } = {}) {
  const known = new Map(); // index -> key
  const matched = new Set();
  let last;
  const flip = async (i) => {
    last = await game.flipCard(orderId, i);
    last.reveal.forEach((r) => known.set(r.index, r.key));
    if (last.outcome === 'match' || last.outcome === 'won') last.reveal.forEach((r) => matched.add(r.index));
    return last;
  };
  let misses = 0;
  while (last?.state.status !== 'won' && last?.state.status !== 'lost') {
    // A known pair not matched yet?
    const byKey = new Map();
    let pair = null;
    for (const [i, k] of known) {
      if (matched.has(i)) continue;
      if (byKey.has(k)) pair = [byKey.get(k), i];
      byKey.set(k, i);
    }
    if (pair && misses >= missFirst) { await flip(pair[0]); await flip(pair[1]); continue; }
    const unknown = [...Array(12).keys()].filter((i) => !known.has(i) && !matched.has(i));
    const r = await flip(unknown[0] ?? [...Array(12).keys()].find((i) => !matched.has(i)));
    if (r.outcome !== 'open') continue;
    const k = r.reveal[0].key;
    const partner = [...known].find(([i, kk]) => kk === k && i !== r.reveal[0].index && !matched.has(i));
    const fallback = [...Array(12).keys()].find((i) => i !== r.reveal[0].index && !matched.has(i));
    const second = partner && misses >= missFirst ? partner[0] : unknown.find((i) => i !== r.reveal[0].index && !known.has(i)) ?? fallback;
    const r2 = await flip(second);
    if (r2.outcome === 'miss') misses += 1;
  }
  return last;
}

beforeEach(() => {
  db.sessions.clear();
  db.orders.clear();
  db.events = [];
  db.voided = 0;
  db.settings = { gameEnabled: true, gameMaxDiscount: 5, roundTotal: true };
});

// ---- Pricing
test('no discount leaves totals exactly as before', () => {
  const t = computeTotals(items, { serviceChargeRate: 5, roundTotal: true });
  assert.equal(t.subtotal, 520);
  assert.equal(t.discount, 0);
  assert.equal(t.discountRate, 0);
  assert.equal(t.serviceCharge, 26);
  assert.equal(t.totalAmount, 546);
});

test('discount comes off the subtotal before service charge and is capped at 10%', () => {
  const t = computeTotals(items, { serviceChargeRate: 5, roundTotal: false, discountRate: 4 });
  assert.equal(t.discount, 20.8);
  assert.equal(t.serviceCharge, 24.96); // 5% of 499.20
  assert.equal(t.totalAmount, 524.16);
  assert.equal(computeTotals(items, { discountRate: 50 }).discountRate, 10);
  assert.equal(computeTotals(items, { discountRate: 50 }).discount, 52);
  assert.equal(computeTotals(items, { discountRate: -3 }).discount, 0);
  const rounded = computeTotals(items, { roundTotal: true, discountRate: 3 }); // 520 - 15.60 = 504.40
  assert.equal(rounded.totalAmount, 504);
  assert.equal(rounded.roundOff, -0.4);
});

// ---- Pure game rules
test('deck has 6 dishes, each exactly twice, shuffled', () => {
  const deck = game.newDeck();
  assert.equal(deck.length, 12);
  const counts = deck.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
  assert.equal(counts.size, 6);
  for (const c of counts.values()) assert.equal(c, 2);
  for (const k of counts.keys()) assert.ok(game.DISHES.includes(k));
});

test('discount tiers by turns, never above the owner maximum or 5', () => {
  assert.equal(game.discountFor(6, 5), 5);
  assert.equal(game.discountFor(8, 5), 5);
  assert.equal(game.discountFor(9, 5), 4);
  assert.equal(game.discountFor(12, 5), 3);
  assert.equal(game.discountFor(15, 5), 2);
  assert.equal(game.discountFor(40, 5), 1);
  assert.equal(game.discountFor(6, 3), 3);
  assert.equal(game.discountFor(6, 99), 5);
  assert.equal(game.discountFor(40, 1), 1);
});

test('flip rules: open, miss, match, no re-flipping, time limit', () => {
  const deck = ['a', 'b', 'a', 'b'];
  const t0 = Date.now();
  let s = { status: 'playing', matched: [], open: null, turns: 0, flips: 0, startedAt: new Date(t0), maxDiscount: 5 };
  let r = game.applyFlip(s, deck, 0, t0 + 1000);
  assert.equal(r.outcome, 'open');
  assert.deepEqual(r.reveal, [{ index: 0, key: 'a' }]);
  assert.throws(() => game.applyFlip(r.next, deck, 0, t0 + 1100), /already open/);
  r = game.applyFlip(r.next, deck, 1, t0 + 1500);
  assert.equal(r.outcome, 'miss');
  assert.equal(r.next.turns, 1);
  assert.equal(r.next.open, null);
  r = game.applyFlip(game.applyFlip(r.next, deck, 0).next, deck, 2, t0 + 2000);
  assert.equal(r.outcome, 'match');
  assert.throws(() => game.applyFlip(r.next, deck, 2, t0 + 2100), /already matched/);
  assert.throws(() => game.applyFlip(r.next, deck, 9, t0 + 2100), /Pick a card/);
  const late = game.applyFlip(r.next, deck, 1, t0 + game.TIME_LIMIT_MS + 10_000);
  assert.equal(late.outcome, 'lost');
  r = game.applyFlip(game.applyFlip(r.next, deck, 1, t0 + 3000).next, deck, 3, t0 + 3500);
  assert.equal(r.outcome, 'won');
  assert.equal(r.next.discountRate, 5); // 3 turns
  assert.throws(() => game.applyFlip(r.next, deck, 1), /already over/);
});

test('public state never shows unmatched cards while playing', () => {
  const deck = game.newDeck();
  const s = { status: 'playing', matched: [], open: 3, turns: 0, flips: 1, startedAt: new Date(), maxDiscount: 5 };
  const p = game.publicState(s, deck);
  assert.equal(p.cards.filter(Boolean).length, 0);
  assert.deepEqual(p.open, { index: 3, key: deck[3] });
  assert.equal(JSON.stringify(p).split('"').filter((x) => game.DISHES.includes(x)).length, 1);
});

// ---- Full flow with the fake database
test('perfect play wins, discount is written to the order and the bill total drops', async () => {
  const id = addOrder();
  const info = await game.getGame(id);
  assert.equal(info.eligible, true);
  assert.equal(info.maxDiscount, 5);
  const start = await game.startGame(id);
  assert.equal(start.status, 'playing');
  assert.equal(start.cards.filter(Boolean).length, 0);
  const again = await game.startGame(id); // refresh resumes, does not reshuffle
  assert.equal(again.endsAt, start.endsAt);

  const end = await playPerfectly(id);
  assert.equal(end.outcome, 'won');
  assert.ok(end.state.discountRate >= 1 && end.state.discountRate <= 5);
  assert.equal(end.state.discountRate, game.discountFor(end.state.turns, 5));
  assert.equal(end.state.applied, true);
  assert.equal(end.state.cards.filter(Boolean).length, 12);

  const order = db.orders.get(id);
  assert.equal(order.discountRate, end.state.discountRate);
  assert.equal(order.discountSource, 'game');
  assert.equal(order.discount, Math.round(520 * end.state.discountRate) / 100);
  assert.equal(order.totalAmount, Math.round(520 - order.discount));
  assert.match(order.statusHistory.at(-1).note, /Won \d% discount/);
  assert.ok(db.events.some((e) => e.reason === 'game-discount'));

  // One play per order.
  const total = db.orders.get(id).totalAmount;
  const replay = await game.flipCard(id, 0);
  assert.equal(replay.outcome, 'won');
  assert.equal(replay.reveal.length, 0);
  assert.equal(db.orders.get(id).totalAmount, total);
  await game.startGame(id); // no fresh game either
  assert.equal(db.sessions.size, 1);
  const after = await game.getGame(id);
  assert.equal(after.eligible, false);
  assert.equal(after.reason, 'played');
});

test('owner maximum caps the win', async () => {
  db.settings.gameMaxDiscount = 2;
  const id = addOrder();
  await game.startGame(id);
  const end = await playPerfectly(id);
  assert.ok(end.state.discountRate <= 2);
  assert.equal(db.orders.get(id).discountRate, end.state.discountRate);
});

test('a stale or doubled flip is refused instead of counted twice', async () => {
  const id = addOrder();
  await game.startGame(id);
  const s = [...db.sessions.values()][0];
  const realUpdate = GameSession.findOneAndUpdate;
  // Simulate a second tap landing between our read and our write.
  GameSession.findOneAndUpdate = (filter, update) => { s.flips += 1; GameSession.findOneAndUpdate = realUpdate; return realUpdate(filter, update); };
  await assert.rejects(game.flipCard(id, 0), /Too fast/);
});

test('time out loses the game and gives no discount', async () => {
  const id = addOrder();
  await game.startGame(id);
  const s = [...db.sessions.values()][0];
  s.startedAt = new Date(Date.now() - game.TIME_LIMIT_MS - 60_000).toISOString();
  const r = await game.flipCard(id, 0);
  assert.equal(r.state.status, 'lost');
  assert.equal(r.state.discountRate, 0);
  assert.equal(db.orders.get(id).discountRate, 0);
  assert.equal(db.orders.get(id).totalAmount, 520);
});

test('cannot start when the game is off, the order is billed, paid or cancelled', async () => {
  db.settings.gameEnabled = false;
  const a = addOrder();
  assert.equal((await game.getGame(a)).eligible, false);
  await assert.rejects(game.startGame(a), /not available/);
  db.settings.gameEnabled = true;
  await assert.rejects(game.startGame(addOrder({ invoiceNumber: 'INV/1' })), /bill is already made/);
  await assert.rejects(game.startGame(addOrder({ paymentStatus: 'paid' })), /already paid/);
  await assert.rejects(game.startGame(addOrder({ orderStatus: 'cancelled' })), /cancelled/);
});

test('a win after the order was paid during play does not change the bill', async () => {
  const id = addOrder();
  await game.startGame(id);
  db.orders.get(id).paymentStatus = 'paid';
  const end = await playPerfectly(id);
  assert.equal(end.outcome, 'won');
  assert.equal(end.state.applied, false);
  assert.equal(db.orders.get(id).discountRate, 0);
  assert.equal(db.orders.get(id).totalAmount, 520);
});

test('a bill made during play is recalculated with the discount and pending UPI is voided', async () => {
  const id = addOrder();
  await game.startGame(id);
  db.orders.get(id).invoiceNumber = 'INV/2026-27/00009';
  const end = await playPerfectly(id);
  assert.equal(end.state.applied, true);
  assert.ok(db.orders.get(id).totalAmount < 520);
  assert.equal(db.voided, 1);
});

test('discount can never be applied twice', async () => {
  const id = addOrder();
  assert.equal(await game.applyDiscountToOrder(id, 3), true);
  assert.equal(await game.applyDiscountToOrder(id, 5), false);
  assert.equal(db.orders.get(id).discountRate, 3);
});

// ---- Christmas Eve offer (Santa's gift, 1-10%)
test('christmas offer: on/off, end time and range', () => {
  assert.equal(game.christmasOffer({}).active, false);
  const on = game.christmasOffer({ christmasEnabled: true, christmasMinDiscount: 5, christmasMaxDiscount: 10 });
  assert.deepEqual([on.active, on.minDiscount, on.maxDiscount], [true, 5, 10]);
  const past = game.christmasOffer({ christmasEnabled: true, christmasEndsAt: new Date(Date.now() - 1000) });
  assert.equal(past.active, false);
  const future = game.christmasOffer({ christmasEnabled: true, christmasEndsAt: new Date(Date.now() + 60000) });
  assert.equal(future.active, true);
  const swapped = game.christmasOffer({ christmasEnabled: true, christmasMinDiscount: 9, christmasMaxDiscount: 6 });
  assert.deepEqual([swapped.minDiscount, swapped.maxDiscount], [6, 9]);
  assert.equal(game.christmasOffer({ christmasEnabled: true, christmasMaxDiscount: 40 }).maxDiscount, 10);
  const low = game.christmasOffer({ christmasEnabled: true, christmasMinDiscount: 1, christmasMaxDiscount: 10 });
  assert.deepEqual([low.minDiscount, low.maxDiscount], [1, 10]);
  assert.equal(game.christmasOffer({ christmasEnabled: true }).minDiscount, 1);
});

test('christmas gift is 1-10% for a win and never outside the owner range', () => {
  const x = (turns, max = 10, min = 1) => game.discountFor(turns, max, { theme: 'christmas', minDiscount: min });
  assert.equal(x(6), 10); // perfect game only
  assert.equal(x(7), 8);
  assert.equal(x(8), 6);
  assert.equal(x(9), 5);
  assert.equal(x(10), 4);
  assert.equal(x(11), 3);
  assert.equal(x(12), 3);
  assert.equal(x(13), 2);
  assert.equal(x(14), 1);
  assert.equal(x(15), 0); // better luck next time
  assert.equal(x(40), 0);
  assert.equal(x(14, 10, 5), 5);
  assert.equal(x(40, 10, 5), 0);
  assert.equal(x(6, 8), 8);
  assert.equal(x(14, 10, 7), 7);
  assert.equal(x(6, 99), 10);
  // The everyday game is untouched.
  assert.equal(game.discountFor(6, 5), 5);
  assert.equal(game.discountFor(6, 9), 5);
});

test('christmas offer: festive cards, Santa gift applied to the bill, once', async () => {
  db.settings = { gameEnabled: true, gameMaxDiscount: 5, roundTotal: true, christmasEnabled: true, christmasMinDiscount: 5, christmasMaxDiscount: 10 };
  const id = addOrder();
  const info = await game.getGame(id);
  assert.equal(info.theme, 'christmas');
  assert.equal(info.maxDiscount, 10);
  assert.equal(info.minDiscount, 5);
  const st = await game.startGame(id);
  assert.equal(st.theme, 'christmas');
  const deck = db.sessions.values().next().value.deck;
  for (const k of deck) assert.ok(game.CHRISTMAS_CARDS.includes(k));
  const last = await playPerfectly(id);
  assert.equal(last.outcome, 'won');
  assert.ok(last.state.discountRate >= 5 && last.state.discountRate <= 10);
  assert.equal(last.state.applied, true);
  const o = db.orders.get(id);
  assert.equal(o.discountSource, 'christmas');
  assert.equal(o.discountRate, last.state.discountRate);
  assert.equal(o.discount, Math.round(520 * last.state.discountRate) / 100);
  assert.match(o.statusHistory.at(-1).note, /Santa/);
  // Second game for the same order is refused / returns the same finished one.
  const again = await game.startGame(id);
  assert.equal(again.status, 'won');
});

test('christmas offer runs even when the everyday game is off, and not after it ends', async () => {
  db.settings = { gameEnabled: false, gameMaxDiscount: 5, christmasEnabled: true };
  const id = addOrder();
  assert.equal((await game.getGame(id)).eligible, true);
  db.settings = { gameEnabled: false, gameMaxDiscount: 5, christmasEnabled: true, christmasEndsAt: new Date(Date.now() - 1) };
  const info = await game.getGame(id);
  assert.equal(info.enabled, false);
  assert.equal(info.eligible, false);
  await assert.rejects(game.startGame(id), /not available/);
});

test('a classic game started before the offer keeps the classic 1-5% rules', async () => {
  const id = addOrder();
  await game.startGame(id);
  db.settings = { ...db.settings, christmasEnabled: true };
  const last = await playPerfectly(id);
  assert.equal(last.state.theme, 'classic');
  assert.ok(last.state.discountRate <= 5);
  assert.equal(db.orders.get(id).discountSource, 'game');
});

test('new year offer: party cards, New Year gift on the bill, same turns table', async () => {
  db.settings = { gameEnabled: true, gameMaxDiscount: 5, roundTotal: true, newYearEnabled: true, newYearMinDiscount: 1, newYearMaxDiscount: 10 };
  const id = addOrder();
  const info = await game.getGame(id);
  assert.equal(info.theme, 'newyear');
  assert.equal(info.maxDiscount, 10);
  assert.equal(info.newYear.active, true);
  const st = await game.startGame(id);
  assert.equal(st.theme, 'newyear');
  const deck = db.sessions.values().next().value.deck;
  for (const k of deck) assert.ok(game.NEWYEAR_CARDS.includes(k));
  const last = await playPerfectly(id);
  assert.equal(last.outcome, 'won');
  assert.ok(last.state.discountRate >= 1 && last.state.discountRate <= 10);
  assert.equal(last.state.discountRate, game.discountFor(last.state.turns, 10, { theme: 'christmas', minDiscount: 1 })); // Santa's table
  const o = db.orders.get(id);
  assert.equal(o.discountSource, 'newyear');
  assert.match(o.statusHistory.at(-1).note, /New Year 2027/);
  assert.equal(game.discountFor(15, 10, { theme: 'newyear', minDiscount: 1 }), 0);
  assert.equal(game.discountFor(7, 10, { theme: 'newyear', minDiscount: 1 }), 8);
});

test('new year offer wins over christmas when both are on, and stops at its end time', async () => {
  db.settings = { gameEnabled: false, christmasEnabled: true, newYearEnabled: true, newYearMaxDiscount: 8 };
  assert.equal(game.festiveOffer(db.settings).theme, 'newyear');
  assert.equal(game.festiveOffer(db.settings).maxDiscount, 8);
  db.settings = { gameEnabled: false, christmasEnabled: true, newYearEnabled: true, newYearEndsAt: new Date(Date.now() - 1) };
  assert.equal(game.festiveOffer(db.settings).theme, 'christmas');
  db.settings = { gameEnabled: false, newYearEnabled: true, newYearEndsAt: new Date(Date.now() - 1) };
  const id = addOrder();
  assert.equal((await game.getGame(id)).enabled, false);
});
