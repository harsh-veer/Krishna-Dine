'use strict';
const { Order } = require('../models');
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
  return order;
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
    .select('orderNumber tableNumber customerName items feedback');
  const list = orders.map(toRating);
  const count = list.length;
  const average = count ? Math.round((list.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10 : null;
  const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  list.forEach((r) => { breakdown[r.rating] += 1; });
  return { days, count, average, breakdown, ratings: list };
}

/** Today's ratings for the staff screens. */
const todaysRatings = () => ratingsForDays(1);

module.exports = { submitRating, todaysRatings, ratingsForDays, toRating };
