import { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, PartyPopper, Timer, Trophy } from 'lucide-react';
import { useI18n } from '../i18n';
import { publicApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { formatINR2 } from '../utils/format';
import { Button } from './ui';
import { ChristmasTag, SantaGift, Snow } from './Christmas';
import { NewYearGift, NewYearTag, Sparkles } from './NewYear';

// Picture for each dish key the server uses. The layout itself never reaches the phone up front.
const DISH_ICON = {
  samosa: '🥟',
  dosa: '🫓',
  paneer: '🧀',
  jalebi: '🍥',
  lassi: '🥛',
  chai: '☕',
  thali: '🍛',
  gulabjamun: '🍡',
  // Christmas Eve offer cards
  santa: '🎅',
  tree: '🎄',
  gift: '🎁',
  star: '⭐',
  bell: '🔔',
  snowman: '⛄',
  reindeer: '🦌',
  cookie: '🍪',
  // New Year 2027 offer cards
  fireworks: '🎆',
  sparkler: '🎇',
  balloon: '🎈',
  popper: '🎉',
  confetti: '🎊',
  cake: '🎂',
  clock: '🕛',
  partyface: '🥳',
};
const XMAS_KEYS = new Set(['santa', 'tree', 'gift', 'star', 'bell', 'snowman', 'reindeer', 'cookie']);
const NY_KEYS = new Set(['fireworks', 'sparkler', 'balloon', 'popper', 'confetti', 'cake', 'clock', 'partyface']);

// Look of each festive offer. `p` is the message prefix in i18n (xmas.* / ny.*).
const FESTIVE = {
  christmas: {
    p: 'xmas', bg: 'xmas-bg', icon: '🎅', iconCls: 'xmas-santa', Tag: ChristmasTag, Fx: Snow, Gift: SantaGift, button: 'xmas', playIcon: '🎁',
    back: 'border-[#1b5e20] bg-[#2e7d32]', backIcon: '🎁', matched: 'border-[#c62828] bg-red-50', wonText: 'text-[#8e1b1b]', luckIcon: '🎅🍀', lostIcon: '🎅⏰', wonPad: 'pt-14',
  },
  newyear: {
    p: 'ny', bg: 'ny-bg', icon: '🎆', iconCls: 'ny-pop', Tag: NewYearTag, Fx: Sparkles, Gift: NewYearGift, button: 'newyear', playIcon: '🎉',
    back: 'border-[#ffd54f] bg-[#1a1446]', backIcon: '✨', matched: 'border-[#ffb300] bg-amber-50', wonText: 'text-[#3b2a8c]', luckIcon: '🎆🍀', lostIcon: '🎆⏰', wonPad: 'pt-12',
  },
};

const MISS_SHOW_MS = 450; // how long two wrong cards stay up
const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(Number(k))));

/**
 * "Match the dishes": a one-time memory game shown on the order page after ordering.
 * The server deals the cards, counts turns and time, and writes any discount on the bill.
 */
