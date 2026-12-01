import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FileDown, FileText, Gamepad2, IndianRupee, Percent, ReceiptText, Wallet } from 'lucide-react';
import { PageHeader } from '../../layouts/AdminLayout';
import StatCard from '../../components/StatCard';
import { RevenueBarChart } from '../../components/charts/Charts';
import { Button, Input, Spinner, Tabs, EmptyState } from '../../components/ui';
import { reportApi, settingsApi } from '../../services/endpoints';
import { downloadReportPdf } from '../../utils/reportPdf';
import { downloadFile, errorMessage } from '../../services/api';
import { formatINR, todayKey, PAYMENT_LABEL } from '../../utils/format';

const dayShort = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function ReportsPage() {
  const [type, setType] = useState('daily');
  const [date, setDate] = useState(todayKey());
  const [month, setMonth] = useState(todayKey().slice(0, 7));
  const [report, setReport] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [restaurant, setRestaurant] = useState(null);

  useEffect(() => {
    settingsApi.get().then(setRestaurant).catch(() => {});
  }, []);

  useEffect(() => {
    let stale = false;
    setReport(null);
    const p = type === 'daily' ? reportApi.daily(date) : type === 'weekly' ? reportApi.weekly(date) : reportApi.monthly(month);
    p.then((r) => { if (!stale) setReport(r); }).catch((e) => { if (!stale) toast.error(errorMessage(e)); });
    return () => { stale = true; };
  }, [type, date, month]);

  const exportCsv = async () => {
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
    if (!current) return;
    setPdfBusy(true);
    try {
      await downloadReportPdf(current, restaurant || {});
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
            <Button icon={FileText} onClick={exportPdf} loading={pdfBusy} disabled={!current} data-testid="export-pdf">Download PDF</Button>
            <Button variant="secondary" icon={FileDown} onClick={exportCsv} loading={exporting} disabled={!current} data-testid="export-csv">Export CSV</Button>
          </div>
        )}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Tabs value={type} onChange={setType} tabs={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} />
        {type === 'monthly' ? (
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto" aria-label="Month" />
        ) : (
          <label className="flex items-center gap-2 text-sm font-semibold text-brand-900/70">
            {type === 'weekly' ? 'Week ending' : 'Date'}
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-auto" />
          </label>
        )}
        {current && <span className="text-sm text-brand-900/50">{current.period.label}</span>}
      </div>

      {!current ? (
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
