import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FileDown, FileSpreadsheet, FileText, Gamepad2, IndianRupee, Percent, ReceiptText, Star, Wallet } from 'lucide-react';
import { PageHeader } from '../../layouts/AdminLayout';
import StatCard from '../../components/StatCard';
import { RevenueBarChart } from '../../components/charts/Charts';
import { Button, Input, Spinner, Tabs, EmptyState } from '../../components/ui';
import { reportApi, settingsApi } from '../../services/endpoints';
import { downloadDayWisePdf, downloadReportPdf } from '../../utils/reportPdf';
import { dayWiseCsv, dayWiseFileName, fetchDayWise, MAX_DAYS, rangeError } from '../../utils/dayWiseReport';
import { saveBlob } from '../../services/nativeApp';
import { downloadFile, errorMessage } from '../../services/api';
import { formatINR, todayKey, PAYMENT_LABEL } from '../../utils/format';

const dayLong = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayShort = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function ReportsPage() {
  const [type, setType] = useState('daily');
  const [date, setDate] = useState(todayKey());
  const [month, setMonth] = useState(todayKey().slice(0, 7));
  const [report, setReport] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [restaurant, setRestaurant] = useState(null);
  const [from, setFrom] = useState(`${todayKey().slice(0, 8)}01`);
  const [to, setTo] = useState(todayKey());
  const [dayWise, setDayWise] = useState(null);
  const [dayWiseLoading, setDayWiseLoading] = useState(false);
  const isDayWise = type === 'daywise';
  const badRange = isDayWise ? rangeError(from, to) : null;

  useEffect(() => {
    settingsApi.get().then(setRestaurant).catch(() => {});
  }, []);

  useEffect(() => {
    if (type === 'daywise') return undefined;
    let stale = false;
    setReport(null);
    const p = type === 'daily' ? reportApi.daily(date) : type === 'weekly' ? reportApi.weekly(date) : reportApi.monthly(month);
    p.then((r) => { if (!stale) setReport(r); }).catch((e) => { if (!stale) toast.error(errorMessage(e)); });
    return () => { stale = true; };
  }, [type, date, month]);

  // Day-wise: built in the browser from the order list, so it needs no server update.
  useEffect(() => {
    if (!isDayWise) return undefined;
    setDayWise(null);
    if (badRange) return undefined;
    let stale = false;
    setDayWiseLoading(true);
    fetchDayWise(from, to)
      .then((r) => { if (!stale) setDayWise(r); })
      .catch((e) => { if (!stale) toast.error(errorMessage(e)); })
      .finally(() => { if (!stale) setDayWiseLoading(false); });
    return () => { stale = true; };
  }, [isDayWise, from, to, badRange]);

  const dayWiseReady = isDayWise && dayWise && dayWise.from === from && dayWise.to === to ? dayWise : null;

  const exportDayWiseCsv = async () => {
    const blob = new Blob([dayWiseCsv(dayWiseReady)], { type: 'text/csv;charset=utf-8' });
    const name = dayWiseFileName(dayWiseReady, 'csv');
    if (await saveBlob(blob, name)) return; // inside the Android staff app
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const exportCsv = async () => {
    if (isDayWise) return exportDayWiseCsv().catch((e) => toast.error(errorMessage(e)));
    setExporting(true);
    try {
      const params = type === 'daily' ? { date } : type === 'weekly' ? { end: date } : { month };
      await downloadFile(`/reports/${type}`, `krishna-dine-${type}-${type === 'monthly' ? month : date}.csv`, { ...params, format: 'csv' });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const exportPdf = async () => {
    if (isDayWise ? !dayWiseReady : !current) return;
    setPdfBusy(true);
    try {
      if (isDayWise) await downloadDayWisePdf(dayWiseReady, restaurant || {});
      else await downloadReportPdf(current, restaurant || {});
    } catch (e) {
      toast.error(errorMessage(e) || 'Could not create the PDF');
    } finally {
      setPdfBusy(false);
    }
  };

  // Only show a report that belongs to the selected tab (the previous tab's data must never be drawn with the new layout).
  const current = report && report.type === type ? report : null;
  const s = current?.summary;
  const chartData = current ? (type === 'daily' ? (current.hourly || []).filter((h) => h.hour >= 6 || h.orders > 0) : current.daily || []) : [];

  return (
    <>
      <PageHeader title="Reports" description="Sales, orders and popular dishes. No GST is charged; cancelled orders are excluded from sales." actions={(
          <div className="flex flex-wrap gap-2">
            <Button icon={FileText} onClick={exportPdf} loading={pdfBusy} disabled={isDayWise ? !dayWiseReady : !current} data-testid="export-pdf">Download PDF</Button>
            <Button variant="secondary" icon={isDayWise ? FileSpreadsheet : FileDown} onClick={exportCsv} loading={exporting} disabled={isDayWise ? !dayWiseReady : !current} data-testid="export-csv">{isDayWise ? 'Download Excel (CSV)' : 'Export CSV'}</Button>
          </div>
        )}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Tabs value={type} onChange={setType} tabs={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'daywise', label: 'Day-wise' }]} />
        {isDayWise ? (
          <>
            <label className="flex items-center gap-2 text-sm font-semibold text-brand-900/70">
              From
              <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="w-auto" data-testid="daywise-from" />
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-brand-900/70">
              To
              <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-auto" data-testid="daywise-to" />
            </label>
            <span className="text-sm text-brand-900/50">Up to {MAX_DAYS} days · India time</span>
          </>
        ) : type === 'monthly' ? (
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto" aria-label="Month" />
        ) : (
          <label className="flex items-center gap-2 text-sm font-semibold text-brand-900/70">
            {type === 'weekly' ? 'Week ending' : 'Date'}
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />
          </label>
        )}
        {!isDayWise && current && <span className="text-sm text-brand-900/50">{current.period.label}</span>}
      </div>

      {isDayWise ? (
        <DayWiseTable report={dayWiseReady} loading={dayWiseLoading} error={badRange} />
      ) : !current ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="Total orders" value={s.totalOrders} icon={ReceiptText} hint={`${s.completedOrders} served · ${s.cancelledOrders} cancelled`} />
            <StatCard label="Gross sales" value={formatINR(s.revenue)} icon={IndianRupee} tone="gold" hint={`Avg. ${formatINR(s.averageOrderValue)} per order`} />
            {s.discount > 0 ? (
              <StatCard label="Game discounts" value={formatINR(s.discount)} icon={Gamepad2} tone="blue" hint={`${s.discountedOrders} order${s.discountedOrders === 1 ? '' : 's'} won a discount${s.serviceCharge > 0 ? ` · service charge ${formatINR(s.serviceCharge)}` : ''}`} />
            ) : (
              <StatCard label="Service charge" value={formatINR(s.serviceCharge)} icon={Percent} tone="blue" hint="Collected on bills" />
            )}
            <StatCard label="Collected" value={formatINR(s.collected)} icon={Wallet} tone="green" hint={`${formatINR(s.outstanding)} outstanding`} />
          </div>
          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="card p-5 xl:col-span-2">
              <h2 className="font-bold">{type === 'daily' ? 'Sales by hour' : 'Sales by day'}</h2>
              <p className="mb-4 text-xs text-brand-900/50">Hover a bar for details</p>
              <RevenueBarChart data={chartData} xKey={type === 'daily' ? 'label' : 'date'} xFormatter={type === 'daily' ? undefined : dayShort} />
            </div>
            <div className="card p-5">
              <h2 className="mb-4 font-bold">Payments collected</h2>
              <ul className="space-y-3">
                {current.paymentMethods.map((m) => (
                  <li key={m.method} className="flex items-center justify-between text-sm">
                    <span className="font-semibold">{PAYMENT_LABEL[m.method]}</span>
                    <span className="tabular-nums text-brand-900/70">{m.orders} · <span className="font-bold text-brand-950">{formatINR(m.amount)}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="card mt-6 overflow-x-auto">
            <div className="px-5 py-4 font-bold">Popular menu items</div>
            {current.topItems.length === 0 ? (
              <EmptyState title="No items sold in this period" className="py-8" />
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-cream-100 text-left text-xs font-bold uppercase tracking-wider text-brand-900/50">
                  <tr><th className="px-5 py-2.5">#</th><th className="px-3 py-2.5">Item</th><th className="px-3 py-2.5 text-right">Quantity</th><th className="px-5 py-2.5 text-right">Sales</th></tr>
                </thead>
                <tbody className="divide-y divide-cream-200">
                  {current.topItems.map((t, i) => (
                    <tr key={t.menuItemId}><td className="px-5 py-2.5 text-brand-900/50">{i + 1}</td><td className="px-3 py-2.5 font-semibold">{t.name}</td><td className="px-3 py-2.5 text-right tabular-nums">{t.quantity}</td><td className="px-5 py-2.5 text-right tabular-nums">{formatINR(t.revenue)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {type !== 'daily' && (
            <div className="card mt-6 overflow-x-auto">
              <div className="px-5 py-4 font-bold">Day by day</div>
              <table className="w-full text-sm">
                <thead className="bg-cream-100 text-left text-xs font-bold uppercase tracking-wider text-brand-900/50">
                  <tr><th className="px-5 py-2.5">Date</th><th className="px-3 py-2.5 text-right">Orders</th><th className="px-3 py-2.5 text-right">Cancelled</th><th className="px-5 py-2.5 text-right">Sales</th></tr>
                </thead>
                <tbody className="divide-y divide-cream-200">
                  {current.daily.map((d) => (
                    <tr key={d.date}><td className="px-5 py-2.5">{dayShort(d.date)}</td><td className="px-3 py-2.5 text-right tabular-nums">{d.orders}</td><td className="px-3 py-2.5 text-right tabular-nums">{d.cancelled}</td><td className="px-5 py-2.5 text-right font-semibold tabular-nums">{formatINR(d.revenue)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

function DayWiseTable({ report, loading, error }) {
  if (error) return <EmptyState title={error} className="py-10" />;
  if (!report || loading) return <Spinner />;
  const t = report.total;
  const stars = (d) => (d.rating == null ? <span className="text-brand-900/30">-</span> : <span className="inline-flex items-center gap-1">{d.rating}<Star size={12} className="fill-gold-500 text-gold-500" /><span className="text-xs text-brand-900/40">({d.ratings})</span></span>);
  const cell = 'px-3 py-2.5 text-right tabular-nums';
  return (
    <>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Orders" value={t.orders} icon={ReceiptText} hint={`${t.cancelled} cancelled · ${report.rows.length} days`} />
        <StatCard label="Sales" value={formatINR(t.sales)} icon={IndianRupee} tone="gold" hint={`Avg. ${formatINR(t.averageOrder)} per order`} />
        <StatCard label="Collected" value={formatINR(t.collected)} icon={Wallet} tone="green" hint={`Cash ${formatINR(t.cash)} · UPI ${formatINR(t.upi)}`} />
        <StatCard label="Avg rating" value={t.rating == null ? '-' : `${t.rating} / 5`} icon={Star} tone="blue" hint={`${t.ratings} rating${t.ratings === 1 ? '' : 's'} · discounts ${formatINR(t.discount)}`} />
      </div>
      <div className="card mt-6 overflow-x-auto" data-testid="daywise-table">
        <div className="px-5 py-4 font-bold">Day-wise report</div>
        <table className="w-full whitespace-nowrap text-sm">
          <thead className="bg-cream-100 text-left text-xs font-bold uppercase tracking-wider text-brand-900/50">
            <tr>
              <th className="px-5 py-2.5">Date</th><th className="px-3 py-2.5 text-right">Orders</th><th className="px-3 py-2.5 text-right">Cancelled</th>
              <th className="px-3 py-2.5 text-right">Sales</th><th className="px-3 py-2.5 text-right">Cash</th><th className="px-3 py-2.5 text-right">UPI</th>
              <th className="px-3 py-2.5 text-right">Discount</th><th className="px-3 py-2.5 text-right">Outstanding</th><th className="px-5 py-2.5 text-right">Rating</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-cream-200">
            {report.rows.map((d) => (
              <tr key={d.date} className={d.orders || d.cancelled ? '' : 'text-brand-900/40'}>
                <td className="px-5 py-2.5">{dayLong(d.date)}</td><td className={cell}>{d.orders}</td><td className={cell}>{d.cancelled}</td>
                <td className={`${cell} font-semibold`}>{formatINR(d.sales)}</td><td className={cell}>{formatINR(d.cash)}</td><td className={cell}>{formatINR(d.upi)}</td>
                <td className={cell}>{d.discount ? formatINR(d.discount) : '-'}</td><td className={cell}>{d.outstanding ? formatINR(d.outstanding) : '-'}</td><td className="px-5 py-2.5 text-right">{stars(d)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-cream-300 bg-cream-100 font-bold">
            <tr>
              <td className="px-5 py-3">Total</td><td className={cell}>{t.orders}</td><td className={cell}>{t.cancelled}</td>
              <td className={cell}>{formatINR(t.sales)}</td><td className={cell}>{formatINR(t.cash)}</td><td className={cell}>{formatINR(t.upi)}</td>
              <td className={cell}>{formatINR(t.discount)}</td><td className={cell}>{formatINR(t.outstanding)}</td><td className="px-5 py-3 text-right">{stars(t)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