export default function DiscountGame({ order, token, onOrderChanged }) {
  const { t } = useI18n();
  const [info, setInfo] = useState(null); // { enabled, eligible, maxDiscount, game }
  const [state, setState] = useState(null); // server game state while playing / finished
  const [shown, setShown] = useState({}); // index -> key, cards face up right now (open + last miss)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const clockOffset = useRef(0);
  const hideTimers = useRef([]);
  const stateRef = useRef(null); // latest server state, for queued taps
  const queue = useRef([]); // taps waiting for the server, in order
  const running = useRef(false);
  const [pending, setPending] = useState([]); // cards tapped, answer not back yet

  const takeState = useCallback((s) => {
    if (!s) return;
    clockOffset.current = new Date(s.serverNow).getTime() - Date.now();
    stateRef.current = s;
    setState(s);
    if (s.open) setShown({ [s.open.index]: s.open.key });
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await publicApi.game(order.id, token);
      setInfo(data);
      if (data.game) takeState(data.game);
    } catch {
      setInfo({ enabled: false });
    }
  }, [order.id, token, takeState]);

  useEffect(() => {
    load();
    return () => {
      hideTimers.current.forEach(clearTimeout);
    };
  }, [load]);

  const playing = state?.status === 'playing';

  // Countdown; when it hits zero, ask the server to settle the game.
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [playing]);
  const remainingMs = playing ? Math.max(0, new Date(state.endsAt).getTime() - (now + clockOffset.current)) : 0;
  const timeUp = playing && remainingMs <= 0;
  useEffect(() => {
    if (!timeUp) return undefined;
    const id = setInterval(load, 3500);
    return () => clearInterval(id);
  }, [timeUp, load]);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const { state: s } = await publicApi.gameStart(order.id, token);
      takeState(s);
      setShown({});
    } catch (e) {
      setError(errorMessage(e));
      load();
    } finally {
      setBusy(false);
    }
  };

  // Taps are answered by the server one at a time (it alone knows the cards), but the phone never
  // makes the customer wait to tap: a tap turns the card at once and queues; the face shows when the
  // server answers. At most the two cards of one turn wait at a time.
  const runQueue = async () => {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const index = queue.current[0];
      const cur = stateRef.current;
      const openNow = cur?.open ? { [cur.open.index]: cur.open.key } : {};
      try {
        const res = await publicApi.gameFlip(order.id, token, index);
        const face = Object.fromEntries(res.reveal.map((c) => [c.index, c.key]));
        const involved = [...Object.keys(openNow), ...Object.keys(face)].map(Number);
        clockOffset.current = new Date(res.state.serverNow).getTime() - Date.now();
        stateRef.current = res.state;
        setState(res.state);
        if (res.outcome === 'open') setShown((p) => ({ ...p, ...face }));
        else if (res.outcome === 'miss') {
          setShown((p) => ({ ...p, ...openNow, ...face }));
          hideTimers.current.push(setTimeout(() => setShown((p) => omit(p, involved)), MISS_SHOW_MS));
        } else setShown((p) => omit(p, involved));
        if (res.outcome === 'won' && res.state.applied) onOrderChanged?.();
        if (res.state.status !== 'playing') queue.current = [index];
      } catch (e) {
        setError(errorMessage(e) || t('game.error'));
        queue.current = [index]; // drop the rest; the customer taps again
      }
      queue.current.shift();
      setPending([...queue.current]);
    }
    running.current = false;
  };

  const flip = (index) => {
    const cur = stateRef.current;
    if (!cur || cur.status !== 'playing' || remainingMs <= 0) return;
    if (cur.cards[index] || cur.open?.index === index || queue.current.includes(index)) return;
    if (queue.current.length >= 2) return;
    setError('');
    queue.current.push(index);
    setPending([...queue.current]);
    runQueue();
  };

  if (!info || (!info.enabled && !state)) return null;
  if (!state && !info.eligible) return null;
  if (order.orderStatus === 'cancelled') return null;

  // Festive game (Santa's Christmas game / New Year game): the offer in force when this order's game
  // started (or now, before it starts).
  const theme = state ? state.theme : info.theme;
  const fest = FESTIVE[theme] || null;
  const xmas = !!fest;
  const cardName = (key) => t(XMAS_KEYS.has(key) ? `xmas.card.${key}` : NY_KEYS.has(key) ? `ny.card.${key}` : `game.dish.${key}`);

  // ---- Festive invitation
  if (!state && fest) {
    const p = { min: info.minDiscount || 1, max: info.maxDiscount };
    const { Tag, Fx } = fest;
    return (
      <div className="card mt-4 overflow-hidden" data-testid="game-invite" data-theme={theme}>
        <div className={`${fest.bg} relative px-5 py-5 text-white`}>
          <Fx />
          <div className="relative">
            <Tag />
            <div className="mt-3 flex items-start gap-3">
              <span className={`${fest.iconCls} flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-4xl`} aria-hidden="true">{fest.icon}</span>
              <div>
                <h2 className="text-lg font-extrabold leading-snug">{t(`${fest.p}.title`, p)}</h2>
                <p className="mt-1 text-sm text-white/80">{t(`${fest.p}.sub`, p)}</p>
              </div>
            </div>
            <Button size="lg" variant={fest.button} className="mt-4 w-full" icon={Gamepad2} loading={busy} onClick={start} data-testid="game-play">
              {t(`${fest.p}.play`)} {fest.playIcon}
            </Button>
            <p className="mt-2 text-center text-xs text-white/70">{t('game.rules', { s: info.timeLimitSec || 75 })}</p>
            {error && <p className="mt-2 rounded-lg bg-black/25 px-3 py-2 text-center text-xs text-white">{error}</p>}
          </div>
        </div>
      </div>
    );
  }

  // ---- Invitation
  if (!state) {
    return (
      <div className="card mt-4 overflow-hidden" data-testid="game-invite">
        <div className="bg-brand-900 px-5 py-5 text-cream-50">
          <div className="flex items-start gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gold-400/20 text-2xl" aria-hidden="true">🎲</span>
            <div>
              <h2 className="text-lg font-extrabold leading-snug">{t('game.title', { p: info.maxDiscount })}</h2>
              <p className="mt-1 text-sm text-cream-200/80">{t('game.sub')}</p>
            </div>
          </div>
          <Button size="lg" variant="gold" className="mt-4 w-full" icon={Gamepad2} loading={busy} onClick={start} data-testid="game-play">
            {t('game.play')}
          </Button>
          <p className="mt-2 text-center text-xs text-cream-200/60">{t('game.rules', { s: info.timeLimitSec || 75 })}</p>
          {error && <p className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-center text-xs text-red-100">{error}</p>}
        </div>
      </div>
    );
  }

  const matchedCount = state.cards.filter(Boolean).length / 2;
  const seconds = Math.ceil(remainingMs / 1000);
  const pct = playing ? Math.min(100, (remainingMs / state.timeLimitMs) * 100) : 0;
  const saved = order.discount > 0 ? formatINR2(order.discount) : null;

  return (
    <div className="card mt-4 overflow-hidden" data-testid="game-board" data-theme={fest ? theme : 'classic'}>
      <div className={`relative flex items-center justify-between px-4 py-3 ${fest ? `${fest.bg} text-white` : 'bg-brand-900 text-cream-50'}`}>
        {fest && <fest.Fx />}
        <div className="relative flex items-center gap-2 font-bold">
          {fest ? <span className="text-xl" aria-hidden="true">{fest.icon}</span> : <Gamepad2 className="h-5 w-5 text-gold-400" />} {t(fest ? `${fest.p}.name` : 'game.name')}
          {fest && !playing && <fest.Tag className="ml-1 !px-2 !py-0.5 !text-[10px]" />}
        </div>
        {playing ? (
          <div className={`relative flex items-center gap-1 text-sm font-bold tabular-nums ${seconds <= 10 ? 'text-red-300' : xmas ? 'text-white' : 'text-gold-400'}`} data-testid="game-timer">
            <Timer className="h-4 w-4" /> {t('game.timeLeft', { s: seconds })}
          </div>
        ) : null}
      </div>
      {playing && (
        <div className="h-1.5 bg-cream-200">
          <div className={`h-full transition-[width] duration-200 ${seconds <= 10 ? 'bg-red-500' : 'bg-gold-500'}`} style={{ width: `${pct}%` }} />
        </div>
      )}

      {state.status === 'won' && xmas && !state.discountRate && (
        <div className="animate-pop px-5 pt-5 text-center" data-testid="game-luck">
          <span className="text-4xl" aria-hidden="true">{fest.luckIcon}</span>
          <h3 className="mt-1 text-lg font-extrabold text-brand-950">{t(`${fest.p}.luckTitle`)}</h3>
          <p className="mt-1 text-sm text-brand-900/70">{t(`${fest.p}.luckSub`, { n: state.turns })}</p>
        </div>
      )}
      {state.status === 'won' && xmas && state.discountRate > 0 && (
        <div className={`animate-pop px-5 ${fest.wonPad} text-center`} data-testid="game-won">
          <fest.Gift rate={state.discountRate} />
          <h3 className={`mt-1 text-xl font-extrabold ${fest.wonText}`}>{t(`${fest.p}.wonTitle`, { p: state.discountRate })}</h3>
          <p className="mt-1 text-sm text-brand-900/70">
            {state.applied ? t(`${fest.p}.wonApplied`, { amt: saved || `${state.discountRate}%` }) : t('game.wonLate')}
          </p>
          <p className="mt-1 text-xs text-brand-900/50">{t('game.finishedIn', { n: state.turns })}</p>
        </div>
      )}
      {state.status === 'won' && !xmas && (
        <div className="animate-pop px-5 pt-5 text-center" data-testid="game-won">
          <Trophy className="mx-auto h-10 w-10 text-gold-500" />
          <h3 className="mt-1 text-xl font-extrabold text-brand-950">{t('game.wonTitle', { p: state.discountRate })}</h3>
          <p className="mt-1 text-sm text-brand-900/70">
            {state.applied ? t('game.wonApplied', { amt: saved || `${state.discountRate}%` }) : t('game.wonLate')}
          </p>
          <p className="mt-1 text-xs text-brand-900/50">{t('game.finishedIn', { n: state.turns })}</p>
        </div>
      )}
      {state.status === 'lost' && (
        <div className="animate-pop px-5 pt-5 text-center" data-testid="game-lost">
          {fest ? <span className="text-4xl" aria-hidden="true">{fest.lostIcon}</span> : <PartyPopper className="mx-auto h-9 w-9 text-brand-400" />}
          <h3 className="mt-1 text-lg font-extrabold text-brand-950">{t(fest ? `${fest.p}.lostTitle` : 'game.lostTitle')}</h3>
          <p className="mt-1 text-sm text-brand-900/70">{t(fest ? `${fest.p}.lostSub` : 'game.lostSub')}</p>
        </div>
      )}

      <div className="p-4">
        {playing && (
          <div className="mb-3 flex justify-between text-xs font-semibold text-brand-900/60">
            <span data-testid="game-turns">{t('game.turns', { n: state.turns })}</span>
            <span>{t('game.pairs', { n: matchedCount, t: state.pairs })}</span>
          </div>
        )}
        <div className="grid grid-cols-4 gap-2" role="grid">
          {state.cards.map((matchedKey, i) => {
            const key = matchedKey || shown[i];
            const up = !!key;
            const waiting = !up && pending.includes(i);
            const isMatched = !!matchedKey && playing;
            return (
              <button
                key={i}
                type="button"
                className="game-card aspect-[3/4] w-full disabled:cursor-default"
                onClick={() => flip(i)}
                disabled={!playing || !!matchedKey || waiting}
                aria-label={up ? cardName(key) : `Card ${i + 1}`}
                data-testid={`game-card-${i}`}
                data-face={key || ''}
              >
                <span className={`game-card-inner ${up ? 'is-up' : ''} ${waiting ? 'is-waiting' : ''} ${isMatched ? 'is-matched' : ''}`}>
                  {fest ? (
                    <span className={`game-card-face border-2 ${fest.back} shadow-soft`}>
                      <span className="text-2xl" aria-hidden="true">{fest.backIcon}</span>
                    </span>
                  ) : (
                    <span className="game-card-face border-2 border-brand-700 bg-brand-800 shadow-soft">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-gold-400/50 font-display text-lg font-bold text-gold-400">KH</span>
                    </span>
                  )}
                  <span className={`game-card-face game-card-front border-2 ${matchedKey ? (fest ? fest.matched : 'border-gold-400 bg-cream-100') : 'border-cream-300 bg-white'} shadow-soft`}>
                    {key && (
                      <>
                        <span className="text-3xl leading-none sm:text-4xl" aria-hidden="true">{DISH_ICON[key] || '🍽️'}</span>
                        <span className="mt-1 px-0.5 text-center text-[10px] font-bold leading-tight text-brand-900 sm:text-xs">{cardName(key)}</span>
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {playing && <p className="mt-3 text-center text-xs text-brand-900/50">{t('game.tap')}</p>}
        {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-center text-xs text-red-700" data-testid="game-error">{error}</p>}
      </div>
    </div>
  );
}
