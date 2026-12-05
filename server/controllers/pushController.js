'use strict';
const push = require('../services/pushService');
const ApiError = require('../utils/ApiError');
const fcm = require('../services/fcmService');

const cleanSub = (sub) => {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 2000 ||
      !sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') {
    throw ApiError.badRequest('Invalid push subscription');
  }
  return { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh.slice(0, 200), auth: sub.keys.auth.slice(0, 100) } };
};

exports.key = async (_req, res) => res.json({ success: true, data: { publicKey: await push.publicKey() } });

exports.subscribe = async (req, res) => {
  const sub = cleanSub(req.body);
  await push.subscribe(req.user, sub, { device: req.body.device || req.get('user-agent') });
  res.status(201).json({ success: true, data: { subscribed: true } });
};

exports.unsubscribe = async (req, res) => {
  if (typeof req.body?.endpoint === 'string') await push.unsubscribe(req.body.endpoint);
  res.json({ success: true, data: { subscribed: false } });
};

// Called by the service worker (no login) when the browser rotates the subscription by itself.
exports.renew = async (req, res) => {
  const oldEndpoint = req.body?.oldEndpoint;
  if (typeof oldEndpoint !== 'string' || !oldEndpoint) throw ApiError.badRequest('oldEndpoint required');
  const ok = await push.renew(oldEndpoint, cleanSub(req.body.subscription));
  res.json({ success: true, data: { renewed: ok } });
};

const cleanToken = (t) => {
  if (typeof t !== 'string' || t.length < 20 || t.length > 4096 || /\s/.test(t)) throw ApiError.badRequest('Invalid app token');
  return t;
};

exports.status = async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  const fcmToken = typeof req.body?.fcmToken === 'string' ? req.body.fcmToken : '';
  const data = await push.status(req.user, endpoint).catch(() => ({ byRole: {}, thisDevice: { registered: false } }));
  data.app = await fcm.status(fcmToken);
  res.json({ success: true, data });
};

// ---- Krishna Dine Staff Android app (alarm-clock style alerts through Firebase Cloud Messaging)

// Public Firebase settings for the app (from google-services.json). Not secret.
exports.fcmConfig = async (_req, res) => {
  const problem = fcm.setupProblem();
  if (problem) throw new ApiError(503, `Alarm alerts are not set up on the server yet. ${problem}`, 'FCM_NOT_READY');
  res.json({ success: true, data: fcm.androidConfig() });
};

exports.fcmRegister = async (req, res) => {
  const token = cleanToken(req.body?.token);
  await fcm.register(req.user, { token, device: req.body.device || req.get('user-agent'), appVersion: req.body.appVersion });
  res.status(201).json({ success: true, data: { registered: true, role: req.user.role } });
};

exports.fcmUnregister = async (req, res) => {
  if (typeof req.body?.token === 'string') await fcm.unregister(req.body.token);
  res.json({ success: true, data: { registered: false } });
};

// Called by the app (no login) when Firebase replaced its token; the old token is the proof.
exports.fcmRenew = async (req, res) => {
  const ok = await fcm.renew(cleanToken(req.body?.oldToken), cleanToken(req.body?.token));
  res.json({ success: true, data: { renewed: ok } });
};

// Test alert to this device only (or all of this user's devices when neither is given).
exports.test = async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  const fcmToken = typeof req.body?.fcmToken === 'string' ? req.body.fcmToken : '';
  const mine = { user: req.user._id };
  const opts = fcmToken ? { filter: null, fcmFilter: { token: fcmToken } }
    : endpoint ? { filter: { endpoint }, fcmFilter: null }
    : { filter: mine, fcmFilter: mine };
  const result = await push.sendToStaff(
    { type: 'test', title: '🔔 Test order alert', body: 'Order alerts are working on this phone.', tag: 'test-alert', orderId: `test-${Date.now()}` },
    opts
  );
  res.json({ success: true, data: result });
};
