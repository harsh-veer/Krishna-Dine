import { useState } from 'react';
import { Star } from 'lucide-react';
import toast from 'react-hot-toast';
import { useI18n } from '../i18n';
import { errorMessage } from '../services/api';
import { Button } from './ui';

export function Stars({ value, onPick, size = 'h-9 w-9' }) {
  return (
    <div className="flex justify-center gap-1.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={!onPick} onClick={() => onPick?.(n)} aria-label={`${n}`} className="p-1 disabled:cursor-default" data-testid={`star-${n}`}>
          <Star className={`${size} transition ${n <= value ? 'fill-gold-400 text-gold-400' : 'text-cream-300'}`} />
        </button>
      ))}
    </div>
  );
}

/**
 * Customer food rating (1-5 stars + optional comment), shown on the order page once the food is served
 * or the bill is ready, and on the bill link sent on WhatsApp. `submit` returns nothing; the parent
 * updates `given` from the server reply. Once given, the rating is read-only.
 */
export default function FoodRatingCard({ given, submit, highlight = false, className = 'mt-4' }) {
  const { t } = useI18n();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!rating) return;
    setBusy(true);
    try {
      await submit({ rating, comment: comment.trim() });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (given) {
    return (
      <div className={`card ${className} p-5 text-center`} data-testid="feedback-done">
        <h2 className="font-bold">{t('fb.thanks')}</h2>
        <p className="mb-2 mt-1 text-xs text-brand-900/50">{t('fb.yourRating')}</p>
        <Stars value={given.rating} />
        {given.comment && <p className="mt-3 text-sm text-brand-900/70">“{given.comment}”</p>}
        <p className="mt-2 text-xs text-brand-900/45">{t('fb.sentToKitchen')}</p>
      </div>
    );
  }
  return (
    <div className={`card ${className} overflow-hidden text-center ${highlight ? 'ring-2 ring-gold-400' : ''}`} data-testid="feedback-card">
      {highlight && <div className="bg-brand-900 px-5 py-2 text-xs font-bold uppercase tracking-wider text-gold-400">{t('fb.billReady')}</div>}
      <div className="p-5">
        <h2 className="font-bold">{t('fb.title')}</h2>
        <p className="mb-2 mt-1 text-xs text-brand-900/50">{t('fb.sub')}</p>
        <Stars value={rating} onPick={setRating} />
        {rating > 0 && <p className="mt-1 text-sm font-semibold text-gold-600" data-testid="feedback-label">{t(`fb.r${rating}`)}</p>}
        {rating > 0 && (
          <div className="mt-3 text-left">
            <label htmlFor="food-comment" className="mb-1 block text-xs font-semibold text-brand-900/60">{t('fb.commentLabel')}</label>
            <textarea id="food-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={2} placeholder={t('fb.comment')} className="input w-full" data-testid="feedback-comment" />
            <Button className="mt-3 w-full" size="lg" loading={busy} onClick={send} data-testid="feedback-send">{t('fb.send')}</Button>
          </div>
        )}
      </div>
    </div>
  );
}
