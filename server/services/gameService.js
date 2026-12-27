'use strict';
/**
 * "Match the dishes": a 12-card memory game the customer can play once per order, after ordering.
 * Finishing it inside the time limit wins a bill discount of 1% to 5% (fewer turns = more off),
 * never more than the owner's maximum and never more than 5%.
 *
 * Christmas Eve offer: while the owner has it on, the same game is dealt with festive cards and a win
 * is "Santa's gift" of 1% to 10% off (owner sets the range). Same one-game-per-order and anti-cheat rules.
 *
 * New Year 2027 offer: the same, with New Year party cards and a "New Year gift" of 1% to 10% (same
 * turns table as Santa's gift). If the owner has both festive offers on, the New Year offer wins.
 *
 * Anti-cheat: the shuffled layout stays on the server. The phone only sends "flip card N" and gets
 * that one card back, the server counts turns and time, and only the server writes the discount.
 */
const crypto = require('crypto');
const { Order, Settings, GameSession, Payment } = require('../models');
const ApiError = require('../utils/ApiError');
const { computeTotals, MAX_DISCOUNT_RATE } = require('./pricingService');
const { emitOrderEvent } = require('../sockets/emitter');

const DISHES = ['samosa', 'dosa', 'paneer', 'jalebi', 'lassi', 'chai', 'thali', 'gulabjamun'];
const CHRISTMAS_CARDS = ['santa', 'tree', 'gift', 'star', 'bell', 'snowman', 'reindeer', 'cookie'];
const NEWYEAR_CARDS = ['fireworks', 'sparkler', 'balloon', 'popper', 'confetti', 'cake', 'clock', 'partyface'];
const FESTIVE_THEMES = ['christmas', 'newyear'];
const NORMAL_MAX = 5; // everyday game ceiling
const PAIRS = 6;
const CARD_COUNT = PAIRS * 2;
const TIME_LIMIT_MS = 75 * 1000;
const GRACE_MS = 3000; // network delay allowance on the last tap

// Turns needed to finish -> percent off (before the owner's maximum is applied).
const TIERS = [
  { maxTurns: 8, rate: 5 },
  { maxTurns: 10, rate: 4 },
  { maxTurns: 12, rate: 3 },
  { maxTurns: 15, rate: 2 },
  { maxTurns: Infinity, rate: 1 },
];
// Christmas offer: Santa's gift for a win, before the owner's 1-10% range is applied.
// 6 pairs, so 6 turns is the fewest possible. More than 14 turns: no gift ("Better luck next time").
const CHRISTMAS_TIERS = [
  { maxTurns: 6, rate: 10 }, // a perfect game only
  { maxTurns: 7, rate: 8 },
  { maxTurns: 8, rate: 6 },
  { maxTurns: 9, rate: 5 },
  { maxTurns: 10, rate: 4 },
  { maxTurns: 12, rate: 3 },
  { maxTurns: 13, rate: 2 },
  { maxTurns: 14, rate: 1 },
  { maxTurns: Infinity, rate: 0 },
];

function clampMax(max, ceiling = NORMAL_MAX) {
  const n = Math.round(Number(max));
  if (!Number.isFinite(n)) return ceiling;
  return Math.min(Math.max(n, 1), ceiling);
}

function discountFor(turns, maxDiscount, { theme = 'classic', minDiscount = 0 } = {}) {
  if (FESTIVE_THEMES.includes(theme)) {
    const max = clampMax(maxDiscount, MAX_DISCOUNT_RATE);
    const min = Math.min(clampMax(minDiscount || 1, MAX_DISCOUNT_RATE), max);
    const tier = CHRISTMAS_TIERS.find((t) => turns <= t.maxTurns);
    if (!tier.rate) return 0; // finished, but too many turns: no gift
    return Math.min(Math.max(tier.rate, min), max);
  }
  const tier = TIERS.find((t) => turns <= t.maxTurns);
  return Math.min(tier.rate, clampMax(maxDiscount));
}

