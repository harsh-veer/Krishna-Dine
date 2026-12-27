import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

// New Year 2027 offer pieces: twinkling sparkles, the offer tag, the menu banner and the gift burst.

const SPARKS = Array.from({ length: 16 }, (_, i) => ({
  left: (i * 37 + 7) % 100,
  top: (i * 23 + 11) % 90,
  size: 3 + ((i * 5) % 4),
  delay: -((i * 0.45) % 3),
  color: ['#ffd54f', '#ffffff', '#f48fb1', '#80deea'][i % 4],
}));

export function Sparkles() {
  return (
    <span className="ny-sparkles" aria-hidden="true">
      {SPARKS.map((s, i) => (
        <i key={i} style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size, background: s.color, animationDelay: `${s.delay}s` }} />
      ))}
    </span>
  );
}

export function NewYearTag({ className = '' }) {
  const { t } = useI18n();
  return (
    <span className={`ny-tag inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-[#1a1446] shadow-soft ring-1 ring-white/40 ${className}`} data-testid="ny-tag">
      <span aria-hidden="true">🎆</span> {t('ny.tag')}
    </span>
  );
}

/** Banner on the customer menu while the owner's New Year offer is on. */
export function NewYearBanner({ offer }) {
  const { t } = useI18n();
  if (!offer?.active) return null;
  const p = { min: offer.minDiscount, max: offer.maxDiscount };
  return (
    <div className="ny-bg relative mx-4 mt-3 overflow-hidden rounded-2xl px-4 py-4 text-white shadow-lift" data-testid="ny-banner">
      <Sparkles />
      <div className="relative flex items-center gap-3">
        <span className="ny-pop flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-white/10 leading-none ring-1 ring-[#ffd54f]/50" aria-hidden="true">
          <span className="text-2xl">🎆</span>
          <span className="mt-0.5 text-sm font-black text-[#ffd54f]">2027</span>
        </span>
        <div className="min-w-0">
          <NewYearTag />
          <p className="mt-1.5 text-base font-extrabold leading-snug">{t('ny.bannerTitle', p)}</p>
          <p className="mt-0.5 text-xs text-white/80">{t('ny.bannerSub', p)}</p>
        </div>
        <span className="ml-auto text-3xl" aria-hidden="true">🎉</span>
      </div>
    </div>
  );
}

/** Fireworks burst open to show the New Year gift. */
export function NewYearGift({ rate }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setOpen(true), 700);
    return () => clearTimeout(id);
  }, []);
  return (
    <button type="button" className={`ny-gift mx-auto ${open ? 'is-open' : ''}`} onClick={() => setOpen(true)} aria-label={t('ny.tapGift')} data-testid="ny-gift">
      <span className="ny-gift-burst text-6xl leading-none" aria-hidden="true">🎆</span>
      <span className="ny-gift-prize absolute z-10 whitespace-nowrap rounded-full bg-[#1a1446] px-3 py-1 text-lg font-black text-[#ffd54f] shadow-lift ring-2 ring-[#ffd54f]" data-testid="ny-gift-rate">{rate}% OFF</span>
      <span className="ny-gift-popper text-5xl leading-none" aria-hidden="true">🎉</span>
    </button>
  );
}
