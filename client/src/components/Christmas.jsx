import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

// Christmas Eve offer pieces: falling snow, the offer tag, the menu banner and Santa's gift box.

const FLAKES = Array.from({ length: 18 }, (_, i) => ({
  left: (i * 53) % 100,
  size: 3 + ((i * 7) % 5),
  delay: -((i * 0.7) % 6),
  duration: 5 + ((i * 3) % 5),
}));

export function Snow() {
  return (
    <span className="xmas-snow" aria-hidden="true">
      {FLAKES.map((f, i) => (
        <i key={i} style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDelay: `${f.delay}s`, animationDuration: `${f.duration}s` }} />
      ))}
    </span>
  );
}

export function ChristmasTag({ className = '' }) {
  const { t } = useI18n();
  return (
    <span className={`xmas-tag inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-white shadow-soft ring-1 ring-white/30 ${className}`} data-testid="xmas-tag">
      <span aria-hidden="true">🎄</span> {t('xmas.tag')}
    </span>
  );
}

/** Banner on the customer menu while the owner's Christmas offer is on. */
export function ChristmasBanner({ offer }) {
  const { t } = useI18n();
  if (!offer?.active) return null;
  const p = { min: offer.minDiscount, max: offer.maxDiscount };
  return (
    <div className="xmas-bg relative mx-4 mt-3 overflow-hidden rounded-2xl px-4 py-4 text-white shadow-lift" data-testid="xmas-banner">
      <Snow />
      <div className="relative flex items-center gap-3">
        <span className="xmas-santa text-5xl leading-none" aria-hidden="true">🎅</span>
        <div className="min-w-0">
          <ChristmasTag />
          <p className="mt-1.5 text-base font-extrabold leading-snug">{t('xmas.bannerTitle', p)}</p>
          <p className="mt-0.5 text-xs text-white/80">{t('xmas.bannerSub', p)}</p>
        </div>
        <span className="ml-auto text-3xl" aria-hidden="true">🎁</span>
      </div>
    </div>
  );
}

/** Santa hands over a gift box; it opens by itself (or on tap) to show the discount. */
export function SantaGift({ rate }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setOpen(true), 900);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="flex items-end justify-center gap-1 py-2" data-testid="santa-gift">
      <span className="xmas-santa text-6xl leading-none" aria-hidden="true">🎅</span>
      <span className="xmas-hand mb-3 text-2xl" aria-hidden="true">🤲</span>
      <button type="button" className={`xmas-gift ${open ? 'is-open' : ''}`} onClick={() => setOpen(true)} aria-label={t('xmas.tapGift')}>
        <span className="xmas-gift-prize absolute -top-12 z-10 whitespace-nowrap rounded-full bg-[#2e7d32] px-3 py-1 text-lg font-black text-white shadow-lift" data-testid="santa-gift-rate">{rate}% OFF</span>
        <span className="xmas-gift-lid text-5xl leading-none" aria-hidden="true">🎀</span>
        <span className="-mt-3 text-6xl leading-none" aria-hidden="true">🎁</span>
      </button>
    </div>
  );
}
