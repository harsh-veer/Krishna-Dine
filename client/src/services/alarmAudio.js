/**
 * Alarm sound that also works with the screen locked (Android).
 *
 * Browsers suspend a hidden page and its timers, and only let a page keep running in the
 * background while it is playing media (like a music app). "Screen-off ringing" therefore plays a
 * near-silent looping track: the page stays alive with the phone locked, the live order feed keeps
 * running, and the alarm tone below can play when an order arrives. The lock screen shows a media
 * card "Listening for new orders". Costs some battery; best with the phone on a charger.
 */

import { inStaffApp } from './nativeApp';

const PREF = 'kd_bg_alarm';

function wavUrl(seconds, rate, sampleAt) {
  const n = Math.floor(seconds * rate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) {
    const x = Math.max(-1, Math.min(1, sampleAt(i / rate)));
    v.setInt16(44 + i * 2, x * 32767, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

/**
 * New-order tune: a short, bright "ding-ding-ding-ding" (rising C-E-G-C bell notes), played twice.
 * Original tune made here from plain sine tones; the Android staff app uses the same notes.
 */
export const CHIME_NOTES = [1046.5, 1318.5, 1568, 2093];
export const CHIME_STEP = 0.13; // seconds between notes
export const CHIME_REPEAT_AT = [0, 1.0]; // the arpeggio plays twice per ring
const bell = (tau, f) => {
  if (tau < 0) return 0;
  const env = Math.min(1, tau / 0.005) * Math.exp(-tau / 0.28);
  const w = 2 * Math.PI * f * tau;
  return env * (Math.sin(w) + 0.35 * Math.sin(2 * w) + 0.12 * Math.sin(3 * w));
};
const chimeSample = (t) => {
  let x = 0;
  CHIME_REPEAT_AT.forEach((start) => CHIME_NOTES.forEach((f, i) => { x += bell(t - start - i * CHIME_STEP, f); }));
  return 0.4 * x; // peak about 0.94, loud without clipping
};
// Keep-alive: a very quiet 50 Hz hum (about -60 dB), not audible on a phone speaker but counted as playing.
const humSample = (t) => 0.001 * Math.sin(2 * Math.PI * 50 * t);

let siren = null;
let hum = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(keepAlive.isOn()));

function sirenEl() {
  if (!siren && typeof Audio !== 'undefined') {
    siren = new Audio(wavUrl(2.1, 22050, chimeSample));
    siren.preload = 'auto';
  }
  return siren;
}

/** Plays the new-order tune once (about 2 s). Rejects if the browser blocks it. */
export function ringAlarm() {
  const el = sirenEl();
  if (!el) return Promise.reject(new Error('no audio'));
  el.currentTime = 0;
  return el.play();
}

export const keepAlive = {
  // Not needed in the Android staff app: it rings on its own with the screen locked.
  supported: typeof window !== 'undefined' && typeof Audio !== 'undefined' && !inStaffApp(),
  wanted: (fallback) => {
    try { const v = localStorage.getItem(PREF); return v === null ? fallback : v === '1'; } catch { return fallback; }
  },
  setWanted: (on) => { try { localStorage.setItem(PREF, on ? '1' : '0'); } catch { /* private mode */ } },
  isOn: () => Boolean(hum && !hum.paused),
  async start() {
    if (!this.supported) return false;
    if (!hum) {
      hum = new Audio(wavUrl(4, 8000, humSample));
      hum.loop = true;
      hum.addEventListener('play', emit);
      hum.addEventListener('pause', emit);
    }
    try {
      await hum.play();
      sirenEl()?.load();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: 'Listening for new orders',
          artist: 'Krishna Dine',
          artwork: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
        });
        navigator.mediaSession.playbackState = 'playing';
      }
    } catch {
      /* needs a tap first; started again on the next tap */
    }
    emit();
    return this.isOn();
  },
  stop() {
    if (hum) hum.pause();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    emit();
  },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
