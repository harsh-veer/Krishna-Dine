import { useCallback, useEffect, useRef, useState } from 'react';
import { ringAlarm, CHIME_NOTES, CHIME_STEP, CHIME_REPEAT_AT } from '../services/alarmAudio';
import { appRingsForOrders, nativeRinger } from '../services/nativeApp';

/**
 * New-order sound generated with the Web Audio API (no audio file to load or break).
 * Browsers only allow audio after a user gesture, so the kitchen screen asks once to enable it.
 */
export function useChime() {
  const ctxRef = useRef(null);
  // Order sound is always on for every panel (owner's request); it cannot be switched off.
  const enabled = true;
  const [unlocked, setUnlocked] = useState(false);

  const ensureCtx = useCallback(() => {
    if (!ctxRef.current) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ctxRef.current = new Ctx();
    }
    return ctxRef.current;
  }, []);

  const unlock = useCallback(async () => {
    const ctx = ensureCtx();
    if (!ctx) return false;
    if (ctx.state === 'suspended') await ctx.resume();
    setUnlocked(ctx.state === 'running');
    return ctx.state === 'running';
  }, [ensureCtx]);

  // Any tap unlocks audio (browsers need one tap before a page may play sound).
  useEffect(() => {
    const handler = () => unlock();
    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('keydown', handler, true);
    return () => {
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('keydown', handler, true);
    };
  }, [unlock]);

  const playRef = useRef(null);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMsg = (e) => { if (e.data && (e.data.type === 'new-order' || e.data.type === 'test')) playRef.current?.(); };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);

  const playTones = useCallback(() => {
    const ctx = ensureCtx();
    if (!ctx || ctx.state !== 'running') return;
    // Same short bright tune as the alarm-tone player (services/alarmAudio.js): C-E-G-C bells, twice.
    const master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
    CHIME_REPEAT_AT.forEach((start) => CHIME_NOTES.forEach((f, i) => {
      const t = ctx.currentTime + start + i * CHIME_STEP;
      [[1, 0.5], [2, 0.18], [3, 0.06]].forEach(([mult, level]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f * mult;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(level, t + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        osc.connect(gain).connect(master);
        osc.start(t);
        osc.stop(t + 1.25);
      });
    }));
  }, [ensureCtx]);

  const lastPlayed = useRef(0);
  const play = useCallback(() => {
    if (!enabled) return;
    // Inside the Android staff app the app itself rings like an alarm clock: do not ring twice.
    if (appRingsForOrders()) return;
    // The same order can arrive over the live connection and as a push message: ring once.
    if (Date.now() - lastPlayed.current < 3000) return;
    lastPlayed.current = Date.now();
    // Owner's request: phone on silent = no sound. Only the staff app can tell us the phone's
    // setting; a normal browser cannot read it (its push notification follows silent by itself).
    const ringer = nativeRinger();
    if (ringer === 'silent') return;
    if (ringer === 'vibrate') {
      try { navigator.vibrate?.([500, 200, 500, 200, 500]); } catch { /* not supported */ }
      return;
    }
    try { navigator.vibrate?.([500, 200, 500, 200, 500]); } catch { /* not supported */ }
    // An audio element keeps playing with the screen locked; Web Audio is the fallback.
    ringAlarm().catch(() => playTones());
  }, [enabled, playTones]);

  playRef.current = play;

  // The sound button only unlocks audio and plays the alarm once as a check.
  const toggle = useCallback(() => {
    unlock().then(() => play());
  }, [unlock, play]);

  return { play, enabled, unlocked, unlock, toggle };
}
