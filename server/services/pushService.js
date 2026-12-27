'use strict';
const webpush = require('web-push');
const { Settings, PushSubscription } = require('../models');
const { env } = require('../config/env');
const ApiError = require('../utils/ApiError');
const fcm = require('./fcmService');

const ROLES = ['admin', 'kitchen', 'waiter'];
let ready = null;

/**
 * VAPID subject. Apple's push service (iPhone/iPad) rejects pushes signed with a fake address
 * such as "mailto:x@something.local" (403 BadJwtToken), so we use a real https URL.
 */
function vapidSubject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const site = [env.publicMenuUrl, ...(env.corsOrigins || [])].find((u) => /^https:\/\//.test(u || ''));
  return site || 'https://krishna-dine.vercel.app';
}

/**
 * VAPID keys: taken from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY when set, otherwise generated once
 * and kept in the database, so no extra server setup is needed.
 */
async function init() {
  if (ready) return ready;
  ready = (async () => {
    let pub = process.env.VAPID_PUBLIC_KEY;
    let priv = process.env.VAPID_PRIVATE_KEY;
    if (!pub || !priv) {
      await Settings.get();
      let s = await Settings.findOne({ key: 'restaurant' }).select('+vapidPrivateKey').lean();
      if (!s.vapidPublicKey || !s.vapidPrivateKey) {
        // The settings record was created before alerts existed, so these fields can be missing
        // (not just empty). `$in: ['', null]` matches both; matching only '' left the keys unset.
        const keys = webpush.generateVAPIDKeys();
        await Settings.updateOne(
          { key: 'restaurant', $or: [{ vapidPublicKey: { $in: ['', null] } }, { vapidPrivateKey: { $in: ['', null] } }] },
          { $set: { vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey } }
        );
        s = await Settings.findOne({ key: 'restaurant' }).select('+vapidPrivateKey').lean();
      }
      pub = s && s.vapidPublicKey;
      priv = s && s.vapidPrivateKey;
      if (!pub || !priv) throw new Error('VAPID keys could not be saved in the settings record');
    }
    webpush.setVapidDetails(vapidSubject(), pub, priv);
    return pub;
  })().catch((err) => {
    ready = null;
    console.error('[push] setup failed:', err);
    // A clear message for the phone instead of a bare 500.
    throw new ApiError(503, `Background alerts are not set up on the server: ${err.message}`, 'PUSH_NOT_READY');
  });
  return ready;
}

const publicKey = () => init();

