import logoUrl from '../assets/logo.png';
import { PAYMENT_LABEL } from './format';
import { saveBlob } from '../services/nativeApp';
import { dayWiseFileName } from './dayWiseReport';

// Brown theme colours (same values as tailwind.config.js), as RGB for jsPDF.
const BRAND = [92, 54, 38]; // brand-800
const BRAND_DARK = [46, 29, 22]; // brand-950
const MUTED = [116, 64, 42]; // brand-700
const CREAM = [251, 243, 236]; // cream-100
const CREAM_LINE = [235, 213, 195]; // cream-300
const GOLD = [201, 139, 92]; // gold-500

const TITLES = { daily: 'Daily sales report', weekly: 'Weekly sales report', monthly: 'Monthly sales report' };

// jsPDF's built-in fonts have no rupee sign, so amounts are written as "Rs. 1,234.50".
const num = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const rs = (n) => `Rs. ${num.format(Number(n) || 0)}`;
// Built-in fonts only cover Latin-1; drop anything else (e.g. Devanagari) rather than print garbage.
const safe = (t) => String(t ?? '').replace(/[^\x20-\x7E -ÿ]/g, '').trim() || '-';

const longDate = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortDate = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function periodText(report) {
  if (report.type === 'monthly') return monthName(report.period.label);
  if (report.type === 'weekly') {
    const [from, to] = report.period.label.split(' to ');
    return `${shortDate(from)} to ${shortDate(to)}`;
  }
  return longDate(report.period.label);
}

export function reportPdfName(report) {
  return `krishna-dine-${report.type}-report-${report.period.label.replace(/\s+to\s+/, '_to_').replace(/\s+/g, '_')}.pdf`;
}

async function loadLogo() {
  try {
    const blob = await (await fetch(logoUrl)).blob();
    return await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function drawHeader(doc, logo, restaurant) {
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 34, 'F');
  if (logo) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, 7, 20, 20, 3, 3, 'F');
    doc.addImage(logo, 'PNG', M + 1, 8, 18, 18);
  }
  const tx = logo ? M + 25 : M;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(safe(restaurant.restaurantName || 'Krishna Hotel and Restaurant'), tx, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const contact = [restaurant.address, restaurant.phone && `Phone: ${restaurant.phone}`].filter(Boolean).map(safe).join('  |  ');
  if (contact) doc.text(contact, tx, 21, { maxWidth: W - tx - M });
  doc.setTextColor(...GOLD.map((c) => Math.min(255, c + 40)));
  doc.setFont('helvetica', 'bold');
  doc.text('KRISHNA DINE', tx, 28);
}

function drawFooter(doc, note = 'No GST is charged. Cancelled orders are excluded from sales.') {
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  const pages = doc.getNumberOfPages();
  const H = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...CREAM_LINE);
    doc.line(M, H - 12, W - M, H - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(note, M, H - 7);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 7, { align: 'right' });
  }
}

/** Builds the report PDF (A4 portrait) and returns the jsPDF document. jsPDF is loaded on demand to keep the main bundle small. */
export async function buildReportPdf(report, restaurant = {}) {
  const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([import('jspdf'), import('jspdf-autotable'), loadLogo()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  const s = report.summary;

  drawHeader(doc, logo, restaurant);

  // Title
  let y = 46;
  doc.setTextColor(...BRAND_DARK);
  doc.setFontSize(18);
  doc.text(TITLES[report.type] || 'Sales report', M, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(periodText(report), M, y + 6);
  const gen = new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  doc.text(`Generated ${gen}`, W - M, y + 6, { align: 'right' });

  // Summary tiles
  y += 13;
  const tiles = [
    ['Total orders', String(s.totalOrders), `${s.completedOrders} served, ${s.cancelledOrders} cancelled`],
    ['Gross sales', rs(s.revenue), `Avg. ${rs(s.averageOrderValue)} per order`],
    s.discount > 0
      ? ['Game discounts', rs(s.discount), `${s.discountedOrders} order${s.discountedOrders === 1 ? '' : 's'} won a discount`]
      : ['Service charge', rs(s.serviceCharge), 'Collected on bills'],
    ['Collected', rs(s.collected), `${rs(s.outstanding)} outstanding`],
  ];
  const gap = 4;
  const tw = (W - 2 * M - gap * 3) / 4;
  tiles.forEach(([label, value, hint], i) => {
    const x = M + i * (tw + gap);
    doc.setFillColor(...CREAM);
    doc.setDrawColor(...CREAM_LINE);
    doc.roundedRect(x, y, tw, 24, 2, 2, 'FD');
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...MUTED);
    doc.text(label.toUpperCase(), x + 3, y + 6);
    doc.setFontSize(13);
    doc.setTextColor(...BRAND_DARK);
    doc.text(value, x + 3, y + 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(hint, x + 3, y + 20, { maxWidth: tw - 5 });
  });
  y += 32;

  const table = (title, head, body, opts = {}) => {
    if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...BRAND_DARK);
    doc.text(title, M, y);
    autoTable(doc, {
      startY: y + 3,
      head: [head],
      body,
      margin: { left: M, right: M, top: 18 },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.2, textColor: BRAND_DARK, lineColor: CREAM_LINE, lineWidth: 0.2 },
      headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [255, 251, 247] },
      footStyles: { fillColor: CREAM, textColor: BRAND_DARK, fontStyle: 'bold' },
      ...opts,
    });
    y = doc.lastAutoTable.finalY + 10;
  };
  const right = (cols) => Object.fromEntries(cols.map((c) => [c, { halign: 'right' }]));

  if (report.daily) {
    const t = report.daily.reduce((a, d) => ({ orders: a.orders + d.orders, cancelled: a.cancelled + d.cancelled, revenue: a.revenue + d.revenue }), { orders: 0, cancelled: 0, revenue: 0 });
    table(
      'Day by day',
      ['Date', 'Orders', 'Cancelled', 'Sales'],
      report.daily.map((d) => [longDate(d.date), d.orders, d.cancelled, rs(d.revenue)]),
      { columnStyles: right([1, 2, 3]), foot: [['Total', t.orders, t.cancelled, rs(t.revenue)]] },
    );
  }
  if (report.hourly) {
    const rows = report.hourly.filter((h) => h.orders > 0);
    if (rows.length) table('Sales by hour', ['Hour', 'Orders', 'Sales'], rows.map((h) => [h.label, h.orders, rs(h.revenue)]), { columnStyles: right([1, 2]) });
  }
  table(
    'Popular menu items',
    ['#', 'Item', 'Quantity', 'Sales'],
    report.topItems.length ? report.topItems.map((t, i) => [i + 1, safe(t.name), t.quantity, rs(t.revenue)]) : [['', 'No items sold in this period', '', '']],
    { columnStyles: { 0: { cellWidth: 10 }, ...right([2, 3]) } },
  );
  table(
    'Payments collected',
    ['Method', 'Bills', 'Amount'],
    report.paymentMethods.map((m) => [PAYMENT_LABEL[m.method] || m.method, m.orders, rs(m.amount)]),
    { columnStyles: right([1, 2]), foot: [['Total', report.paymentMethods.reduce((a, m) => a + m.orders, 0), rs(report.paymentMethods.reduce((a, m) => a + m.amount, 0))]] },
  );

  drawFooter(doc);
  return doc;
}

