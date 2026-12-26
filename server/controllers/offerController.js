'use strict';
/**
 * Offers through the WhatsApp Business Cloud API (owner only): send the approved marketing
 * template (e.g. krishna_merry) to past customers in small batches, never twice to the same
 * customer for the same template, never to customers who stopped offers.
 */
const { Settings, OfferSend } = require('../models');
const wa = require('../services/whatsappService');
const ApiError = require('../utils/ApiError');

const campaignOf = (m) => `${m.templateName}:${m.templateLang}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = Number(process.env.OFFER_SEND_GAP_MS ?? 300); // pause between messages
const STALE_MS = 10 * 60 * 1000; // a "sending" row older than this was cut off (server restart)

// Errors that will fail for every customer: stop the batch instead of trying the rest.
const STOP_CODES = new Set([190, 10, 200, 100, 130429, 131031, 131042, 132000, 132001, 132005, 132007, 132012, 132015, 132016, 133010]);

let busy = false; // one batch at a time (two open tabs must not send twice)

async function restaurantOf() {
  const s = await Settings.get();
  return { name: s.restaurantName, phone: s.phone };
}

function view(c, s, rows) {
  const m = c.marketing;
  const sends = {};
  for (const r of rows) sends[r.phone] = { status: r.status, at: r.sentAt || r.updatedAt, error: r.error || '' };
  return {
    ready: !!c.token && !!c.phoneNumberId,
    wabaSet: !!c.wabaId,
    marketing: m,
    campaign: campaignOf(m),
    sends,
    optOut: (s && s.marketingOptOut) || [],
    valueOptions: ['name', 'restaurant', 'phone', 'menuLink'].map((k) => ({ value: k, label: wa.VALUE_LABELS[k] })),
  };
}

exports.status = async (_req, res) => {
  const c = await wa.loadConfig();
  const s = await Settings.get();
  const rows = await OfferSend.find({ campaign: campaignOf(c.marketing) }).lean();
  res.json({ success: true, data: view(c, s, rows) });
};

exports.check = async (_req, res) => {
  res.json({ success: true, data: await wa.checkMarketing(await wa.loadConfig()) });
};

/** Sends the offer to one number the owner types (their own), not recorded as a customer send. */
exports.test = async (req, res) => {
  const c = await wa.loadConfig();
  if (!c.token || !c.phoneNumberId) throw ApiError.badRequest('Set up the WhatsApp Business API in Settings first (token and Phone number ID)');
  const phone91 = wa.normalizeIndianMobile(req.body.phone);
  if (!phone91) throw ApiError.badRequest('Enter a valid 10-digit Indian mobile number');
  try {
    const r = await wa.sendMarketing({ phone91, name: 'Sir', restaurant: await restaurantOf() }, undefined, c);
    res.json({ success: true, data: { sent: true, messageId: r.messageId, phone: `+${phone91}` } });
  } catch (e) {
    throw ApiError.badRequest(e.message);
  }
};

/**
 * Sends to a small batch of customers (the page sends the list in batches of 10).
 * Each result: sent | failed | skipped (already sent, stopped offers, bad number, being sent).
 */
exports.send = async (req, res) => {
  const c = await wa.loadConfig();
  if (!c.token || !c.phoneNumberId) throw ApiError.badRequest('Set up the WhatsApp Business API in Settings first (token and Phone number ID)');
  if (busy) throw ApiError.conflict('Offers are already being sent from another screen. Wait for it to finish.');
  busy = true;
  try {
    const campaign = campaignOf(c.marketing);
    const s = await Settings.get();
    const optOut = new Set(s.marketingOptOut || []);
    const restaurant = { name: s.restaurantName, phone: s.phone };
    const results = [];
    let stopped = null;
    const seen = new Set();
    for (const cust of req.body.customers) {
      const phone = wa.normalizeIndianMobile(cust.phone);
      const base = { phone: phone || String(cust.phone), name: cust.name || '' };
      if (stopped) { results.push({ ...base, result: 'skipped', reason: 'Stopped' }); continue; }
      if (!phone) { results.push({ ...base, result: 'skipped', reason: 'Not a valid Indian mobile' }); continue; }
      if (seen.has(phone)) continue;
      seen.add(phone);
      if (optOut.has(phone)) { results.push({ ...base, result: 'skipped', reason: 'Stopped offers' }); continue; }

      // Claim this customer for this template, atomically, so nobody gets the same offer twice.
      const blocked = req.body.resend ? ['sending'] : ['sending', 'sent'];
      let row;
      try {
        row = await OfferSend.findOneAndUpdate(
          { campaign, phone, $or: [{ status: { $nin: blocked } }, { status: 'sending', updatedAt: { $lt: new Date(Date.now() - STALE_MS) } }] },
          { $set: { status: 'sending', name: base.name, error: '', code: null } },
          { upsert: true, new: true }
        );
      } catch (e) {
        if (e && e.code === 11000) { results.push({ ...base, result: 'skipped', reason: 'Already sent' }); continue; }
        throw e;
      }
      if (results.length && GAP_MS) await sleep(GAP_MS);
      try {
        const r = await wa.sendMarketing({ phone91: phone, name: base.name, restaurant }, undefined, c);
        await OfferSend.updateOne({ _id: row._id }, { $set: { status: 'sent', messageId: r.messageId || '', sentAt: new Date() } });
        results.push({ ...base, result: 'sent', messageId: r.messageId });
      } catch (e) {
        const error = String(e.message || 'Send failed').replace(/^WhatsApp API: /, '');
        await OfferSend.updateOne({ _id: row._id }, { $set: { status: 'failed', error, code: e.metaCode || null } });
        if (e.metaCode === 131050) await Settings.updateOne({ key: 'restaurant' }, { $addToSet: { marketingOptOut: phone } });
        results.push({ ...base, result: 'failed', reason: error, code: e.metaCode || null });
        if (STOP_CODES.has(e.metaCode) || !e.metaCode) stopped = error;
      }
    }
    res.json({ success: true, data: { campaign, results, stopped } });
  } finally {
    busy = false;
  }
};

/** Marks a customer as "stopped offers" (replied STOP) or takes the mark off. */
exports.optOut = async (req, res) => {
  const phone = wa.normalizeIndianMobile(req.body.phone);
  if (!phone) throw ApiError.badRequest('Enter a valid 10-digit Indian mobile number');
  const op = req.body.optedOut ? { $addToSet: { marketingOptOut: phone } } : { $pull: { marketingOptOut: phone } };
  await Settings.get();
  await Settings.updateOne({ key: 'restaurant' }, op);
  const s = await Settings.get();
  res.json({ success: true, data: { optOut: s.marketingOptOut || [] } });
};

exports._reset = () => { busy = false; };
