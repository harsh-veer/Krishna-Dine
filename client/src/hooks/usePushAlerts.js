import { useCallback, useEffect, useState } from 'react';
import { pushApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { API_BASE } from '../services/config';
import { inStaffApp, nativeStatus, nativeToken, openNativeSetup } from '../services/nativeApp';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const isIOS = () => typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
export const isStandalone = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true);

function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const toB64Url = (buf) => {
  if (!buf) return '';
  const s = btoa(String.fromCharCode(...new Uint8Array(buf)));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const swReady = () =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, rej) => setTimeout(() => rej(new Error('The app is still loading. Try again in a few seconds.')), 10000)),
  ]);

/**
 * Makes sure this device has a live push subscription that the server knows about.
 * Re-creates it when it is missing, expired, or was made with an older server key.
 */
/** Server replies carry a readable message; browser push errors get plain words. */
const explain = (e, fallback) => {
  if (e?.response) return errorMessage(e, fallback);
  if (e?.name === 'NotAllowedError') return 'This browser blocked notifications for the site. Allow them in the site settings.';
  if (e?.name === 'AbortError') return 'The phone\'s push service is not reachable. Check the internet connection and that Chrome / Google Play services are up to date.';
  return e?.message || fallback;
};

async function ensureSubscription() {
  const reg = await swReady();
  const { publicKey } = await pushApi.key();
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey && toB64Url(sub.options.applicationServerKey) !== publicKey) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (sub && sub.expirationTime && sub.expirationTime < Date.now() + 60_000) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  await pushApi.subscribe({ ...sub.toJSON(), device: navigator.userAgent });
  return sub;
}

/**
 * Background order alerts via Web Push: they arrive even when the screen is off or another app is open.
 * state: unsupported | ios-install | denied | off | on
 */
function useWebPushAlerts() {
  const initial = () => {
    if (!pushSupported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
    return Notification.permission === 'denied' ? 'denied' : 'off';
  };
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [endpoint, setEndpoint] = useState('');

  // Every time a staff screen opens (and when it comes back to the front), re-check and repair the
  // subscription silently. Permission is already granted, so no tap is needed.
  const sync = useCallback(async () => {
    if (!pushSupported()) return;
    if (Notification.permission !== 'granted') {
      setState(Notification.permission === 'denied' ? 'denied' : 'off');
      return;
    }
    try {
      const sub = await ensureSubscription();
      setEndpoint(sub.endpoint);
      setState('on');
      setError('');
    } catch (e) {
      setState('off');
      setError(explain(e, 'Could not register this phone for alerts'));
    }
  }, []);

  useEffect(() => {
    sync();
    const onVis = () => document.visibilityState === 'visible' && sync();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [sync]);

  const enable = useCallback(async () => {
    if (!pushSupported()) return false;
    setBusy(true);
    setError('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setState(perm === 'denied' ? 'denied' : 'off');
        return false;
      }
      const sub = await ensureSubscription();
      setEndpoint(sub.endpoint);
      setState('on');
      return true;
    } catch (e) {
      setState('off');
      setError(explain(e, 'Could not turn on alerts'));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    const reg = await swReady();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await pushApi.unsubscribe(sub.endpoint).catch(() => {});
      await sub.unsubscribe();
    }
    setEndpoint('');
    setState('off');
  }, []);

  const test = useCallback(() => pushApi.test(endpoint || undefined), [endpoint]);
  const status = useCallback(() => pushApi.status(endpoint || undefined), [endpoint]);

  return { state, busy, error, endpoint, enable, disable, test, status, sync };
}

/**
 * Inside the Krishna Dine Staff Android app: register this phone for alarm messages (FCM).
 * Same shape as the Web Push hook; `endpoint` holds the app's token.
 */
function useAppAlerts() {
  const [state, setState] = useState('off');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [endpoint, setEndpoint] = useState('');

  const sync = useCallback(async () => {
    try {
      const config = await pushApi.fcmConfig();
      const token = await nativeToken(config, API_BASE);
      await pushApi.fcmRegister({ token, device: navigator.userAgent, appVersion: nativeStatus().version || '' });
      window.__kdAppAlarm = true;
      setEndpoint(token);
      setState('on');
      setError('');
      return true;
    } catch (e) {
      window.__kdAppAlarm = false;
      setState('off');
      setError(explain(e, 'Could not connect this phone to order alarms'));
      return false;
    }
  }, []);

  useEffect(() => {
    sync();
    const onVis = () => document.visibilityState === 'visible' && sync();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [sync]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const ok = await sync();
      const n = nativeStatus();
      // Phone permissions (notifications, lock-screen alarm, battery) are set on the app's own screen.
      if (!ok || !n.notifications || !n.fullScreen || !n.battery) openNativeSetup();
      return ok;
    } finally {
      setBusy(false);
    }
  }, [sync]);

  const disable = useCallback(async () => {
    if (endpoint) await pushApi.fcmUnregister(endpoint).catch(() => {});
    window.__kdAppAlarm = false;
    setEndpoint('');
    setState('off');
  }, [endpoint]);

  const test = useCallback(() => pushApi.test(undefined, endpoint || undefined), [endpoint]);
  const status = useCallback(() => pushApi.status(undefined, endpoint || undefined), [endpoint]);

  return { state, busy, error, endpoint, enable, disable, test, status, sync, app: true };
}

/**
 * Background order alerts: Web Push in a browser / installed web app, or alarm messages (FCM)
 * inside the Android staff app. Whether we are in the app never changes while a page is open.
 */
export function usePushAlerts() {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return inStaffApp() ? useAppAlerts() : useWebPushAlerts();
}
