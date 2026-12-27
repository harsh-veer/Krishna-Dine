import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Ban, CalendarCheck, Banknote, Gamepad2, CheckCircle2, ChefHat, ConciergeBell, HandPlatter, Lock, MessageCircle, MessageSquareText, Pencil, Printer, ReceiptText, RefreshCw, Send, Smartphone, ThumbsUp, Trash2, TriangleAlert } from 'lucide-react';
import { orderApi, paymentApi, settingsApi } from '../../services/endpoints';
import { errorMessage, tokenStore } from '../../services/api';
import { createSocket, ORDER_EVENTS } from '../../services/socket';
import StatusBadge, { PaymentBadge } from '../../components/StatusBadge';
import CancelOrderDialog from '../../components/CancelOrderDialog';
import RatingReply, { useRatingReplySetup } from '../../components/RatingReply';
import VegMark from '../../components/VegMark';
import { Badge, Button, ConfirmDialog, Field, Input, Spinner, Toggle } from '../../components/ui';
import { formatDateTime, formatINR2, formatTime, PAYMENT_LABEL, STATUS_META } from '../../utils/format';

const NEXT = {
  pending: { status: 'accepted', label: 'Accept', icon: ThumbsUp },
  accepted: { status: 'preparing', label: 'Start preparing', icon: ChefHat },
  preparing: { status: 'ready', label: 'Mark ready', icon: ConciergeBell },
  ready: { status: 'served', label: 'Mark served', icon: HandPlatter },
};

const METHODS = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'upi', label: 'UPI', icon: Smartphone },
];

