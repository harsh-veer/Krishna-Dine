'use strict';
const push = require('../services/pushService');
const ApiError = require('../utils/ApiError');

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

exports.status = async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  res.json({ success: true, data: await push.status(req.user, endpoint) });
};

// Test alert to this device only (or all of this user's devices when no endpoint is given).
exports.test = async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  const filter = endpoint ? { endpoint } : { user: req.user._id };
  const result = await push.sendToStaff(
    { type: 'test', title: '🔔 Test order alert', body: 'Background alerts are working on this phone.', tag: 'test-alert' },
    { filter }
  );
  res.json({ success: true, data: result });
};
