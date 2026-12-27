'use strict';
const { Settings } = require('../models');
const wa = require('../services/whatsappService');
const ApiError = require('../utils/ApiError');
const { env } = require('../config/env');
const { christmasOffer, newYearOffer } = require('../services/gameService');

const pick = (s) => ({
  restaurantName: s.restaurantName,
  brandName: s.brandName,
  address: s.address,
  phone: s.phone,
  serviceChargeEnabled: s.serviceChargeEnabled,
  serviceChargeRate: s.serviceChargeRate,
  roundTotal: s.roundTotal,
  invoiceFooter: s.invoiceFooter,
  upiId: s.upiId,
  gameEnabled: s.gameEnabled !== false,
  gameMaxDiscount: s.gameMaxDiscount || 5,
  christmasEnabled: !!s.christmasEnabled,
  christmasMinDiscount: s.christmasMinDiscount || 1,
  christmasMaxDiscount: s.christmasMaxDiscount || 10,
  christmasEndsAt: s.christmasEndsAt ? new Date(s.christmasEndsAt).toISOString() : null,
  christmasActive: christmasOffer(s).active,
  newYearEnabled: !!s.newYearEnabled,
  newYearMinDiscount: s.newYearMinDiscount || 1,
  newYearMaxDiscount: s.newYearMaxDiscount || 10,
  newYearEndsAt: s.newYearEndsAt ? new Date(s.newYearEndsAt).toISOString() : null,
  newYearActive: newYearOffer(s).active,
});

exports.publicSettings = async (_req, res) => {
  const s = await Settings.get();
  res.json({
    success: true,
    data: { restaurantName: s.restaurantName, brandName: s.brandName, address: s.address, phone: s.phone, serviceChargeRate: s.serviceChargeEnabled ? s.serviceChargeRate : 0, gameEnabled: s.gameEnabled !== false, gameMaxDiscount: s.gameMaxDiscount || 5, christmasOffer: christmasOffer(s), newYearOffer: newYearOffer(s) },
  });
};

exports.get = async (_req, res) => {
  res.json({ success: true, data: pick(await Settings.get()) });
};

exports.update = async (req, res) => {
  const s = await Settings.get();
  Object.assign(s, req.body);
  // Keep the Christmas range the right way round (1-10, lowest first).
  if ((s.christmasMinDiscount || 1) > (s.christmasMaxDiscount || 10)) [s.christmasMinDiscount, s.christmasMaxDiscount] = [s.christmasMaxDiscount, s.christmasMinDiscount];
  if ((s.newYearMinDiscount || 1) > (s.newYearMaxDiscount || 10)) [s.newYearMinDiscount, s.newYearMaxDiscount] = [s.newYearMaxDiscount, s.newYearMinDiscount];
  await s.save();
  res.json({ success: true, data: pick(s) });
};

/* ---------------- WhatsApp Cloud API (owner) ---------------- */

/** What the Settings page shows. Never includes the token itself. */
function waView(s, c) {
  const w = (s && s.whatsapp) || {};
  return {
    mode: c.mode,
    enabled: c.enabled,
    phoneNumberId: c.phoneNumberId,
    wabaId: c.wabaId,
    tokenSet: !!c.token,
    tokenSource: c.tokenSource,
    tokenHint: c.tokenSource === 'settings' ? w.tokenHint || '' : c.tokenSource === 'env' ? 'server' : '',
    templateName: c.template,
    templateLang: c.lang,
    bodyParams: c.bodyParams,
    paramNames: c.paramNames,
    headerParam: c.headerParam,
    urlButtons: c.urlButtons,
    autoSend: c.autoSend,
    thanks: c.thanks,
    apology: c.apology,
    ratingAuto: c.ratingAuto,
    apologyMax: c.apologyMax,
    ownerAlert: (({ phone91, ...a }) => a)(c.ownerAlert),
    ownerAlertLog: ((s && s.ownerAlertLog) || []).slice(0, 15),
    marketing: c.marketing,
    envLocked: c.envLocked,
    apiVersion: c.apiVersion,
    valueOptions: wa.VALUE_KEYS.map((k) => ({ value: k, label: wa.VALUE_LABELS[k] })),
    billLinkBase: `${env.publicMenuUrl}/bill/`,
  };
}