async function subscribe(user, sub, { device = '' } = {}) {
  const key = await init();
  await PushSubscription.findOneAndUpdate(
    { endpoint: sub.endpoint },
    {
      endpoint: sub.endpoint,
      keys: sub.keys,
      user: user._id,
      role: ROLES.includes(user.role) ? user.role : 'admin',
      device: String(device || '').slice(0, 200),
      vapidKey: key,
      failures: 0,
      lastError: '',
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

const unsubscribe = (endpoint) => PushSubscription.deleteOne({ endpoint });

/**
 * The browser replaced its subscription on its own (expiry, key rotation). The service worker
 * cannot sign in, so it proves ownership with the old endpoint, which is a long secret URL.
 */
async function renew(oldEndpoint, sub) {
  const old = await PushSubscription.findOne({ endpoint: oldEndpoint });
  if (!old) return false;
  await PushSubscription.deleteOne({ endpoint: sub.endpoint, _id: { $ne: old._id } });
  old.endpoint = sub.endpoint;
  old.keys = sub.keys;
  old.failures = 0;
  old.lastError = '';
  await old.save();
  return true;
}

/** Where tapping the notification should take each role. */
function urlFor(role, payload) {
  if (payload.urls && payload.urls[role]) return payload.urls[role];
  return payload.url || (role === 'waiter' ? '/waiter' : role === 'kitchen' ? '/kitchen' : '/admin/orders');
}

/** Sends to one subscription and records the outcome. Gone/invalid subscriptions are removed. */
async function sendOne(s, payload) {
  const body = JSON.stringify({ ...payload, urls: undefined, url: urlFor(s.role, payload), role: s.role });
  try {
    // urgency "high" lets Android wake the phone from Doze straight away; TTL keeps a missed
    // alert for 10 minutes if the phone is briefly offline (older ones are no use to the kitchen).
    await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, { TTL: 600, urgency: 'high' });
    await PushSubscription.updateOne({ _id: s._id }, { $set: { lastSuccessAt: new Date(), failures: 0, lastError: '' } }).catch(() => {});
    return { ok: true };
  } catch (err) {
    const code = err.statusCode || 0;
    const msg = `${code || 'network'} ${String(err.body || err.message || '').slice(0, 160)}`.trim();
    // 404/410: subscription gone. 403/400 BadJwtToken/VapidPkHashMismatch: made with an old key.
    if (code === 404 || code === 410 || code === 403 || (code === 400 && /vapid|jwt/i.test(msg))) {
      await PushSubscription.deleteOne({ _id: s._id }).catch(() => {});
    } else {
      await PushSubscription.updateOne({ _id: s._id }, { $set: { lastError: msg }, $inc: { failures: 1 } }).catch(() => {});
    }
    return { ok: false, statusCode: code, error: msg };
  }
}

async function sendWeb(payload, roles, filter) {
  await init();
  const subs = await PushSubscription.find({ role: { $in: roles }, ...filter });
  const results = await Promise.all(subs.map((s) => sendOne(s, payload)));
  return { devices: subs.length, sent: results.filter((r) => r.ok).length, errors: results.filter((r) => !r.ok) };
}

/** The same alert as an FCM data message for the Android staff app (one per phone, own page). */
const appData = (payload) => (d) => ({
  type: payload.type || 'alert',
  title: payload.title || '',
  body: payload.body || '',
  tag: payload.tag || '',
  orderId: payload.orderId || '',
  repeat: payload.repeat ? '1' : '',
  url: urlFor(d.role, payload),
  role: d.role,
  sentAt: String(Date.now()),
});

/**
 * Sends an alert to staff phones: browsers / installed web app (Web Push) and the Android staff
 * app (FCM). `filter` narrows Web Push, `fcmFilter` narrows the app; null skips that channel.
 * By default the app gets the same filter unless it names a browser endpoint.
 */
async function sendToStaff(payload, { roles = ROLES, filter = {}, fcmFilter } = {}) {
  const appFilter = fcmFilter !== undefined ? fcmFilter : (filter && filter.endpoint ? null : filter);
  const empty = { devices: 0, sent: 0, errors: [] };
  const [web, app] = await Promise.all([
    filter === null ? Promise.resolve(empty) : sendWeb(payload, roles, filter).catch((err) => ({ ...empty, failed: err })),
    appFilter === null ? Promise.resolve(empty) : fcm.sendToDevices(appData(payload), { roles, filter: appFilter }).catch((err) => ({ ...empty, errors: [{ ok: false, error: err.message }] })),
  ]);
  // Web Push not set up and no app phone reached either: report the readable setup error.
  if (web.failed && !app.devices) throw web.failed;
  return {
    devices: web.devices + app.devices,
    sent: web.sent + app.sent,
    errors: [...web.errors, ...app.errors],
    web: { devices: web.devices, sent: web.sent },
    app: { devices: app.devices, sent: app.sent, notConfigured: Boolean(app.notConfigured) },
  };
}

// Repeat the alert while nobody has accepted the order, so a locked phone keeps ringing
// (each repeat plays the phone's notification sound again). PUSH_REPEAT_SECONDS=0 turns it off.
const REPEAT_SECONDS = Number(process.env.PUSH_REPEAT_SECONDS ?? 30);
const REPEAT_COUNT = Number(process.env.PUSH_REPEAT_COUNT ?? 6);

function newOrderPayload(order, attempt) {
  const count = order.items.reduce((n, i) => n + i.quantity, 0);
  const id = order._id.toString();
  return {
    type: 'new-order',
    title: `${attempt ? '🔔 Still waiting' : '🔔 New order'} · Table ${order.tableNumber}${order.reserved ? ' · Reserved' : ''}`,
    body: `${count} item${count === 1 ? '' : 's'} · ${order.customerName || 'Guest'}${order.orderNumber ? ` · #${order.orderNumber}` : ''}${attempt ? ' · not accepted yet' : ''}`,
    tag: `order-${id}`,
    orderId: id,
    urls: { admin: `/admin/orders/${id}`, kitchen: '/kitchen', waiter: `/waiter/orders/${id}` },
  };
}

/** Fire and forget: a push failure must never break order placement. */
function notifyNewOrder(order, { stillPending } = {}) {
  sendToStaff(newOrderPayload(order, 0)).catch((err) => console.warn('[push] new-order alert failed:', err.message));
  if (!(REPEAT_SECONDS > 0 && REPEAT_COUNT > 0)) return;
  const check = stillPending || (async () => {
    const { Order } = require('../models');
    const o = await Order.findById(order._id).select('orderStatus').lean();
    return Boolean(o && o.orderStatus === 'pending');
  });
  let attempt = 0;
  const again = async () => {
    attempt += 1;
    try {
      if (!(await check())) return;
      await sendToStaff({ ...newOrderPayload(order, attempt), repeat: true });
    } catch (err) {
      console.warn('[push] repeat alert failed:', err.message);
    }
    if (attempt < REPEAT_COUNT) setTimeout(again, REPEAT_SECONDS * 1000).unref?.();
  };
  setTimeout(again, REPEAT_SECONDS * 1000).unref?.();
}

/**
 * Someone accepted (or cancelled) the order: stop the looping alarm on every Android app phone.
 * Fire and forget.
 */
function notifyOrderHandled(order) {
  fcm.sendToDevices({ type: 'order-handled', orderId: order._id.toString(), status: order.orderStatus || '' })
    .catch((err) => console.warn('[push] order-handled message failed:', err.message));
}

async function status(user, endpoint) {
  const counts = await PushSubscription.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]);
  const byRole = Object.fromEntries(ROLES.map((r) => [r, 0]));
  counts.forEach((c) => { byRole[c._id] = c.n; });
  const mine = endpoint ? await PushSubscription.findOne({ endpoint }).lean() : null;
  return {
    byRole,
    thisDevice: mine
      ? { registered: true, role: mine.role, lastSuccessAt: mine.lastSuccessAt || null, lastError: mine.lastError || '', failures: mine.failures || 0 }
      : { registered: false },
  };
}

module.exports = { ROLES, publicKey, subscribe, unsubscribe, renew, sendToStaff, sendOne, notifyNewOrder, notifyOrderHandled, status, vapidSubject };
