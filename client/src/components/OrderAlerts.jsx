import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { BellOff, BellRing, CheckCircle2, CircleAlert, MonitorSmartphone, Send, Volume2, X } from 'lucide-react';
import { useChime } from '../hooks/useChime';
import { usePushAlerts, isIOS, isStandalone } from '../hooks/usePushAlerts';
import { createSocket } from '../services/socket';
import { tokenStore, errorMessage } from '../services/api';
import { storage } from '../services/storage';
import { Button, Modal } from './ui';
import { keepAlive } from '../services/alarmAudio';
import { nativeStatus, openNativeSetup } from '../services/nativeApp';

const ROLE_LABEL = { admin: 'Owner / admin', kitchen: 'Kitchen', waiter: 'Waiter' };
const RING_EVERY_MS = 10000;
const RING_FOR_MS = 3 * 60 * 1000;

/** Keeps the screen awake while a staff panel is open (Screen Wake Lock API), if the user wants it. */
function useWakeLock() {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [on, setOn] = useState(() => supported && storage.get('kd_keep_awake', false));
  const lock = useRef(null);
  useEffect(() => {
    if (!on || !supported) return undefined;
    let stop = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === 'visible' && !lock.current) {
          lock.current = await navigator.wakeLock.request('screen');
          lock.current.addEventListener('release', () => { lock.current = null; });
          if (stop) lock.current?.release();
        }
      } catch { /* battery saver or not allowed */ }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stop = true;
      document.removeEventListener('visibilitychange', acquire);
      lock.current?.release().catch(() => {});
      lock.current = null;
    };
  }, [on, supported]);
  const toggle = () => setOn((v) => { storage.set('kd_keep_awake', !v); return !v; });
  return { supported, on, toggle };
}

/**
 * "Ring with screen locked": keeps the panel alive in the background (see services/alarmAudio.js).
 * Always on for every panel. Browsers need a tap before audio may start, so it starts on the first
 * tap anywhere and again after any tap if the phone stopped it.
 */
function useScreenOffRinging() {
  const [running, setRunning] = useState(keepAlive.isOn());
  useEffect(() => keepAlive.subscribe(setRunning), []);
  useEffect(() => {
    keepAlive.start();
    const onTap = () => { if (!keepAlive.isOn()) keepAlive.start(); };
    window.addEventListener('pointerdown', onTap, true);
    window.addEventListener('keydown', onTap, true);
    return () => {
      window.removeEventListener('pointerdown', onTap, true);
      window.removeEventListener('keydown', onTap, true);
      keepAlive.stop(); // leaving the panel (sign out)
    };
  }, []);
  return { supported: keepAlive.supported, running };
}

function Row({ ok, title, detail, children }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-cream-200 bg-cream-50 p-3">
      {ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" /> : <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
      <div className="min-w-0 flex-1">
        <div className="font-bold text-brand-950">{title}</div>
        {detail && <div className="text-sm text-brand-900/70">{detail}</div>}
        {children && <div className="mt-2 flex flex-wrap gap-2">{children}</div>}
      </div>
    </div>
  );
}

/**
 * Order alerts for every staff panel (owner, kitchen, waiter):
 *  - a header button showing whether alerts work on this phone, with a setup and test sheet,
 *  - a banner until both sound and background notifications are on,
 *  - with `listen`, rings and pops up on every new order while the panel is open, repeating
 *    until the order is accepted or someone taps "Stop ringing" (the kitchen page does its own).
 */