/** Is the owner's Christmas offer running right now? (On, and its end time not yet passed.) */
function christmasOffer(settings, now = Date.now()) {
  const s = settings || {};
  const endsAt = s.christmasEndsAt ? new Date(s.christmasEndsAt) : null;
  const ended = !!endsAt && !Number.isNaN(endsAt.getTime()) && now >= endsAt.getTime();
  let min = clampMax(s.christmasMinDiscount || 1, MAX_DISCOUNT_RATE);
  let max = clampMax(s.christmasMaxDiscount || 10, MAX_DISCOUNT_RATE);
  if (min > max) [min, max] = [max, min];
  return { active: !!s.christmasEnabled && !ended, minDiscount: min, maxDiscount: max, endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt.toISOString() : null };
}

/** Is the owner's New Year 2027 offer running right now? (On, and its end time not yet passed.) */
function newYearOffer(settings, now = Date.now()) {
  const s = settings || {};
  const endsAt = s.newYearEndsAt ? new Date(s.newYearEndsAt) : null;
  const ended = !!endsAt && !Number.isNaN(endsAt.getTime()) && now >= endsAt.getTime();
  let min = clampMax(s.newYearMinDiscount || 1, MAX_DISCOUNT_RATE);
  let max = clampMax(s.newYearMaxDiscount || 10, MAX_DISCOUNT_RATE);
  if (min > max) [min, max] = [max, min];
  return { active: !!s.newYearEnabled && !ended, minDiscount: min, maxDiscount: max, endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt.toISOString() : null };
}

/** The festive offer customers get right now: New Year first, then Christmas, else none (theme 'classic'). */
function festiveOffer(settings, now = Date.now()) {
  const ny = newYearOffer(settings, now);
  if (ny.active) return { ...ny, theme: 'newyear', cards: NEWYEAR_CARDS };
  const xmas = christmasOffer(settings, now);
  if (xmas.active) return { ...xmas, theme: 'christmas', cards: CHRISTMAS_CARDS };
  return { active: false, theme: 'classic', cards: DISHES, minDiscount: 0, maxDiscount: 0, endsAt: null };
}

const themeOf = (t) => (FESTIVE_THEMES.includes(t) ? t : 'classic');
const sourceFor = (theme) => (FESTIVE_THEMES.includes(theme) ? theme : 'game');
const historyNote = (source, rate) => ({
  christmas: `Santa's Christmas gift: won ${rate}% off in the game`,
  newyear: `New Year 2027 gift: won ${rate}% off in the game`,
}[source] || `Won ${rate}% discount in the game`);

