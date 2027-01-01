/**
 * Bridge to the "Krishna Dine Staff" Android app.
 *
 * When the staff panels are opened inside that app, it adds `window.KrishnaDineApp`. The app rings
 * like an alarm clock for new orders (looping, alarm volume, over the lock screen) through
 * Firebase Cloud Messaging, so in the app the panels register the phone with the server instead
 * of using browser Web Push, and leave the ringing to the app.
 * In a normal browser none of this runs.
 */
const bridge = () => (typeof window !== 'undefined' && window.KrishnaDineApp) || null;

export const inStaffApp = () => Boolean(bridge());

/** { version, notifications, fullScreen, battery, alarmVolume, ringer, firebase, token, ready } */
export function nativeStatus() {
  try {
    return JSON.parse(bridge()?.status() || '{}');
  } catch {
    return {};
  }
}

/**
 * The phone's sound setting as the staff app sees it: 'silent' (Silent or Do Not Disturb),
 * 'vibrate' or 'ring'. Null in a normal browser, which cannot read it, and in app 1.1 or older.
 */
export function nativeRinger() {
  if (!inStaffApp()) return null;
  const r = nativeStatus().ringer;
  return r === 'silent' || r === 'vibrate' || r === 'ring' ? r : null;
}

export const openNativeSetup = () => bridge()?.openSetup();
export const nativeSignedOut = () => { try { bridge()?.signedOut(); } catch { /* old app */ } };

/** True once this phone is registered for alarm messages; the app then does all the ringing. */
export const appRingsForOrders = () => inStaffApp() && typeof window !== 'undefined' && window.__kdAppAlarm === true;

/**
 * Starts Firebase inside the app with the settings our server hands out and resolves with this
 * phone's FCM token. The app answers with a `kd-native` window event.
 */
export function nativeToken(config, apiBase) {
  const b = bridge();
  if (!b) return Promise.reject(new Error('Not in the staff app'));
  return new Promise((resolve, reject) => {
    const done = (fn, v) => {
      window.removeEventListener('kd-native', onEvent);
      clearTimeout(timer);
      fn(v);
    };
    const onEvent = (e) => {
      const d = e.detail || {};
      if (d.kind !== 'token') return;
      if (d.token) done(resolve, d.token);
      else done(reject, new Error(d.error || 'The app could not connect to Firebase'));
    };
    const timer = setTimeout(() => done(reject, new Error('The app did not answer. Check the internet connection and Google Play services, then reopen the app.')), 30000);
    window.addEventListener('kd-native', onEvent);
    b.init(JSON.stringify(config), apiBase || window.location.origin);
  });
}

/** Saves a downloaded file (CSV, PDF) through the app, since an app web view cannot save blob links. */
export async function saveBlob(blob, filename) {
  const b = bridge();
  if (!b || typeof b.saveFile !== 'function') return false;
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  b.saveFile(filename, blob.type || 'application/octet-stream', dataUrl.slice(dataUrl.indexOf(',') + 1));
  return true;
}
