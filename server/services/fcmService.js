'use strict';
/**
 * Firebase Cloud Messaging (FCM) for the Krishna Dine Staff Android app.
 *
 * The app rings like an alarm clock (looping, alarm volume, over the lock screen) when it gets a
 * high-priority FCM data message. This talks to the FCM HTTP v1 API directly, signing the Google
 * OAuth token with `jsonwebtoken` (already a dependency), so no new npm package is needed.
 *
 * Setup (owner, once): two files from the Firebase console, given to the server either as
 * Render "Secret Files" or as environment variables (raw JSON or base64):
 *   - service account key  -> /etc/secrets/firebase-service-account.json  or FIREBASE_SERVICE_ACCOUNT
 *   - google-services.json -> /etc/secrets/google-services.json           or FIREBASE_ANDROID_CONFIG
 * Without them everything else keeps working; the app simply shows "alarm server not set up".
 */
const fs = require('fs');
const jwt = require('jsonwebtoken');

const ANDROID_PACKAGE = process.env.ANDROID_APP_PACKAGE || 'com.krishnadine.staff';
const ROLES = ['admin', 'kitchen', 'waiter'];
let fetchImpl = (...a) => fetch(...a);
let cached = { sa: undefined, android: undefined };
let accessToken = null; // { value, exp }

function readJson(envName, fileEnvName, defaultFile) {
  const candidates = [];
  if (process.env[envName]) candidates.push(['env', process.env[envName]]);
  const file = process.env[fileEnvName] || defaultFile;
  try {
    if (file && fs.existsSync(file)) candidates.push(['file', fs.readFileSync(file, 'utf8')]);
  } catch { /* unreadable */ }
  for (const [, raw] of candidates) {
    const text = String(raw).trim();
    for (const attempt of [text, Buffer.from(text, 'base64').toString('utf8')]) {
      try {
        const obj = JSON.parse(attempt);
        if (obj && typeof obj === 'object') return obj;
      } catch { /* try next */ }
    }
  }
  return null;
}

function serviceAccount() {
  if (cached.sa === undefined) {
    const sa = readJson('FIREBASE_SERVICE_ACCOUNT', 'FIREBASE_SERVICE_ACCOUNT_FILE', '/etc/secrets/firebase-service-account.json');
    cached.sa = sa && sa.client_email && sa.private_key && sa.project_id
      ? { ...sa, private_key: String(sa.private_key).replace(/\\n/g, '\n') }
      : null;
  }
  return cached.sa;
}

/** Public Firebase settings the Android app needs (taken from google-services.json). Not secret. */
function androidConfig() {
  if (cached.android === undefined) {
    const g = readJson('FIREBASE_ANDROID_CONFIG', 'FIREBASE_ANDROID_CONFIG_FILE', '/etc/secrets/google-services.json');
    let out = null;
    if (g && g.project_info && Array.isArray(g.client)) {
      const client = g.client.find((c) => c?.client_info?.android_client_info?.package_name === ANDROID_PACKAGE) || null;
      if (client) {
        out = {
          projectId: g.project_info.project_id,
          senderId: String(g.project_info.project_number || ''),
          appId: client.client_info.mobilesdk_app_id,
          apiKey: client.api_key?.[0]?.current_key || '',
          packageName: ANDROID_PACKAGE,
        };
        if (!out.projectId || !out.senderId || !out.appId || !out.apiKey) out = null;
      }
    }
    cached.android = out;
  }
  return cached.android;
}

/** What is missing, in plain words (shown in the app and the owner's alert sheet). */
function setupProblem() {
  if (!serviceAccount()) return 'The server has no Firebase service account key yet (firebase-service-account.json).';
  const a = androidConfig();
  if (!a) return `The server has no google-services.json with an Android app named ${ANDROID_PACKAGE} yet.`;
  if (a.projectId !== serviceAccount().project_id) return 'google-services.json and the service account key come from different Firebase projects.';
  return '';
}
const configured = () => !setupProblem();

let tokenInFlight = null;
function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (accessToken && accessToken.exp - 120 > now) return Promise.resolve(accessToken.value);
  // Many phones are messaged at once: share one Google sign-in between them.
  if (!tokenInFlight) tokenInFlight = fetchAccessToken().finally(() => { tokenInFlight = null; });
  return tokenInFlight;
}