function newDeck(randomInt = crypto.randomInt, cards = DISHES) {
  const pool = [...cards];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const deck = [...pool.slice(0, PAIRS), ...pool.slice(0, PAIRS)];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const deadline = (s) => new Date(s.startedAt).getTime() + TIME_LIMIT_MS;
const isExpired = (s, now) => s.status === 'playing' && now > deadline(s) + GRACE_MS;

/**
 * Pure game step. Returns the next state, the cards to show, and the outcome:
 * "open" (first card of a turn), "match", "miss", "won" or "lost" (time ran out).
 */
function applyFlip(state, deck, index, now = Date.now()) {
  if (state.status !== 'playing') throw ApiError.conflict('This game is already over');
  if (!Number.isInteger(index) || index < 0 || index >= deck.length) throw ApiError.badRequest('Pick a card');
  if (isExpired(state, now)) {
    return { next: { ...state, status: 'lost', open: null, endedAt: new Date(now) }, reveal: [], outcome: 'lost' };
  }
  const matched = state.matched || [];
  if (matched.includes(index)) throw ApiError.conflict('That card is already matched');
  if (state.open === index) throw ApiError.conflict('That card is already open');

  const flips = state.flips + 1;
  if (state.open === null || state.open === undefined) {
    return { next: { ...state, open: index, flips }, reveal: [{ index, key: deck[index] }], outcome: 'open' };
  }

  const first = state.open;
  const turns = state.turns + 1;
  const reveal = [{ index: first, key: deck[first] }, { index, key: deck[index] }];
  if (deck[first] !== deck[index]) {
    return { next: { ...state, open: null, flips, turns }, reveal, outcome: 'miss' };
  }
  const nextMatched = [...matched, first, index];
  if (nextMatched.length < deck.length) {
    return { next: { ...state, open: null, flips, turns, matched: nextMatched }, reveal, outcome: 'match' };
  }
  return {
    next: { ...state, open: null, flips, turns, matched: nextMatched, status: 'won', discountRate: discountFor(turns, state.maxDiscount, { theme: state.theme, minDiscount: state.minDiscount }), endedAt: new Date(now) },
    reveal,
    outcome: 'won',
  };
}

/** What the customer's phone may see: matched cards, the open card, the clock and the result. */
function publicState(session, deck, now = Date.now()) {
  const matched = new Set(session.matched || []);
  const over = session.status !== 'playing';
  // While playing only matched cards are face up; once the game is over the whole layout is shown.
  const cards = Array.from({ length: CARD_COUNT }, (_, i) => (over || matched.has(i) ? deck[i] : null));
  return {
    status: session.status,
    cards,
    open: session.open !== null && session.open !== undefined ? { index: session.open, key: deck[session.open] } : null,
    turns: session.turns,
    pairs: PAIRS,
    timeLimitMs: TIME_LIMIT_MS,
    endsAt: new Date(deadline(session)).toISOString(),
    serverNow: new Date(now).toISOString(),
    theme: themeOf(session.theme),
    minDiscount: session.minDiscount || 0,
    maxDiscount: session.maxDiscount,
    discountRate: session.discountRate || 0,
    applied: !!session.applied,
  };
}

/** Why an order can or cannot start a game. */
function eligibility(order, settings) {
  if (settings.gameEnabled === false && !festiveOffer(settings).active) return { eligible: false, reason: 'disabled' };
  if (!order) return { eligible: false, reason: 'not-found' };
  if (order.orderStatus === 'cancelled') return { eligible: false, reason: 'cancelled' };
  if (order.paymentStatus === 'paid' || order.isClosed) return { eligible: false, reason: 'settled' };
  if (order.invoiceNumber) return { eligible: false, reason: 'billed' };
  if ((order.discountRate || 0) > 0) return { eligible: false, reason: 'has-discount' };
  return { eligible: true, reason: null };
}

async function loadSession(orderId) {
  return GameSession.findOne({ order: orderId }).select('+deck');
}

/** Ends a game whose clock ran out (atomic, so a late flip cannot win it back). */
async function expireIfNeeded(session, now = Date.now()) {
  if (!isExpired(session, now)) return session;
  const updated = await GameSession.findOneAndUpdate(
    { _id: session._id, status: 'playing' },
    { $set: { status: 'lost', open: null, endedAt: new Date(now) } },
    { new: true }
  ).select('+deck');
  return updated || loadSession(session.order);
}

/**
 * Writes the won discount onto the order and recomputes its totals. Only while the order is unpaid,
 * open, not cancelled and has no discount yet. If staff already generated the bill, the bill
 * totals change the same way an order edit changes them, and any pending UPI attempt is voided.
 */
async function applyDiscountToOrder(orderId, rate, source = 'game') {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const order = await Order.findById(orderId);
    if (!order || order.orderStatus === 'cancelled' || order.paymentStatus === 'paid' || order.isClosed) return false;
    if ((order.discountRate || 0) > 0) return false;
    const settings = await Settings.get();
    const totals = computeTotals(
      order.items.map((i) => ({ menuItem: i.menuItem, name: i.name, price: i.price, quantity: i.quantity, isVegetarian: i.isVegetarian, notes: i.notes })),
      { serviceChargeRate: order.serviceChargeRate, roundTotal: settings.roundTotal, discountRate: rate }
    );
    Object.assign(order, totals);
    order.discountSource = sourceFor(source);
    if (order.invoiceNumber) order.billGeneratedAt = new Date();
    order.statusHistory.push({ status: order.orderStatus, at: new Date(), byName: 'Customer', note: historyNote(sourceFor(source), rate) });
    try {
      await order.save();
    } catch (err) {
      if (err && err.name === 'VersionError') continue; // staff changed the order at the same moment: retry
      throw err;
    }
    await Payment.updateMany({ order: order._id, paymentStatus: 'pending' }, { $set: { paymentStatus: 'failed', note: 'Game discount applied, amount changed' } });
    emitOrderEvent('order-updated', order, { reason: 'game-discount' });
    return true;
  }
  return false;
}

