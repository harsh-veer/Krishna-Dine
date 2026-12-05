import { useCallback, useEffect, useRef, useState } from 'react';
import { ringAlarm } from '../services/alarmAudio';
import { appRingsForOrders } from '../services/nativeApp';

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
    // Siren-style alarm: alternating high/low tones for about 3 seconds, clearly different from a normal notification.
    const master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    for (let i = 0; i < 8; i += 1) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = i % 2 === 0 ? 960 : 720;
      const t = ctx.currentTime + i * 0.38;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      gain.gain.setValueAtTime(0.6, t + 0.32);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.37);
      osc.connect(gain).connect(master);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  }, [ensureCtx]);

  const lastPlayed = useRef(0);
  const play = useCallback(() => {
    if (!enabled) return;
    // Inside the Android staff app the app itself rings like an alarm clock: do not ring twice.
    if (appRingsForOrders()) return;
    // The same order can arrive over the live connection and as a push message: ring once.
    if (Date.now() - lastPlayed.current < 3000) return;
    lastPlayed.current = Date.now();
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