async function fetchAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  const sa = serviceAccount();
  const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const assertion = jwt.sign(
    { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud },
    sa.private_key,
    { algorithm: 'RS256', expiresIn: 3600 }
  );
  const res = await fetchImpl(aud, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in for FCM failed: ${res.status} ${body.error_description || body.error || ''}`.trim());
  accessToken = { value: body.access_token, exp: now + (Number(body.expires_in) || 3600) };
  return accessToken.value;
}

const stringData = (obj) => Object.fromEntries(
  Object.entries(obj).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, typeof v === 'string' ? v : String(v)])
);

/** Sends one data message. Returns { ok } or { ok:false, gone, error }. */
async function sendToToken(token, data) {
  const sa = serviceAccount();
  const bearer = await getAccessToken();
  const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    // Data-only + HIGH priority: the app's own code runs even when the phone is asleep (Doze),
    // and starts the looping alarm. TTL 10 min: an older new-order alarm is of no use.
    body: JSON.stringify({ message: { token, data: stringData(data), android: { priority: 'HIGH', ttl: '600s' } } }),
  });
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => ({}));
  const err = body.error || {};
  const codes = (err.details || []).map((d) => d.errorCode).filter(Boolean);
  const gone = res.status === 404 || codes.includes('UNREGISTERED') || codes.includes('SENDER_ID_MISMATCH') ||
    (res.status === 400 && /registration token/i.test(err.message || ''));
  if (res.status === 401) accessToken = null;
  return { ok: false, gone, statusCode: res.status, error: `${res.status} ${codes[0] || err.status || ''} ${String(err.message || '').slice(0, 140)}`.trim() };
}

function model() {
  // Required lazily so unit tests can replace the models module.
  return require('../models').FcmDevice;
}

async function register(user, { token, device = '', appVersion = '' }) {
  const FcmDevice = model();
  await FcmDevice.findOneAndUpdate(
    { token },
    {
      token,
      user: user._id,
      role: ROLES.includes(user.role) ? user.role : 'admin',
      device: String(device || '').slice(0, 200),
      appVersion: String(appVersion || '').slice(0, 40),
      failures: 0,
      lastError: '',
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

const unregister = (token) => model().deleteOne({ token });

/** Firebase replaced the app's token by itself. The app proves it owned the old one. */
async function renew(oldToken, token) {
  const FcmDevice = model();
  const old = await FcmDevice.findOne({ token: oldToken });
  if (!old) return false;
  if (oldToken === token) return true;
  await FcmDevice.deleteOne({ token, _id: { $ne: old._id } });
  old.token = token;
  old.failures = 0;
  old.lastError = '';
  await old.save();
  return true;
}

/** Sends `data` (an object, or a function of the device) to every app phone matching roles/filter. Never throws when FCM is not set up. */
async function sendToDevices(data, { roles = ROLES, filter = {} } = {}) {
  if (!configured()) return { devices: 0, sent: 0, errors: [], notConfigured: true };
  const FcmDevice = model();
  const devices = await FcmDevice.find({ role: { $in: roles }, ...filter });
  const results = await Promise.all(devices.map(async (d) => {
    try {
      const r = await sendToToken(d.token, typeof data === 'function' ? data(d) : { ...data, role: d.role });
      if (r.ok) {
        await FcmDevice.updateOne({ _id: d._id }, { $set: { lastSuccessAt: new Date(), failures: 0, lastError: '' } }).catch(() => {});
      } else if (r.gone) {
        await FcmDevice.deleteOne({ _id: d._id }).catch(() => {});
      } else {
        await FcmDevice.updateOne({ _id: d._id }, { $set: { lastError: r.error }, $inc: { failures: 1 } }).catch(() => {});
      }
      return r;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }));
  return { devices: devices.length, sent: results.filter((r) => r.ok).length, errors: results.filter((r) => !r.ok) };
}

async function status(token) {
  const FcmDevice = model();
  const counts = await FcmDevice.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]);
  const byRole = Object.fromEntries(ROLES.map((r) => [r, 0]));
  counts.forEach((c) => { byRole[c._id] = c.n; });
  const mine = token ? await FcmDevice.findOne({ token }).lean() : null;
  return {
    configured: configured(),
    problem: setupProblem(),
    byRole,
    thisDevice: mine
      ? { registered: true, role: mine.role, lastSuccessAt: mine.lastSuccessAt || null, lastError: mine.lastError || '' }
      : { registered: false },
  };
}

module.exports = {
  ANDROID_PACKAGE, androidConfig, serviceAccount, setupProblem, configured,
  register, unregister, renew, sendToDevices, sendToToken, status,
  _setFetch: (f) => { fetchImpl = f; accessToken = null; },
  _reset: () => { cached = { sa: undefined, android: undefined }; accessToken = null; },
};
