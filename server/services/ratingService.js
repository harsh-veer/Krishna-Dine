'use strict';
const { Order, Settings } = require('../models');
const wa = require('./whatsappService');
const plain = (d) => (d && typeof d.toObject === 'function' ? d.toObject() : d);
const { alertOwner } = require('./ownerAlertService');
const ApiError = require('../utils/ApiError');
const { emitOrderEvent } = require('../sockets/emitter');
const { dayRange, addDays } = require('../utils/dates');

/**
 * A customer can rate the food once: after the order is served, or as soon as the bill is ready
 * (the bill link sent on WhatsApp has a rating box). Cancelled orders cannot be rated.
 * The new rating is pushed live to the kitchen, waiter and admin screens ("order-rated").
 */
async function submitRating(match, { rating, comment = '' }) {
  const order = await Order.findOneAndUpdate(
    {
      ...match,
      orderStatus: { $ne: 'cancelled' },
      'feedback.rating': { $exists: false },
      $or: [{ orderStatus: 'served' }, { invoiceNumber: { $exists: true, $nin: [null, ''] } }],
    },
    { $set: { feedback: { rating, comment: comment || '', at: new Date() } } },
    { new: true }
  );
  if (!order) {
    const existing = await Order.findOne(match).select('orderStatus feedback invoiceNumber');
    if (!existing || existing.orderStatus === 'cancelled') throw ApiError.notFound('Order not found');
    if (existing.feedback && existing.feedback.rating) throw ApiError.conflict('Thank you, feedback was already received for this order');
    throw ApiError.conflict('You can rate the food once it has been served');
  }
  emitOrderEvent('order-rated', order, { rating: toRating(order) });
  autoReply(order);
  return order;
}

/**
 * Sends the WhatsApp thank-you (good rating) or apology (low rating) for a rated order, once.
 * `kind` lets the owner pick; otherwise it follows the rating (apologyMax stars or fewer = apology).
 * `auto` = called right after the rating; it then never throws and does nothing if not set up.
 */
async function sendRatingReply(orderId, { kind, phone, auto = false } = {}) {
  const order = await Order.findById(orderId);
  if (!order) throw ApiError.notFound('Order not found');
  if (!order.feedback || !order.feedback.rating) throw ApiError.conflict('The customer has not rated this order yet');
  if (order.feedbackReply && order.feedbackReply.at) {
    if (auto) return null;
    throw ApiError.conflict(`A ${order.feedbackReply.kind === 'apology' ? 'sorry' : 'thank-you'} message was already sent for this order`);
  }
  const c = await wa.loadConfig();
  const k = kind || wa.replyKindFor(order.feedback.rating, c);
  if (!c.enabled || !c[k].templateName) {
    if (auto) return null;
    throw ApiError.badRequest(`Set up the WhatsApp Business API and the ${k === 'thanks' ? 'thank-you' : 'apology'} template in Settings first`);
  }
  if (auto && (!c.ratingAuto)) return null;
  const raw = phone !== undefined && String(phone).trim() !== '' ? phone : order.customerPhone;
  const phone91 = wa.normalizeIndianMobile(raw);
  if (!phone91) {
    if (auto) return null;
    throw ApiError.badRequest(raw ? 'Enter a valid 10-digit Indian mobile number' : 'This customer did not give a mobile number');
  }

  // Claim the order first so two taps (or tap + auto) can never send twice.
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, 'feedbackReply.at': { $exists: false } },
    { $set: { feedbackReply: { kind: k, at: new Date(), auto } } },
    { new: true }
  );
  if (!claimed) {
    if (auto) return null;
    throw ApiError.conflict('A message was already sent for this order');
  }
  const s = await Settings.get();
  const restaurant = { name: s.restaurantName, phone: s.phone };
  let r;
  try {
    r = await wa.sendRatingReply({ phone91, restaurant, order: claimed, kind: k }, undefined, c);
  } catch (e) {
    // Not sent: release the claim so the owner can try again, and keep the reason.
    await Order.updateOne({ _id: order._id }, { $set: { feedbackReply: { error: e.message.slice(0, 300) } } });
    alertOwner({ kind: k, ok: false, order: plain(claimed), error: e.message, config: c });
    emitOrderEvent('order-updated', claimed, { reason: 'rating-reply-failed' });
    if (auto) return { sent: false, error: e.message };
    throw ApiError.badRequest(e.message.replace(/^WhatsApp API: /, ''));
  }
  const reply = { kind: k, at: claimed.feedbackReply.at, auto, messageId: r.messageId || '' };
  const set = { feedbackReply: reply };
  if (!order.customerPhone) set.customerPhone = phone91.slice(2);
  await Order.updateOne({ _id: order._id }, { $set: set });
  Object.assign(claimed, set);
  emitOrderEvent('order-updated', claimed, { reason: 'rating-reply' });
  alertOwner({ kind: k, ok: true, order: plain(claimed), config: c });
  return { sent: true, kind: k, phone: `+${phone91}`, feedbackReply: { kind: k, at: reply.at, auto } };
}

function autoReply(order) {
  if (!order || !order.customerPhone) return;
  setImmediate(() => {
    sendRatingReply(order._id, { auto: true }).catch((e) => console.warn(`[whatsapp] rating reply for ${order.orderNumber} failed: ${e.message}`));
  });
}

/** What staff screens show about the reply. */
function replyView(o) {
  const r = o.feedbackReply || {};
  return r.at ? { kind: r.kind, at: r.at, auto: !!r.auto } : r.error ? { error: r.error } : null;
}

function toRating(o) {
  return {
    id: String(o._id),
    orderNumber: o.orderNumber,
    tableNumber: o.tableNumber,
    customerName: o.customerName,
    items: (o.items || []).map((i) => `${i.quantity}× ${i.name}`),
    rating: o.feedback.rating,
    comment: o.feedback.comment || '',
    at: o.feedback.at,
    hasPhone: !!o.customerPhone,
    reply: replyView(o),
  };
}

/**
 * Ratings given in the last `days` IST days (1 = today), newest first. No money is included.
 * `breakdown[n]` = how many customers gave n stars.
 */
async function ratingsForDays(days = 1, limit = 100) {
  const { start, end } = dayRange();
  const from = addDays(start, -(Math.max(1, days) - 1));
  const orders = await Order.find({ 'feedback.rating': { $exists: true }, 'feedback.at': { $gte: from, $lt: end } })
    .sort({ 'feedback.at': -1 })
    .limit(limit)
    .select('orderNumber tableNumber customerName customerPhone items feedback feedbackReply');
  const list = orders.map(toRating);
  const count = list.length;
  const average = count ? Math.round((list.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10 : null;
  const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  list.forEach((r) => { breakdown[r.rating] += 1; });
  return { days, count, average, breakdown, ratings: list };
}

/** Today's ratings for the staff screens. */
const todaysRatings = () => ratingsForDays(1);

module.exports = { submitRating, todaysRatings, ratingsForDays, toRating, sendRatingReply, replyView };
