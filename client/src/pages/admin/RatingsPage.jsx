import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquareText, Star } from 'lucide-react';
import { PageHeader } from '../../layouts/AdminLayout';
import { StarRow } from '../../components/StaffRatings';
import RatingReply, { RatingReplySetupHint, useRatingReplySetup } from '../../components/RatingReply';
import { EmptyState, Spinner, Tabs } from '../../components/ui';
import { orderApi } from '../../services/endpoints';
import { createSocket } from '../../services/socket';
import { errorMessage, tokenStore } from '../../services/api';
import { formatDateTime } from '../../utils/format';

const PERIODS = [
  { value: 1, label: 'Today' },
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
];

/** Owner's view of every customer food rating: stars, comments, table and dishes. Updates live. */
export default function RatingsPage() {
  const [days, setDays] = useState(1);
  const replySetup = useRatingReplySetup();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await orderApi.ratings(days));
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [days]);

  useEffect(() => {
    setData(null);
    load();
    const socket = createSocket({ token: tokenStore.get() });
    socket.on('order-rated', load);
    socket.on('connect', load);
    return () => socket.close();
  }, [load]);

  return (
    <>
      <PageHeader title="Food ratings" description="What customers said about the food after their bill. New ratings appear here live." />
      <Tabs tabs={PERIODS} value={days} onChange={setDays} className="mb-5 w-fit max-w-full" />
      {error ? (
        <EmptyState title="Could not load ratings" message={error} />
      ) : !data ? (
        <Spinner label="Loading ratings" />
      ) : (
        <>
          <div className="card mb-5 flex flex-wrap items-center gap-6 p-5" data-testid="ratings-overview">
            <div className="flex items-center gap-3">
              <Star className="h-10 w-10 fill-gold-400 text-gold-400" />
              <div>
                <div className="text-3xl font-extrabold" data-testid="ratings-average">{data.average ?? '–'}<span className="text-base font-semibold text-brand-900/50"> / 5</span></div>
                <div className="text-sm text-brand-900/55">{data.count} rating{data.count === 1 ? '' : 's'}</div>
              </div>
            </div>
            <div className="min-w-[220px] flex-1 space-y-1">
              {[5, 4, 3, 2, 1].map((n) => {
                const c = data.breakdown?.[n] || 0;
                return (
                  <div key={n} className="flex items-center gap-2 text-xs">
                    <span className="w-8 font-bold">{n} ★</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-cream-200">
                      <div className="h-full rounded-full bg-gold-400" style={{ width: data.count ? `${(c / data.count) * 100}%` : 0 }} />
                    </div>
                    <span className="w-6 text-right tabular-nums text-brand-900/60">{c}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {data.ratings.length === 0 ? (
            <EmptyState icon={Star} title="No ratings yet" message="Customers can rate the food from their bill link or order page once the bill is ready." />
          ) : (
            <>
            <RatingReplySetupHint setup={replySetup} className="mb-3" />
            <ul className="space-y-3" data-testid="ratings-page-list">
              {data.ratings.map((r) => (
                <li key={r.id} className="card p-4" data-testid="rating-row">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-bold">
                      <StarRow value={r.rating} className="h-5 w-5" /> {r.rating}/5 · Table {r.tableNumber}
                    </span>
                    <span className="text-xs text-brand-900/50">{formatDateTime(r.at)}</span>
                  </div>
                  {r.comment ? (
                    <p className="mt-2 flex gap-2 rounded-xl bg-cream-100 px-3 py-2 text-brand-950"><MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" /> “{r.comment}”</p>
                  ) : (
                    <p className="mt-1 text-sm text-brand-900/40">No comment</p>
                  )}
                  <p className="mt-2 text-xs text-brand-900/55">
                    {r.customerName} · <Link to={`/admin/orders/${r.id}`} className="font-mono font-semibold text-brand-800 hover:underline">{r.orderNumber}</Link> · {r.items.join(', ')}
                  </p>
                  <RatingReply orderId={r.id} rating={r.rating} reply={r.reply} hasPhone={r.hasPhone} setup={replySetup} />
                </li>
              ))}
            </ul>
            </>
          )}
        </>
      )}
    </>
  );
}
