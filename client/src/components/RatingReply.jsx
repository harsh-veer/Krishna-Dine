import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CheckCircle2, Heart, HeartHandshake, Info } from 'lucide-react';
import { Button } from './ui';
import { orderApi, settingsApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { formatDateTime } from '../utils/format';

/** Loads the WhatsApp setup once for a page: { ready, thanks, apology, apologyMax, reason } or null while loading. */
export function useRatingReplySetup() {
  const [setup, setSetup] = useState(null);
  useEffect(() => {
    settingsApi
      .whatsapp()
      .then((w) => {
        const thanks = !!w.thanks?.templateName;
        const apology = !!w.apology?.templateName;
        let reason = '';
        if (!w.thanks) reason = 'The server is still on the old version. Redeploy the API on Render, then reload this page.';
        else if (w.mode !== 'cloud') reason = 'WhatsApp Business API is off. Turn on "Use WhatsApp Business API" in Settings > WhatsApp bill.';
        else if (!w.enabled) reason = 'WhatsApp Business API is not ready: add the access token and Phone number ID in Settings > WhatsApp bill.';
        else if (!thanks && !apology) reason = 'No thank-you or sorry template saved. Type their names under "After a customer rates the food" in Settings > WhatsApp bill and press Save.';
        setSetup({ ready: !!w.enabled && (thanks || apology), thanks, apology, apologyMax: w.apologyMax || 3, auto: !!w.ratingAuto, reason });
      })
      .catch((e) => {
        const code = e?.response?.status;
        setSetup({ ready: false, reason: code === 404 ? 'The server is still on the old version. Redeploy the API on Render, then reload this page.' : `Could not read the WhatsApp settings (${errorMessage(e)}).` });
      });
  }, []);
  return setup;
}

/** Says why there are no thank-you / sorry buttons, instead of showing nothing. */
export function RatingReplySetupHint({ setup, className = '' }) {
  if (!setup || setup.ready || !setup.reason) return null;
  return (
    <div className={`flex gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ${className}`} data-testid="rating-reply-hint">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        Thank-you / sorry on WhatsApp is not available yet. {setup.reason}{' '}
        <Link to="/admin/settings" className="font-semibold underline">Open Settings</Link>
      </span>
    </div>
  );
}

/**
 * One-tap WhatsApp thank-you (good rating) or apology (low rating) for a rated order. Sent once.
 * The suggested one (by stars) is the big button; the other stays available in case the owner disagrees.
 */
export default function RatingReply({ orderId, rating, reply: initial, hasPhone, setup, compact = false, showHint = false }) {
  const [reply, setReply] = useState(initial || null);
  const [busy, setBusy] = useState('');
  useEffect(() => setReply(initial || null), [initial]);

  if (!setup || !setup.ready || (!setup.thanks && !setup.apology)) return showHint ? <RatingReplySetupHint setup={setup} className="mt-2 !text-xs" /> : null;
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