export default function OrderDetailPage() {
  const { id } = useParams();
  const replySetup = useRatingReplySetup();
  const [bill, setBill] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const navigate = useNavigate();
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [serviceCharge, setServiceCharge] = useState(false);

  const load = useCallback(async () => {
    try {
      const b = await orderApi.bill(id);
      setBill(b);
      setServiceCharge(b.order.serviceChargeRate > 0);
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    load();
    const socket = createSocket({ token: tokenStore.get() });
    ORDER_EVENTS.forEach((e) => socket.on(e, (p) => p?.order?.id === id && load()));
    return () => socket.close();
  }, [id, load]);

  const run = async (key, fn, success) => {
    setBusy(key);
    try {
      const res = await fn();
      if (res?.order && res?.restaurant) setBill(res);
      else if (res?.bill) setBill(res.bill);
      else await load();
      if (success) toast.success(success);
      return res;
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    } finally {
      setBusy('');
    }
  };

  if (error && !bill) return <div className="rounded-xl bg-red-50 p-4 text-red-700">{error}</div>;
  if (!bill) return <Spinner />;

  const o = bill.order;
  const next = NEXT[o.orderStatus];
  const cancelled = o.orderStatus === 'cancelled';
  const paid = o.paymentStatus === 'paid';
  const pendingUpi = bill.payments.find((p) => p.paymentStatus === 'pending');
  const paidRecord = bill.payments.find((p) => p.paymentStatus === 'paid');
  const canBill = !cancelled;

  return (
    <>
      <Link to="/admin/orders" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
        <ArrowLeft className="h-4 w-4" /> All orders
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-extrabold text-brand-950 sm:text-3xl" data-testid="detail-order-number">{o.orderNumber}</h1>
            <StatusBadge status={o.orderStatus} />
            <PaymentBadge status={o.paymentStatus} />
            {o.isClosed && <Badge tone="dark" icon={Lock}>Closed</Badge>}
            {o.reserved && <Badge tone="blue" icon={CalendarCheck}>Reserved table</Badge>}
            {o.discount > 0 && <Badge tone="gold" icon={Gamepad2} data-testid="game-discount-badge">{o.discountSource === 'christmas' ? `🎅 Santa's Christmas gift: ${o.discountRate}% off` : o.discountSource === 'newyear' ? `🎆 New Year 2027 gift: ${o.discountRate}% off` : `Won ${o.discountRate}% off in game`}</Badge>}
          </div>
          <p className="mt-1 text-sm text-brand-900/60">
            Table <strong>{o.tableNumber}</strong> · {o.customerName}{o.customerPhone ? ` · ${o.customerPhone}` : ''} · {formatDateTime(o.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {next && !o.isClosed && (
            <Button icon={next.icon} loading={busy === 'status'} onClick={() => run('status', () => orderApi.setStatus(o.id, next.status), `Order ${STATUS_META[next.status].label.toLowerCase()}`)} data-testid="detail-advance">
              {next.label}
            </Button>
          )}
          {!cancelled && !o.isClosed && !paid && (
            <Link to={`/admin/orders/${o.id}/edit`}><Button variant="secondary" icon={Pencil} data-testid="edit-order">Edit order</Button></Link>
          )}
          {(o.isClosed || cancelled) && (
            <Button variant="secondary" className="text-red-600" icon={Trash2} onClick={() => setDeleteOpen(true)} data-testid="delete-order">Delete order</Button>
          )}
          {!cancelled && !o.isClosed && !paid && o.orderStatus !== 'served' && (
            <Button variant="secondary" className="text-red-600" icon={Ban} onClick={() => setCancelOpen(true)}>Cancel</Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <div className="card overflow-hidden">
            <div className="px-5 py-4 font-bold">Items</div>
            <table className="w-full text-sm">
              <thead className="bg-cream-100 text-left text-xs font-bold uppercase tracking-wider text-brand-900/50">
                <tr><th className="px-5 py-2.5">Item</th><th className="px-3 py-2.5 text-right">Price</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-5 py-2.5 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-cream-200">
                {o.items.map((i) => (
                  <tr key={i.menuItem}>
                    <td className="px-5 py-3"><span className="inline-flex items-center gap-2 font-semibold"><VegMark veg={i.isVegetarian} /> {i.name}</span>{i.notes && <div className="text-xs text-amber-700">{i.notes}</div>}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatINR2(i.price)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{i.quantity}</td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums">{formatINR2(i.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {o.feedback && (
              <div className="mt-3 rounded-xl bg-gold-400/15 px-3 py-2 text-sm" data-testid="order-feedback">
                <span className="font-bold">Customer rating: {'★'.repeat(o.feedback.rating)}{'☆'.repeat(5 - o.feedback.rating)}</span>
                {o.feedback.comment && <span className="block text-brand-900/75">“{o.feedback.comment}”</span>}
                <RatingReply orderId={o.id} rating={o.feedback.rating} reply={o.feedbackReply} hasPhone={!!o.customerPhone} setup={replySetup} showHint />
              </div>
            )}
            {o.specialInstructions && (
              <div className="m-4 flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <MessageSquareText className="h-4 w-4 shrink-0" /> {o.specialInstructions}
              </div>
            )}
            {cancelled && <div className="m-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">Cancelled: {o.cancellationReason}</div>}
          </div>

          <div className="card p-5">
            <h2 className="mb-4 font-bold">Timeline</h2>
            <ol className="space-y-3">
              {o.statusHistory.map((h, idx) => (
                <li key={idx} className="flex items-center gap-3 text-sm">
                  <StatusBadge status={h.status} />
                  <span className="text-brand-900/70">{formatTime(h.at)}</span>
                  <span className="text-brand-900/50">{h.byName}</span>
                  {h.note && <span className="text-brand-900/50">· {h.note}</span>}
                </li>
              ))}
              {o.paidAt && <li className="flex items-center gap-3 text-sm"><Badge tone="green">Paid</Badge><span className="text-brand-900/70">{formatTime(o.paidAt)}</span></li>}
              {o.closedAt && <li className="flex items-center gap-3 text-sm"><Badge tone="dark">Closed</Badge><span className="text-brand-900/70">{formatTime(o.closedAt)}</span></li>}
            </ol>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <div className="card p-5" data-testid="bill-card">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold">Bill</h2>
              {o.invoiceNumber && <span className="font-mono text-xs font-bold text-brand-900/60" data-testid="invoice-number">{o.invoiceNumber}</span>}
            </div>
            <dl className="space-y-1.5 text-sm">
              <Row label="Subtotal" value={formatINR2(o.subtotal)} />
              {o.discount > 0 && <Row label={`${{ christmas: "Santa's Christmas gift", newyear: 'New Year 2027 gift' }[o.discountSource] || 'Game discount'} (${o.discountRate}%)`} value={`- ${formatINR2(o.discount)}`} />}
              {o.serviceCharge > 0 && <Row label={`Service charge (${o.serviceChargeRate}%)`} value={formatINR2(o.serviceCharge)} />}
              {o.tax > 0 && <Row label={`GST (${o.gstRate}%)`} value={formatINR2(o.tax)} />}
              {o.roundOff !== 0 && <Row label="Round off" value={formatINR2(o.roundOff)} />}
              <div className="flex items-center justify-between border-t border-dashed border-cream-300 pt-2 text-lg font-extrabold">
                <span>Total</span><span className="tabular-nums" data-testid="bill-total">{formatINR2(o.totalAmount)}</span>
              </div>
            </dl>

            {canBill && !paid && !o.isClosed && (
              <div className="mt-4 space-y-3 rounded-2xl bg-cream-100 p-3.5">
                <label className="flex items-center justify-between gap-3 text-sm font-semibold">
                  Apply service charge (rate set in Settings)
                  <Toggle checked={serviceCharge} onChange={setServiceCharge} label="Service charge" size="sm" />
                </label>
                <Button className="w-full" variant={o.invoiceNumber ? 'secondary' : 'primary'} icon={o.invoiceNumber ? RefreshCw : ReceiptText} loading={busy === 'bill'} onClick={() => run('bill', () => orderApi.generateBill(o.id, { applyServiceCharge: serviceCharge }), 'Bill generated')} data-testid="generate-bill">
                  {o.invoiceNumber ? 'Update bill' : 'Generate bill'}
                </Button>
              </div>
            )}
            {o.invoiceNumber && (
              <Link to={`/admin/orders/${o.id}/invoice`} target="_blank" className="mt-3 block">
                <Button variant="secondary" className="w-full" icon={Printer} data-testid="print-invoice">Print invoice</Button>
              </Link>
            )}
            {o.invoiceNumber && !cancelled && <WhatsAppBill order={o} onBill={setBill} />}
          </div>

          {canBill && (
            <div className="card p-5">
              <h2 className="mb-4 font-bold">Payment</h2>
              {paid ? (
                <div className="rounded-2xl bg-brand-50 p-4 text-sm" data-testid="payment-paid">
                  <div className="flex items-center gap-2 font-bold text-brand-800"><CheckCircle2 className="h-5 w-5" /> Paid by {PAYMENT_LABEL[o.paymentMethod]}</div>
                  {paidRecord && (
                    <div className="mt-2 space-y-0.5 text-brand-900/70">
                      <div>{paidRecord.verification === 'gateway' ? 'Verified by payment gateway' : 'Confirmed by staff (not verified by a payment gateway)'}{paidRecord.recordedByName ? ` · ${paidRecord.recordedByName}` : ''}</div>
                      <div>{formatDateTime(paidRecord.confirmedAt || paidRecord.createdAt)}</div>
                    </div>
                  )}
                </div>
              ) : pendingUpi ? (
                <div className="space-y-3" data-testid="upi-pending">
                  <p className="text-sm text-brand-900/70">A UPI payment of {formatINR2(o.totalAmount)} is waiting. Once the money has arrived, mark it received.</p>
                  <Button className="w-full" size="lg" icon={CheckCircle2} loading={busy === 'confirm'} onClick={() => run('confirm', () => paymentApi.confirm(pendingUpi.id, { transactionReference: 'UPI-STAFF' }), 'Payment recorded')} data-testid="confirm-upi">Mark received</Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    {METHODS.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => setMethod(m.value)}
                        className={`flex flex-col items-center gap-1 rounded-2xl border-2 px-2 py-3 text-sm font-bold transition ${method === m.value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-cream-300 bg-white text-brand-900/70 hover:border-cream-400'}`}
                        data-testid={`method-${m.value}`}
                      >
                        <m.icon className="h-5 w-5" /> {m.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-brand-900/55">
                    {`Records ${formatINR2(o.totalAmount)} received by ${PAYMENT_LABEL[method].toLowerCase()} and marks the bill paid. Then close the order.`}
                  </p>
                  <Button className="w-full" size="lg" loading={busy === 'pay'} onClick={() => run('pay', () => orderApi.pay(o.id, { paymentMethod: method, transactionReference: reference.trim() }), 'Payment recorded')} data-testid="record-payment">
                    {`Mark paid · ${formatINR2(o.totalAmount)}`}
                  </Button>
                </div>
              )}

              {!o.isClosed && (
                <div className="mt-4 border-t border-cream-200 pt-4">
                  <Button
                    variant="secondary"
                    className="w-full"
                    icon={Lock}
                    disabled={!(paid && o.orderStatus === 'served')}
                    loading={busy === 'close'}
                    onClick={() => run('close', () => orderApi.close(o.id), 'Order closed, table released')}
                    data-testid="close-order"
                  >
                    Close order
                  </Button>
                  {!(paid && o.orderStatus === 'served') && <p className="mt-1.5 text-center text-xs text-brand-900/50">Available once the order is served and paid.</p>}
                </div>
              )}
            </div>
          )}
          {cancelled && !o.isClosed && (
            <Button variant="secondary" className="w-full" icon={Lock} loading={busy === 'close'} onClick={() => run('close', () => orderApi.close(o.id), 'Order closed')}>Close cancelled order</Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        danger
        title={`Delete order ${o.orderNumber}?`}
        message="This permanently removes the order, its bill and payment records. Reports and totals will no longer include it. This cannot be undone."
        confirmLabel="Delete permanently"
        loading={busy === 'delete'}
        onConfirm={async () => {
          const res = await run('delete', () => orderApi.remove(o.id));
          if (res) {
            toast.success(`Order ${o.orderNumber} deleted`);
            navigate('/admin/orders', { replace: true });
          }
        }}
      />
      <CancelOrderDialog order={cancelOpen ? o : null} onClose={() => setCancelOpen(false)} onCancelled={() => load()} />
    </>
  );
}

const toLocalMobile = (v) => {
  let d = String(v || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
};

const res_warn = (r) => (r.warning
  ? <p className="text-red-700">Could not send through the WhatsApp Business API. Tap <strong>Open WhatsApp</strong> below to send it yourself.</p>
  : <p>WhatsApp should open with the bill typed in. Press <strong>Send</strong> there.</p>);

/** Optional: send the bill to the customer's WhatsApp (number from the order, or typed here). */
function WhatsAppBill({ order: o, onBill }) {
  const [phone, setPhone] = useState(o.customerPhone || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [cloud, setCloud] = useState(null); // WhatsApp Business API ready: the server sends it, no tab to open

  useEffect(() => {
    setPhone((p) => p || o.customerPhone || '');
  }, [o.customerPhone]);
  useEffect(() => {
    settingsApi.whatsapp().then((w) => setCloud(!!w.enabled)).catch(() => setCloud(false));
  }, []);

  const send = async () => {
    if (!toLocalMobile(phone)) {
      setErr('Enter a valid 10-digit mobile number');
      return;
    }
    setErr('');
    setBusy(true);
    // Link mode: open the tab right away (inside the tap) so phones do not block it as a pop-up.
    const win = cloud ? null : window.open('', '_blank');
    try {
      const res = await orderApi.sendWhatsApp(o.id, phone.trim());
      setResult(res);
      if (res.bill) onBill(res.bill);
      if (res.mode === 'cloud') {
        win?.close();
        toast.success(`Bill sent on WhatsApp to ${res.phone}`);
      } else {
        if (res.warning) toast.error(res.warning, { duration: 8000 });
        if (win) {
          win.opener = null;
          win.location.href = res.waUrl;
        }
      }
    } catch (e) {
      win?.close();
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(result.billUrl);
      toast.success('Bill link copied');
    } catch {
      toast.error('Could not copy. Long-press the link to copy it.');
    }
  };

  return (
    <div className="mt-4 rounded-2xl border border-cream-300 bg-cream-50 p-3.5" data-testid="whatsapp-bill">
      <div className="flex items-center gap-2 text-sm font-bold text-brand-900">
        <MessageCircle className="h-4 w-4 text-[#1F8A4C]" /> Send bill on WhatsApp <span className="font-normal text-brand-900/50">(optional)</span>
      </div>
      <div className="mt-2.5 flex gap-2">
        <Input
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => { setPhone(e.target.value); setErr(''); }}
          placeholder="Customer's 10-digit number"
          aria-label="Customer WhatsApp number"
          data-testid="whatsapp-phone"
        />
        <Button className="shrink-0 !bg-[#1F8A4C] hover:!bg-[#18743F]" icon={Send} loading={busy} onClick={send} data-testid="whatsapp-send">Send</Button>
      </div>
      {err && <p className="field-error" data-testid="whatsapp-error">{err}</p>}
      {result && result.mode !== 'cloud' && (
        <div className="mt-2.5 space-y-1.5 text-xs text-brand-900/70" data-testid="whatsapp-result">
          {res_warn(result)}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <a href={result.waUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline" data-testid="whatsapp-open">{result.warning ? 'Open WhatsApp' : 'Open WhatsApp again'}</a>
            <button type="button" onClick={copyLink} className="font-semibold text-brand-700 underline">Copy bill link</button>
          </div>
        </div>
      )}
      {result && result.mode === 'cloud' && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[#1F8A4C]" data-testid="whatsapp-sent"><CheckCircle2 className="h-4 w-4" /> Sent to {result.phone} from your WhatsApp Business number.</p>
      )}
      {!result && o.billSharedAt && (
        <p className="mt-2 text-xs text-brand-900/55" data-testid="whatsapp-last">
          {o.billSharedVia === 'cloud' ? `Sent by WhatsApp Business API${o.billShareAuto ? ' automatically after payment' : ''}` : 'Last opened in WhatsApp'} · {formatDateTime(o.billSharedAt)}
        </p>
      )}
      {!result && o.billShareError && o.billSharedVia !== 'cloud' && (
        <p className="mt-2 text-xs text-red-700" data-testid="whatsapp-auto-error">Automatic send failed: {o.billShareError}</p>
      )}
      {!result && !o.billSharedAt && !o.billShareError && (
        <p className="mt-2 text-xs text-brand-900/55">
          Only if the customer wants it. {cloud ? 'It goes straight from your WhatsApp Business number, with a private link to view or save the bill.' : 'They get the bill and a private link to view or save it.'}
        </p>
      )}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between text-brand-900/75">
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