exports.getWhatsApp = async (_req, res) => {
  const s = await Settings.get();
  res.json({ success: true, data: waView(s, await wa.loadConfig()) });
};

exports.updateWhatsApp = async (req, res) => {
  await Settings.get();
  const s = await Settings.findOne({ key: 'restaurant' }).select('+whatsapp.accessToken');
  const b = req.body;
  const w = s.whatsapp || {};
  for (const k of ['mode', 'phoneNumberId', 'wabaId', 'templateName', 'templateLang', 'bodyParams', 'paramNames', 'headerParam', 'urlButtons', 'autoSend', 'thanks', 'apology', 'ratingAuto', 'apologyMax', 'ownerAlert', 'marketing']) {
    if (b[k] !== undefined) w[k] = b[k];
  }
  if (b.clearToken) {
    w.accessToken = '';
    w.tokenHint = '';
  } else if (b.accessToken) {
    w.accessToken = wa.encryptSecret(b.accessToken);
    w.tokenHint = b.accessToken.slice(-4);
  }
  if (w.paramNames && w.paramNames.length && w.bodyParams && w.paramNames.length !== w.bodyParams.length) {
    throw ApiError.badRequest('Each template variable needs a value');
  }
  if (b.ownerAlert && b.ownerAlert.phone) b.ownerAlert.phone = wa.normalizeIndianMobile(b.ownerAlert.phone).slice(2);
  if (b.ownerAlert && b.ownerAlert.enabled && !b.ownerAlert.phone) throw ApiError.badRequest('Enter the mobile number that should get the owner alerts');
  for (const k of ['thanks', 'apology', 'ownerAlert', 'marketing']) {
    const t = b[k];
    if (t && t.paramNames && t.paramNames.length && t.paramNames.length !== (t.bodyParams || []).length) throw ApiError.badRequest('Each template variable needs a value');
  }
  if (b.urlButtons !== undefined) w.buttonParam = 'none'; // the list replaces the old single setting
  w.updatedAt = new Date();
  wa.clearTemplateCache();
  s.whatsapp = w;
  s.markModified('whatsapp');
  await s.save();
  res.json({ success: true, data: waView(s, await wa.loadConfig()) });
};

exports.checkWhatsApp = async (_req, res) => {
  res.json({ success: true, data: await wa.checkSetup(await wa.loadConfig()) });
};

/** Sends the template with a sample bill to a number the owner types, to prove the setup works. */
exports.testWhatsApp = async (req, res) => {
  const c = await wa.loadConfig();
  if (!c.token || !c.phoneNumberId) throw ApiError.badRequest('Add the access token and Phone number ID first');
  const phone91 = wa.normalizeIndianMobile(req.body.phone);
  if (!phone91) throw ApiError.badRequest('Enter a valid 10-digit Indian mobile number');
  const s = await Settings.get();
  const restaurant = { name: s.restaurantName, phone: s.phone };
  const order = {
    customerName: 'Test', invoiceNumber: 'TEST-001', orderNumber: 'TEST-001', tableNumber: '1', totalAmount: 1,
    items: [{ name: 'Test item', quantity: 1 }], paymentStatus: 'paid', paymentMethod: 'cash', billGeneratedAt: new Date(),
  };
  try {
    const r = await wa.sendViaCloud({ phone91, restaurant, order, link: wa.billUrl('test-message-only'), buttonText: 'test-message-only' }, undefined, c);
    res.json({ success: true, data: { sent: true, messageId: r.messageId, phone: `+${phone91}` } });
  } catch (e) {
    throw ApiError.badRequest(e.message);
  }
};

/** Sends a sample owner alert (WhatsApp to the owner's number + phone notification) and says what happened. */
exports.testOwnerAlert = async (_req, res) => {
  const c = await wa.loadConfig();
  if (!c.ownerAlert.phone91) throw ApiError.badRequest('Save the owner alert number first');
  const sample = {
    customerName: 'Test', customerPhone: '9876543210', invoiceNumber: 'TEST-001', orderNumber: 'TEST-001', tableNumber: '1', totalAmount: 450,
    items: [{ name: 'Test item', quantity: 1 }], paymentStatus: 'paid', paymentMethod: 'cash',
  };
  const r = await require('../services/ownerAlertService').notifyOwner({ kind: 'test', ok: true, order: sample, config: c, force: true });
  res.json({ success: true, data: r });
};