/** Game card for the order page: is the game on, can this order play, and the game so far. */
async function getGame(orderId) {
  const [order, settings] = await Promise.all([Order.findById(orderId), Settings.get()]);
  if (!order) throw ApiError.notFound('Order not found');
  let session = await loadSession(order._id);
  if (session) session = await expireIfNeeded(session);
  const { eligible, reason } = eligibility(order, settings);
  const offer = festiveOffer(settings);
  return {
    enabled: settings.gameEnabled !== false || offer.active,
    theme: offer.theme,
    christmas: christmasOffer(settings),
    newYear: newYearOffer(settings),
    maxDiscount: offer.active ? offer.maxDiscount : clampMax(settings.gameMaxDiscount),
    minDiscount: offer.active ? offer.minDiscount : 1,
    timeLimitSec: TIME_LIMIT_MS / 1000,
    eligible: !session && eligible,
    reason: session ? 'played' : reason,
    game: session ? publicState(session, session.deck) : null,
  };
}

/** Starts the one game this order gets (or returns the game already started, e.g. after a refresh). */
async function startGame(orderId) {
  const [order, settings] = await Promise.all([Order.findById(orderId), Settings.get()]);
  if (!order) throw ApiError.notFound('Order not found');
  const existing = await loadSession(order._id);
  if (existing) {
    const s = await expireIfNeeded(existing);
    return publicState(s, s.deck);
  }
  const { eligible, reason } = eligibility(order, settings);
  if (!eligible) {
    const msg = {
      disabled: 'The game is not available right now',
      cancelled: 'This order was cancelled',
      settled: 'This order is already paid',
      billed: 'Your bill is already made, so the game is closed for this order',
      'has-discount': 'This order already has a discount',
    }[reason] || 'The game is not available for this order';
    throw ApiError.conflict(msg, { reason });
  }
  try {
    const offer = festiveOffer(settings);
    const session = await GameSession.create({
      order: order._id,
      // The offer in force when the game starts is the one that counts, even if it ends mid-game.
      theme: offer.theme,
      deck: newDeck(crypto.randomInt, offer.cards),
      minDiscount: offer.active ? offer.minDiscount : 0,
      maxDiscount: offer.active ? offer.maxDiscount : clampMax(settings.gameMaxDiscount),
      startedAt: new Date(),
    });
    return publicState(session, session.deck);
  } catch (err) {
    if (err && err.code === 11000) {
      const s = await loadSession(order._id); // two taps on Start raced: return the one that won
      return publicState(s, s.deck);
    }
    throw err;
  }
}

/** One card flip. The write is guarded by the flip count, so two taps cannot both count. */
async function flipCard(orderId, index) {
  let session = await loadSession(orderId);
  if (!session) throw ApiError.conflict('Start the game first');
  session = await expireIfNeeded(session);
  if (session.status !== 'playing') return { state: publicState(session, session.deck), reveal: [], outcome: session.status };

  const now = Date.now();
  const current = { status: session.status, matched: session.matched, open: session.open, turns: session.turns, flips: session.flips, startedAt: session.startedAt, maxDiscount: session.maxDiscount, minDiscount: session.minDiscount || 0, theme: session.theme || 'classic' };
  const { next, reveal, outcome } = applyFlip(current, session.deck, index, now);

  const set = { status: next.status, matched: next.matched, open: next.open, turns: next.turns, flips: next.flips };
  if (next.endedAt) set.endedAt = next.endedAt;
  if (next.status === 'won') set.discountRate = next.discountRate;
  const updated = await GameSession.findOneAndUpdate({ _id: session._id, status: 'playing', flips: session.flips }, { $set: set }, { new: true }).select('+deck');
  if (!updated) throw ApiError.conflict('Too fast! Tap the card again.');

  let final = updated;
  if (updated.status === 'won' && updated.discountRate > 0) {
    const applied = await applyDiscountToOrder(orderId, updated.discountRate, sourceFor(updated.theme));
    if (applied) final = await GameSession.findOneAndUpdate({ _id: updated._id }, { $set: { applied: true } }, { new: true }).select('+deck');
  }
  return { state: publicState(final, final.deck), reveal, outcome };
}

module.exports = {
  DISHES,
  CHRISTMAS_CARDS,
  CHRISTMAS_TIERS,
  christmasOffer,
  NEWYEAR_CARDS,
  newYearOffer,
  festiveOffer,
  PAIRS,
  CARD_COUNT,
  TIME_LIMIT_MS,
  TIERS,
  discountFor,
  newDeck,
  applyFlip,
  publicState,
  eligibility,
  getGame,
  startGame,
  flipCard,
  applyDiscountToOrder,
};
