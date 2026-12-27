import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { publicApi } from '../../services/endpoints';
import { errorMessage } from '../../services/api';
import { LogoMark } from '../../components/Logo';
import VegMark from '../../components/VegMark';
import { Button, Spinner } from '../../components/ui';
import LanguageToggle from '../../components/LanguageToggle';
import FoodRatingCard from '../../components/FoodRatingCard';
import { formatDateTime, formatINR2, PAYMENT_LABEL } from '../../utils/format';

/** The customer's own bill, opened from the private link sent on WhatsApp. "Save as PDF" uses the phone's print dialog. */
export default function PublicBillPage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    publicApi.bill(token).then(setData).catch((e) => setError(errorMessage(e)));
  }, [token]);

  useEffect(() => {
    if (data) document.title = `Bill ${data.bill.invoiceNumber || data.bill.orderNumber} · ${data.restaurant.name}`;
  }, [data]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream-100 p-6 text-center">
        <div className="card max-w-sm p-6">
          <LogoMark className="mx-auto h-12 w-12" />
          <p className="mt-3 font-bold text-brand-950">This bill link is not valid</p>
          <p className="mt-1 text-sm text-brand-900/60">Please ask the restaurant to send it again.</p>
        </div>
      </div>
    );
  }
  if (!data) return <Spinner />;
  const { bill: b, restaurant: r } = data;
  const paid = b.paymentStatus === 'paid';

  return (
    <div className="min-h-screen bg-cream-100 px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto max-w-[440px]" data-testid="public-bill">
        <div className="overflow-hidden rounded-3xl bg-white shadow-lift print:rounded-none print:shadow-none">
          <div className="bg-brand-800 px-6 py-5 text-center text-cream-50 print:bg-white print:text-black">
            <LogoMark className="mx-auto h-12 w-12" />
            <div className="mt-2 text-lg font-extrabold">{r.name}</div>
            {r.address && <div className="text-xs opacity-80">{r.address}</div>}
            {r.phone && <div className="text-xs opacity-80">Phone: {r.phone}</div>}
          </div>

          <div className="px-6 py-5 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-brand-900/50">Bill</div>
                <div className="font-mono font-bold" data-testid="public-bill-number">{b.invoiceNumber || b.orderNumber}</div>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${paid ? 'bg-brand-50 text-brand-800' : 'bg-amber-50 text-amber-800'}`}>
                {paid ? `Paid · ${PAYMENT_LABEL[b.paymentMethod] || ''}` : 'Payment pending'}
              </span>
            </div>
            <div className="mt-2 text-xs text-brand-900/60">
              {b.customerName} · Table {b.tableNumber} · {formatDateTime(b.billGeneratedAt || b.createdAt)}
            </div>

            <table className="mt-4 w-full">
              <tbody className="divide-y divide-cream-200">
                {b.items.map((i, idx) => (
                  <tr key={idx}>
                    <td className="py-2 pr-2">
                      <span className="inline-flex items-center gap-2 font-semibold"><VegMark veg={i.isVegetarian} /> {i.name}</span>
                      <div className="text-xs text-brand-900/55">{i.quantity} × {formatINR2(i.price)}{i.notes ? ` · ${i.notes}` : ''}</div>
                    </td>
                    <td className="py-2 text-right font-semibold tabular-nums">{formatINR2(i.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <dl className="mt-3 space-y-1 border-t border-dashed border-cream-300 pt-3 text-brand-900/75">
              <Line label="Subtotal" value={b.subtotal} />
              {b.discount > 0 && <Line label={`${{ christmas: "Santa's Christmas gift", newyear: 'New Year 2027 gift' }[b.discountSource] || 'Game discount'} (${b.discountRate}%)`} value={-b.discount} />}
              {b.serviceCharge > 0 && <Line label={`Service charge (${b.serviceChargeRate}%)`} value={b.serviceCharge} />}
              {b.tax > 0 && <Line label={`GST (${b.gstRate}%)`} value={b.tax} />}
              {b.roundOff !== 0 && <Line label="Round off" value={b.roundOff} />}
            </dl>
            <div className="mt-2 flex items-center justify-between border-t border-dashed border-cream-300 pt-2 text-lg font-extrabold text-brand-950">
              <span>Total</span><span className="tabular-nums" data-testid="public-bill-total">{formatINR2(b.totalAmount)}</span>
            </div>
            {r.invoiceFooter && <p className="mt-5 text-center text-sm text-brand-900/70">{r.invoiceFooter}</p>}
          </div>
        </div>
        <div className="no-print mt-4">
          <div className="mb-2 flex justify-end"><LanguageToggle /></div>
          <FoodRatingCard
            className="mb-4"
            highlight={!b.feedback}
            given={b.feedback}
            submit={async (body) => {
              const res = await publicApi.billFeedback(token, body);
              setData((d) => ({ ...d, bill: { ...d.bill, feedback: res.feedback } }));
            }}
          />
          <Button className="w-full" variant="secondary" icon={Download} onClick={() => window.print()}>Save as PDF / Print</Button>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value }) {
  return (
    <div className="flex justify-between"><dt>{label}</dt><dd className="tabular-nums">{formatINR2(value)}</dd></div>
  );
}
