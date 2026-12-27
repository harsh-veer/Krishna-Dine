'use strict';
const { resolveActiveTable } = require('../services/orderService');
const { Table } = require('../models');
const ApiError = require('../utils/ApiError');
const { getPublicBill } = require('../services/billingService');
const { submitRating } = require('../services/ratingService');
const { isShareToken } = require('../services/whatsappService');
const { isReservedTableNumber } = require('../utils/reservedTables');

/** Customer opens the bill link sent on WhatsApp. The token is long and random, so links cannot be guessed. */
exports.bill = async (req, res) => {
  const data = await getPublicBill(req.params.token);
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  res.json({ success: true, data });
};

/** Customer rates the food from the bill link sent on WhatsApp. */
exports.billFeedback = async (req, res) => {
  if (!isShareToken(req.params.token)) throw ApiError.notFound('Bill not found');
  const order = await submitRating({ billShareToken: req.params.token, invoiceNumber: { $exists: true, $nin: [null, ''] } }, req.body);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { feedback: { rating: order.feedback.rating, comment: order.feedback.comment || '', at: order.feedback.at } } });
};

/** Resolves a QR token into the table a customer is sitting at. */
exports.resolveTable = async (req, res) => {
  const table = await resolveActiveTable(req.params.token);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { id: table._id.toString(), tableNumber: table.tableNumber, label: table.label || '' } });
};

/** Tables a customer can pick from after scanning the shared QR code (active tables only, no tokens). */
exports.listTables = async (req, res) => {
  let tables = await Table.find({ isActive: true }).collation({ locale: 'en', numericOrdering: true }).sort({ tableNumber: 1 });
  // The "Reserved table" QR code only offers tables 1-6.
  if (req.query.reserved === '1' || req.query.reserved === 'true') tables = tables.filter((t) => isReservedTableNumber(t.tableNumber));
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: tables.map((t) => ({ id: t._id.toString(), tableNumber: t.tableNumber, label: t.label || '' })) });
};

/** Customer picked their table: hand back that table's ordering token. */
exports.selectTable = async (req, res) => {
  const id = String(req.body && req.body.tableId);
  if (!/^[a-f0-9]{24}$/i.test(id)) throw ApiError.badRequest('Please choose a table');
  const table = await Table.findById(id);
  if (!table || !table.isActive) throw ApiError.notFound('That table is not available. Please ask the staff.');
  const reserved = req.body.reserved === true;
  if (reserved && !isReservedTableNumber(table.tableNumber)) throw ApiError.badRequest('Reserved guests can choose tables 1 to 6 only.');
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: { token: table.uniqueQrToken, reserved } });
};