export async function downloadReportPdf(report, restaurant) {
  const doc = await buildReportPdf(report, restaurant);
  if (await saveBlob(doc.output('blob'), reportPdfName(report))) return; // inside the Android staff app
  doc.save(reportPdfName(report));
}

/** Day-wise report (A4 landscape): one row per day for the chosen dates, with a total row. */
export async function buildDayWisePdf(r, restaurant = {}) {
  const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([import('jspdf'), import('jspdf-autotable'), loadLogo()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  const t = r.total;
  drawHeader(doc, logo, restaurant);

  let y = 46;
  doc.setTextColor(...BRAND_DARK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Day-wise sales report', M, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(`${shortDate(r.from)} to ${shortDate(r.to)}  (${r.rows.length} day${r.rows.length === 1 ? '' : 's'}, India time)`, M, y + 6);
  const gen = new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  doc.text(`Generated ${gen}`, W - M, y + 6, { align: 'right' });

  const stars = (d) => (d.rating == null ? '-' : `${d.rating} (${d.ratings})`);
  autoTable(doc, {
    startY: y + 12,
    head: [['Date', 'Orders', 'Cancelled', 'Sales', 'Cash', 'UPI', 'Game discount', 'Collected', 'Outstanding', 'Avg rating']],
    body: r.rows.map((d) => [longDate(d.date), d.orders, d.cancelled, rs(d.sales), rs(d.cash), rs(d.upi), d.discount ? rs(d.discount) : '-', rs(d.collected), d.outstanding ? rs(d.outstanding) : '-', stars(d)]),
    foot: [['Total', t.orders, t.cancelled, rs(t.sales), rs(t.cash), rs(t.upi), rs(t.discount), rs(t.collected), rs(t.outstanding), stars(t)]],
    showFoot: 'lastPage',
    margin: { left: M, right: M, top: 18, bottom: 18 },
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2, textColor: BRAND_DARK, lineColor: CREAM_LINE, lineWidth: 0.2 },
    headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold', halign: 'right' },
    alternateRowStyles: { fillColor: [255, 251, 247] },
    footStyles: { fillColor: CREAM, textColor: BRAND_DARK, fontStyle: 'bold', halign: 'right' },
    columnStyles: { 0: { halign: 'left', cellWidth: 38 }, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => [c, { halign: 'right' }])) },
    didParseCell: (h) => { if (h.column.index === 0) h.cell.styles.halign = 'left'; },
  });
  y = doc.lastAutoTable.finalY + 8;
  if (y > doc.internal.pageSize.getHeight() - 28) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(`Average order: ${rs(t.averageOrder)}.  Avg rating shows stars out of 5 with the number of ratings in brackets.`, M, y);

  drawFooter(doc, 'No GST is charged. Cancelled orders are excluded from sales. Cash and UPI are bills marked paid.');
  return doc;
}

export async function downloadDayWisePdf(r, restaurant) {
  const doc = await buildDayWisePdf(r, restaurant);
  const name = dayWiseFileName(r, 'pdf');
  if (await saveBlob(doc.output('blob'), name)) return; // inside the Android staff app
  doc.save(name);
}
