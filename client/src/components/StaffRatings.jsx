import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import toast from 'react-hot-toast';
import { createSocket } from '../services/socket';
import { orderApi } from '../services/endpoints';
import { tokenStore } from '../services/api';
import { formatTime } from '../utils/format';
import { Modal } from './ui';

const summarise = (list) => ({
  count: list.length,
  average: list.length ? Math.round((list.reduce((s, r) => s + r.rating, 0) / list.length) * 10) / 10 : null,
});

export function StarRow({ value, className = 'h-4 w-4' }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`${className} ${n <= value ? 'fill-gold-400 text-gold-400' : 'text-cream-300'}`} />
      ))}
    </span>
  );
}

/** Customer's food rating shown on an order card or row (kitchen, waiter, admin). */
export function OrderRatingBadge({ feedback, className = '' }) {
  if (!feedback) return null;
  return (
    <div className={`rounded-xl bg-gold-400/15 px-3 py-2 text-sm text-brand-950 ${className}`} data-testid="order-rating">
      <div className="flex items-center gap-2 font-bold">
        <StarRow value={feedback.rating} /> <span>{feedback.rating}/5</span>
      </div>
      {feedback.comment && <p className="mt-0.5 text-brand-900/75">“{feedback.comment}”</p>}
    </div>
  );
}

/**
 * "Food ratings" button for staff screens: today's average and count, a list of today's ratings,
 * and a pop-up the moment a customer rates (live over Socket.IO, refetched after every reconnect).
 * `tone="dark"` for the brown kitchen/waiter header, `tone="floating"` for the admin pages.
 */
export default function StaffRatings({ tone = 'dark', orderLink, allLink }) {
  const [ratings, setRatings] = useState([]);
  const [open, setOpen] = useState(false);
  const seen = useRef(new Set());

  const load = useCallback(async () => {
    try {
      const data = await orderApi.ratingsToday();
      data.ratings.forEach((r) => seen.current.add(r.id));
      setRatings(data.ratings);
    } catch {
      /* the button simply shows no ratings */
    }
  }, []);

  useEffect(() => {
    load();
    const socket = createSocket({ token: tokenStore.get() });
    socket.on('connect', load);
    socket.on('order-rated', (payload) => {
      const r = payload?.rating;
      if (!r || seen.current.has(r.id)) return;
      seen.current.add(r.id);
      setRatings((list) => [r, ...list.filter((x) => x.id !== r.id)]);
      toast.custom(
        () => (
          <div className="max-w-sm rounded-2xl bg-brand-900 px-5 py-4 text-cream-50 shadow-lift" data-testid="rating-toast">
            <div className="flex items-center gap-2 text-lg font-extrabold">
              <StarRow value={r.rating} className="h-5 w-5" /> Table {r.tableNumber}
            </div>
            <div className="text-sm text-cream-200/80">
              {r.customerName} rated the food {r.rating}/5 · खाने की रेटिंग
            </div>
            {r.comment && <div className="mt-1 text-sm">“{r.comment}”</div>}
          </div>
        ),
        { duration: 9000, id: `rated-${r.id}` }
      );
    });
    return () => socket.close();
  }, [load]);

  const { count, average } = summarise(ratings);
  const style =
    tone === 'floating'
      ? 'no-print fixed bottom-4 right-4 z-40 h-12 bg-brand-900 px-4 text-cream-50 shadow-lift hover:bg-brand-800'
      : 'h-10 bg-white/10 px-3 text-cream-50 hover:bg-white/15';

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`inline-flex items-center gap-1.5 rounded-xl text-sm font-bold ${style}`} data-testid="ratings-button" title="Today's food ratings">
        <Star className="h-4 w-4 fill-gold-400 text-gold-400" />
        {count ? (
          <span data-testid="ratings-summary">{tone === 'floating' ? 'Ratings today ' : ''}{average} <span className="font-semibold opacity-70">({count})</span></span>
        ) : (
          <span className="opacity-80">{tone === 'floating' ? 'Ratings today' : 'Ratings'}</span>
        )}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Today's food ratings · आज की रेटिंग" description={count ? `Average ${average} out of 5 from ${count} customer${count === 1 ? '' : 's'}` : undefined}>
        {ratings.length === 0 ? (
          <p className="py-6 text-center text-sm text-brand-900/55">No ratings yet today. Customers can rate the food once it is served or their bill is ready.</p>
        ) : (
          <ul className="divide-y divide-cream-200" data-testid="ratings-list">
            {ratings.map((r) => (
              <li key={r.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-bold">
                    <StarRow value={r.rating} /> Table {r.tableNumber}
                  </span>
                  <span className="text-xs text-brand-900/50">{formatTime(r.at)}</span>
                </div>
                {r.comment && <p className="mt-1 text-brand-900/80">“{r.comment}”</p>}
                <p className="mt-0.5 text-xs text-brand-900/50">
                  {r.customerName} ·{' '}
                  {orderLink ? (
                    <Link to={orderLink(r.id)} onClick={() => setOpen(false)} className="font-mono hover:underline">{r.orderNumber}</Link>
                  ) : (
                    <span className="font-mono">{r.orderNumber}</span>
                  )}
                  {r.items?.length ? ` · ${r.items.join(', ')}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
        {allLink && (
          <Link to={allLink} onClick={() => setOpen(false)} className="mt-3 block text-center text-sm font-semibold text-brand-800 hover:underline" data-testid="ratings-all-link">
            See all ratings (last 7 and 30 days)
          </Link>
        )}
      </Modal>
    </>
  );
}
