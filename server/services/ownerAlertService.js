'use strict';
/**
 * Tells the owner each time the app sends a WhatsApp message to a customer (bill, thank-you,
 * sorry), and when one fails. Two channels, both optional (Settings > WhatsApp bill > Owner alerts):
 *  - a WhatsApp message to the owner's own mobile, from the business number
 *  - a phone notification to the owner's logged-in devices (KD Staff app / installed web app)
 * Every alert is also kept in Settings.ownerAlertLog (last 30). Nothing here ever throws to the
 * caller: an alert problem must never stop or slow the customer's message.
 */
const wa = require('./whatsappService');
const { env } = require('../config/env');

const LABEL = { bill: 'Bill', thanks: 'Thank-you message', apology: 'Sorry message', test: 'Test alert' };
const LOG_SIZE = 30;

function eventText(kind, ok) {
  const what = LABEL[kind] || 'WhatsApp message';
  return ok ? `${what} sent to customer on WhatsApp` : `${what} NOT sent to customer`;
}

/** The owner's own user ids, so the phone notification goes only to the owner's devices. */
async function ownerUserIds() {
  const { User } = require('../models');
  if (!env.ownerEmail) return [];
  const users = await User.find({ email: env.ownerEmail }).select('_id').lean();
  return users.map((u) => u._id);
}

async function pushToOwner({ title, body, order, kind }) {
  const push = require('./pushService');
  const ids = await ownerUserIds();
  if (!ids.length) return { devices: 0, sent: 0, note: 'owner account not found' };
  const id = order && order._id ? String(order._id) : '';
  const r = await push.sendToStaff(
    { type: 'info', title, body, tag: `wa-${id || Date.now()}-${kind}`, url: id ? `/admin/orders/${id}` : '/admin/settings' },
    { roles: ['admin'], filter: { user: { $in: ids } } }
  );
  return { devices: r.devices, sent: r.sent };
}

async function record(entry) {
  const { Settings } = require('../models');
  await Settings.get();
  await Settings.updateOne({ key: 'restaurant' }, { $push: { ownerAlertLog: { $each: [entry], $position: 0, $slice: LOG_SIZE } } });
}

/**
 * kind: 'bill' | 'thanks' | 'apology' | 'test'; ok: did the customer message go out;
 * error: why not. `config` = the already loaded WhatsApp config (saves a read).
 * Returns what happened on each channel (also for the "Send test alert" button).
 */
async function notifyOwner({ kind, ok = true, order = {}, error = '', config, force = false }) {
  const c = config || (await wa.loadConfig());
  const a = c.ownerAlert || wa.ownerAlertConfig();
  if (!force && (!a.enabled || (!ok && !a.failures))) return null;

  const { Settings } = require('../models');
  const s = await Settings.get();
  const restaurant = { name: s.restaurantName, phone: s.phone };
  const event = eventText(kind, ok);
  const values = wa.templateValues({
    restaurant,
    order,
    link: '',
    extra: { event, sentAt: wa.istDateTime(new Date()), error: ok ? '' : String(error || '').replace(/^WhatsApp API: /, '').slice(0, 200) },
  });

  const result = { event, whatsapp: 'off', push: 'off', error: '' };
  // 1) WhatsApp to the owner's own number
  if (!a.phone91) {
    result.whatsapp = 'no number';
  } else if (!c.enabled) {
    result.whatsapp = 'API not set up';
  } else {
    try {
      const r = await wa.sendOwnerAlert({ values }, undefined, c);
      result.whatsapp = 'sent';
      result.messageId = r.messageId || '';
      result.via = r.via;
    } catch (e) {
      result.whatsapp = 'failed';
      result.error = e.message.replace(/^WhatsApp API: /, '').slice(0, 300);
    }
  }
  // 2) Phone notification (no cost, works even when the WhatsApp alert cannot)
  if (a.push || force) {
    try {
      const body = [values.customerPhone, values.bill && `Bill ${values.bill}`, values.total && order.totalAmount ? values.total : '', !ok && values.error].filter(Boolean).join(' · ');
      const r = await pushToOwner({ title: `${ok ? '✅' : '⚠️'} ${event}`, body, order, kind });
      result.push = r.sent ? `sent to ${r.sent} device${r.sent === 1 ? '' : 's'}` : r.devices ? 'failed' : 'no owner device';
    } catch (e) {
      result.push = 'failed';
    }
  }

  await record({
    at: new Date(), event, kind, ok, orderId: order._id ? String(order._id) : '', orderNumber: order.invoiceNumber || order.orderNumber || '',
    customer: values.customerPhone, whatsapp: result.whatsapp, push: result.push, error: result.error,
  }).catch((e) => console.warn('[owner-alert] could not save log:', e.message));
  if (result.whatsapp === 'failed') console.warn(`[owner-alert] WhatsApp alert failed: ${result.error}`);
  return result;
}

/** Fire and forget, after the customer's message is done. */
function alertOwner(args) {
  setImmediate(() => {
    notifyOwner(args).catch((e) => console.warn('[owner-alert] failed:', e.message));
  });
}

module.exports = { notifyOwner, alertOwner, eventText };