export default function OrderAlerts({ listen = true, tone = 'dark' }) {
  const chime = useChime();
  const push = usePushAlerts();
  const wake = useWakeLock();
  const locked = useScreenOffRinging();
  const [open, setOpen] = useState(false);
  const [server, setServer] = useState(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [ringing, setRinging] = useState({});
  const [bannerHidden, setBannerHidden] = useState(false);

  const inApp = Boolean(push.app);
  // In the Android staff app the app rings by itself, so no browser sound unlock is needed.
  const soundOk = inApp || (chime.enabled && chime.unlocked);
  const pushOk = push.state === 'on';
  const [phone, setPhone] = useState(() => (inApp ? nativeStatus() : {}));
  useEffect(() => {
    if (!inApp) return undefined;
    const refresh = () => setPhone(nativeStatus());
    refresh();
    // The app tells the page when it comes back from its phone settings screen.
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('kd-native', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('kd-native', refresh);
    };
  }, [inApp, open, push.state]);
  const phoneOk = !inApp || Boolean(phone.notifications && phone.fullScreen && phone.battery);
  const allOk = soundOk && pushOk && phoneOk;
  const needsSetup = !soundOk || !phoneOk || ['off', 'denied', 'ios-install'].includes(push.state);

  // ---- Always on: the first tap anywhere asks for notification permission and registers this phone.
  // (Browsers only show the permission prompt after a tap; once allowed, it re-registers by itself.)
  const asked = useRef(false);
  const { enable: enablePush, state: pushState } = push;
  useEffect(() => {
    if (pushState !== 'off' || asked.current || typeof Notification === 'undefined' || Notification.permission !== 'default') return undefined;
    const onTap = () => {
      if (asked.current) return;
      asked.current = true;
      enablePush();
    };
    window.addEventListener('click', onTap, true);
    window.addEventListener('keydown', onTap, true);
    return () => {
      window.removeEventListener('click', onTap, true);
      window.removeEventListener('keydown', onTap, true);
    };
  }, [pushState, enablePush]);

  // ---- Live new-order alerts while the panel is open
  const { play } = chime;
  useEffect(() => {
    if (!listen) return undefined;
    const socket = createSocket({ token: tokenStore.get() });
    socket.on('new-order', (p) => {
      const o = p?.order;
      if (!o) return;
      play();
      setRinging((r) => ({ ...r, [o.id]: Date.now() }));
      toast.custom(
        (t) => (
          <button type="button" onClick={() => toast.dismiss(t.id)} className="flex items-center gap-3 rounded-2xl bg-brand-900 px-5 py-4 text-left text-cream-50 shadow-lift" data-testid="new-order-toast">
            <BellRing className="h-6 w-6 text-gold-400" />
            <span>
              <span className="block text-lg font-extrabold">New order · Table {o.tableNumber}</span>
              <span className="block text-sm text-cream-200/75">{(o.items || []).reduce((s, i) => s + i.quantity, 0)} items · {o.customerName || 'Guest'}</span>
            </span>
          </button>
        ),
        { duration: 8000, id: `new-${o.id}` }
      );
    });
    // Stop ringing for an order as soon as anyone acts on it.
    ['order-accepted', 'order-preparing', 'order-ready', 'order-served', 'order-cancelled'].forEach((ev) =>
      socket.on(ev, (p) => {
        const id = p?.order?.id;
        if (id) setRinging((r) => { if (!r[id]) return r; const { [id]: _drop, ...rest } = r; return rest; });
      })
    );
    return () => socket.disconnect();
  }, [listen, play]);

  const ringCount = Object.keys(ringing).length;
  useEffect(() => {
    if (!ringCount) return undefined;
    const id = setInterval(() => {
      const now = Date.now();
      setRinging((r) => Object.fromEntries(Object.entries(r).filter(([, at]) => now - at < RING_FOR_MS)));
      play();
    }, RING_EVERY_MS);
    return () => clearInterval(id);
  }, [ringCount, play]);

  // ---- Setup sheet
  const refreshServer = useCallback(() => {
    push.status().then(setServer).catch(() => setServer(null));
  }, [push]);
  useEffect(() => { if (open) refreshServer(); }, [open, refreshServer, push.state]);

  const turnOnAll = async () => {
    if (inApp) {
      const ok = await push.enable();
      if (ok && phoneOk) toast.success('Order alarm is on for this phone');
      else if (!ok) setOpen(true);
      return;
    }
    await chime.unlock();
    if (push.state === 'off') {
      const ok = await push.enable();
      if (ok) toast.success('Order alerts are on for this phone');
      else setOpen(true); // show why it failed
    } else if (push.state !== 'on') {
      setOpen(true);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTestResult('');
    await chime.unlock();
    try {
      if (push.state !== 'on') {
        chime.play();
        setTestResult('Played the in-app sound. Background alerts are not on yet, so nothing will arrive when the app is closed.');
        return;
      }
      const r = await push.test();
      if (inApp && r.sent > 0) {
        setTestResult('Test sent. Within a few seconds this phone should ring like an alarm clock. Lock the screen right away to check it rings there too. Tap "Stop" on the alarm to silence it.');
      } else if (inApp && r.app?.notConfigured) {
        setTestResult('The server is not set up for app alarms yet (Firebase files missing on Render). See the setup steps.');
      } else if (r.sent > 0) {
        setTestResult('Test sent. Within a few seconds you should see a "Test order alert" notification and hear the phone\'s notification sound. Try it again with the screen locked.');
      } else if (r.devices === 0) {
        setTestResult('The server has no alert registration for this phone. Tap "Turn on" again.');
        push.sync();
      } else {
        setTestResult(`The push service refused the alert (${r.errors?.[0]?.error || 'unknown error'}). Tap "Turn on" again.`);
        push.sync();
      }
      refreshServer();
    } catch (e) {
      setTestResult(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  const ios = isIOS();
  const btnTone = tone === 'light'
    ? (allOk ? 'bg-white text-brand-900 border border-cream-200' : 'bg-gold-400 text-brand-950 animate-pulse')
    : (allOk ? 'bg-white/10 text-cream-50 hover:bg-white/15' : 'bg-gold-400 text-brand-950 animate-pulse');

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold ${btnTone}`} data-testid="alerts-button" data-state={allOk ? 'on' : 'off'} data-push={push.state} data-error={push.error} title="Order alerts on this phone">
        {allOk ? <BellRing className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
        <span className="hidden sm:inline">{allOk ? 'Alerts on' : 'Alerts off'}</span>
      </button>

      {ringCount > 0 && (
        <button type="button" onClick={() => setRinging({})} className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-red-600 px-6 py-3 text-base font-extrabold text-white shadow-lift" data-testid="stop-ringing">
          🔔 {ringCount} new order{ringCount === 1 ? '' : 's'} · Stop ringing
        </button>
      )}

      {needsSetup && ringCount === 0 && !bannerHidden && (
        <div className="no-print fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl items-stretch gap-1 rounded-2xl bg-gold-400 text-brand-950 shadow-lift sm:inset-x-auto sm:left-1/2 sm:w-[32rem] sm:-translate-x-1/2" data-testid="alerts-banner">
          <button type="button" onClick={turnOnAll} disabled={push.busy} className="flex flex-1 items-center justify-center gap-2 px-4 py-3 text-base font-extrabold">
            <BellRing className="h-5 w-5 shrink-0" />
            <span>
              {push.state === 'denied' || push.state === 'ios-install' ? 'Order alerts need setup. Tap here' : 'Tap anywhere to start order alerts'}
              <span className="block text-xs font-semibold opacity-80">ऑर्डर की घंटी चालू करने के लिए स्क्रीन पर एक बार दबाएँ</span>
            </span>
          </button>
          <button type="button" onClick={() => setBannerHidden(true)} className="px-3 text-brand-950/70" aria-label="Hide">
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Order alerts on this phone" description="New orders ring here, and show as a phone notification when the app is closed or the screen is locked." size="lg">
        <div className="space-y-3" data-testid="alerts-sheet">
          {inApp && (
            <Row
              ok={phoneOk}
              title="Phone settings for the alarm (Krishna Dine Staff app)"
              detail={phoneOk
                ? 'Done. Notifications allowed, alarm shows over the lock screen, battery unrestricted.'
                : `Needs attention: ${[!phone.notifications && 'allow notifications', !phone.fullScreen && 'allow alarm over lock screen', !phone.battery && 'battery "Unrestricted"'].filter(Boolean).join(', ')}. ऐप की सेटिंग पूरी करें।`}
            >
              <Button size="sm" icon={MonitorSmartphone} onClick={() => openNativeSetup()} data-testid="app-setup">Open phone settings</Button>
            </Row>
          )}
          {inApp && (phone.ringer === 'silent' || phone.ringer === 'vibrate') && (
            <p className="rounded-xl bg-cream-100 px-3 py-2 text-sm text-brand-900/80" data-testid="ringer-note">
              {phone.ringer === 'silent'
                ? 'This phone is on Silent / Do Not Disturb: new orders will show on screen but will not ring or vibrate. फ़ोन साइलेंट पर है, आवाज़ नहीं आएगी।'
                : 'This phone is on Vibrate: new orders will vibrate but not ring. फ़ोन वाइब्रेट पर है।'}
            </p>
          )}

          {!inApp && <Row ok={soundOk} title="Ringing sound in the app" detail={soundOk ? 'On. A loud alarm rings while this screen is open.' : 'Off. Browsers only allow sound after a tap on the screen.'}>
            {!soundOk && <Button size="sm" icon={Volume2} onClick={() => chime.unlock()}>Turn on sound</Button>}
          </Row>}

          <Row
            ok={pushOk}
            title={inApp ? 'Alarm for new orders (rings even when locked)' : 'Alerts when the app is closed or the screen is locked'}
            detail={
              inApp ? (pushOk
                ? 'On. Every new order rings this phone like an alarm clock until someone accepts the order or you tap Stop.'
                : 'Not connected yet. Tap "Turn on". If it still fails, the message below says why.')
              : pushOk ? 'On for this phone. New orders arrive as a notification with the phone\'s notification sound.'
                : push.state === 'denied' ? 'Blocked. Notifications for this site were refused. Allow them in the phone settings (see steps below), then reopen the app.'
                : push.state === 'ios-install' ? 'On iPhone, alerts only work from the installed app: tap Share, then "Add to Home Screen", open Krishna Dine from the home screen and sign in there.'
                : push.state === 'unsupported' ? 'This browser cannot receive background alerts. Use Chrome on Android, or the installed app.'
                : 'Off. Tap "Turn on" and choose Allow.'
            }
          >
            {push.state === 'off' && <Button size="sm" icon={BellRing} loading={push.busy} onClick={push.enable} data-testid="push-enable">Turn on</Button>}
          </Row>
          {push.error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="push-error">{push.error}</p>}

          {locked.supported && (
            <Row
              ok={locked.running}
              title="Ring with the screen locked (Android)"
              detail={
                locked.running
                  ? 'On. Leave this panel open and lock the phone: the alarm tone still rings for new orders. The lock screen shows "Listening for new orders". Uses some battery, so keep the phone on a charger.'
                  : 'Starting… tap anywhere on the screen once.'
              }
            />
          )}

          {wake.supported && (
            <Row ok={wake.on} title="Keep screen on" detail="Useful for the kitchen tablet: the screen never sleeps while this panel is open, so the ringing always plays.">
              <Button size="sm" variant="secondary" onClick={wake.toggle} data-testid="wake-toggle">{wake.on ? 'Let screen sleep' : 'Keep screen on'}</Button>
            </Row>
          )}

          <div className="rounded-2xl border border-brand-200 bg-white p-3">
            <Button icon={Send} loading={testing} onClick={runTest} data-testid="alerts-test">Send a test alert</Button>
            <p className="mt-2 text-sm text-brand-900/70">Tip: tap the test, then lock the screen right away. The notification should still arrive.</p>
            {testResult && <p className="mt-2 rounded-xl bg-cream-100 px-3 py-2 text-sm text-brand-950" data-testid="alerts-test-result">{testResult}</p>}
          </div>

          {server && (
            <div className="rounded-2xl bg-cream-50 p-3 text-sm text-brand-900/80" data-testid="alerts-devices">
              <div className="mb-1 flex items-center gap-2 font-bold text-brand-950"><MonitorSmartphone className="h-4 w-4" /> Phones getting order alerts</div>
              {Object.entries(server.byRole).map(([r, n]) => (
                <span key={r} className="mr-3 inline-block">{ROLE_LABEL[r] || r}: <b>{n}</b></span>
              ))}
              {server.thisDevice?.lastError && <div className="mt-1 text-red-700">Last error for this phone: {server.thisDevice.lastError}</div>}
            </div>
          )}

          {server?.app && (inApp || server.app.configured) && (
            <div className="rounded-2xl bg-cream-50 p-3 text-sm text-brand-900/80" data-testid="alerts-app-devices">
              <div className="mb-1 font-bold text-brand-950">Phones with the Krishna Dine Staff app</div>
              {server.app.configured
                ? Object.entries(server.app.byRole || {}).map(([r, n]) => (
                  <span key={r} className="mr-3 inline-block">{ROLE_LABEL[r] || r}: <b>{n}</b></span>
                ))
                : <span className="text-red-700">{server.app.problem}</span>}
              {server.app.thisDevice?.lastError && <div className="mt-1 text-red-700">Last error for this phone: {server.app.thisDevice.lastError}</div>}
            </div>
          )}

          {!inApp && <details className="rounded-2xl border border-cream-200 p-3 text-sm text-brand-900/80" open={!pushOk}>
            <summary className="cursor-pointer font-bold text-brand-950">If alerts do not ring (Android)</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Install the app: open the site in Chrome, menu ⋮ → "Install app" / "Add to Home screen", and use it from the home-screen icon (or the Krishna Dine APK).</li>
              <li>Phone Settings → Apps → Chrome (and Krishna Dine) → Notifications: allowed, and the <b>krishna-dine.vercel.app</b> category set to <b>Sound / Alert / High</b>, not Silent.</li>
              <li>Phone Settings → Apps → Chrome (and Krishna Dine) → Battery: <b>Unrestricted</b> / "No restrictions". On Xiaomi, Vivo, Oppo, Realme also turn on <b>Autostart</b> and lock the app in Recent apps.</li>
              <li>Turn off Do Not Disturb and keep the <b>media volume</b> up (the alarm tone uses it) as well as notification volume.</li>
              <li>Louder alerts when the panel is closed: in the same notification category, tap <b>Sound</b> and pick an alarm ringtone. Every new order (and every 30-second repeat until it is accepted) then plays that tone.</li>
              <li>Tap "Send a test alert" above and lock the screen to check.</li>
            </ol>
            <p className="mt-2 font-semibold">हिंदी: ऐप इंस्टॉल करें → नोटिफ़िकेशन Allow करें → बैटरी में "Unrestricted" चुनें → Do Not Disturb बंद रखें → ऊपर "Send a test alert" दबाकर जाँचें।</p>
          </details>}
          {!inApp && <details className="rounded-2xl border border-cream-200 p-3 text-sm text-brand-900/80" open={ios && !pushOk}>
            <summary className="cursor-pointer font-bold text-brand-950">iPhone / iPad</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Needs iOS 16.4 or newer. In Safari tap Share → "Add to Home Screen".</li>
              <li>Open Krishna Dine from the home screen{isStandalone() ? ' (you are in it now)' : ''}, sign in, and tap "Turn on" above.</li>
              <li>Settings → Notifications → Krishna Dine: Allow, Sounds on. Focus/Silent mode will mute it.</li>
            </ol>
          </details>}
          {inApp ? (
            <p className="text-xs text-brand-900/60">The alarm uses the phone's <b>alarm volume</b> and follows the phone's sound setting: on <b>Silent</b> or Do Not Disturb it does not ring, on <b>Vibrate</b> it only vibrates. On Xiaomi, Vivo, Oppo and Realme also turn on Autostart for Krishna Dine Staff (Open phone settings above shows how). अलार्म की आवाज़ फ़ोन के अलार्म वॉल्यूम से आती है। फ़ोन साइलेंट पर हो तो आवाज़ नहीं आएगी।</p>
          ) : <p className="text-xs text-brand-900/60">With the panel open (screen on or locked with "Ring with the screen locked"), the loud alarm repeats until the order is accepted. If the panel is closed or the phone stops it, the phone notification comes instead, repeated every 30 seconds until someone accepts the order. iPhones do not allow the locked-screen alarm.</p>}
        </div>
      </Modal>
    </>
  );
}
