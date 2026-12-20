import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2, Heart, HeartHandshake } from 'lucide-react';
import { Button } from './ui';
import { orderApi, settingsApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { formatDateTime } from '../utils/format';

/** Loads the WhatsApp setup once for a page: { ready, thanks, apology, apologyMax } or null while loading. */
export function useRatingReplySetup() {
  const [setup, setSetup] = useState(null);
  useEffect(() => {
    settingsApi
      .whatsapp()
      .then((w) => setSetup({ ready: !!w.enabled, thanks: !!w.thanks?.templateName, apology: !!w.apology?.templateName, apologyMax: w.apologyMax || 3, auto: !!w.ratingAuto }))
      .catch(() => setSetup({ ready: false }));
  }, []);
  return setup;
}

/**
 * One-tap WhatsApp thank-you (good rating) or apology (low rating) for a rated order. Sent once.
 * The suggested one (by stars) is the big button; the other stays available in case the owner disagrees.
 */
export default function RatingReply({ orderId, rating, reply: initial, hasPhone, setup, compact = false }) {
  const [reply, setReply] = useState(initial || null);
  const [busy, setBusy] = useState('');
  useEffect(() => setReply(initial || null), [initial]);

  if (!setup || !setup.ready || (!setup.thanks && !setup.apology)) return null;
  if (reply?.at) {
    return (
      <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[#1F8A4C]" data-testid="rating-reply-done">
        <CheckCircle2 className="h-4 w-4" /> {reply.kind === 'apology' ? 'Sorry message' : 'Thank-you message'} sent on WhatsApp{reply.auto ? ' automatically' : ''}{reply.at ? ` · ${formatDateTime(reply.at)}` : ''}
      </p>
    );
  }
  if (!hasPhone) return <p className="mt-2 text-xs text-brand-900/45" data-testid="rating-reply-nophone">No mobile number on this order, so no WhatsApp reply.</p>;

  const suggested = rating <= setup.apologyMax ? 'apology' : 'thanks';
  const send = async (kind) => {
    setBusy(kind);
    try {
      const r = await orderApi.ratingReply(orderId, { kind });
      setReply(r.feedbackReply);
      toast.success(kind === 'apology' ? `Sorry message sent to ${r.phone}` : `Thank-you sent to ${r.phone}`);
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
    } finally {
      setBusy('');
    }
  };
  const kinds = [suggested, suggested === 'thanks' ? 'apology' : 'thanks'].filter((k) => setup[k]);
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-2 ${compact ? '' : ''}`} data-testid="rating-reply">
      {kinds.map((k, i) => (
        <Button
          key={k}
          size="xs"
          variant={i === 0 ? 'success' : 'ghost'}
          className={i === 0 ? '!bg-[#1F8A4C] hover:!bg-[#18743F]' : ''}
          icon={k === 'apology' ? HeartHandshake : Heart}
          loading={busy === k}
          disabled={!!busy}
          onClick={() => send(k)}
          data-testid={`rating-reply-${k}`}
        >
          {k === 'apology' ? 'Send sorry on WhatsApp' : 'Send thank you on WhatsApp'}
        </Button>
      ))}
      {initial?.error && <span className="text-xs text-red-700" data-testid="rating-reply-error">Last try failed: {initial.error.replace(/^WhatsApp API: /, '')}</span>}
    </div>
  );
}
