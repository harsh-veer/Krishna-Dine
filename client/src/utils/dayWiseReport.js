import { orderApi } from '../services/endpoints';
import { todayKey } from './format';

/** Longest range the owner can pick at once (keeps the download quick on a phone). */
export const MAX_DAYS = 92;

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Every "YYYY-MM-DD" from `from` to `to`, both included. */
export function dateKeys(from, to) {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`) && out.length <= MAX_DAYS; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function rangeError(from, to) {
  if (!from || !to) return 'Pick both dates';
  if (from > to) return '"From" date must be before "To" date';
  if (dateKeys(from, to).length > MAX_DAYS) return `Pick ${MAX_DAYS} days or fewer`;
  return null;
}

async function fetchOrders(from, to) {
  const all = [];
  for (let page = 1; page <= 100; page += 1) {
    const res = await orderApi.list({ from, to, page, limit: 200 });
    all.push(...(res.data || []));
    if (page >= (res.meta?.pages || 1)) break;
  }
  return all;
}

const emptyDay = (date) => ({ date, orders: 0, cancelled: 0, sales: 0, cash: 0, upi: 0, discount: 0, collected: 0, outstanding: 0, ratingSum: 0, ratings: 0, rating: null });

/**
 * One row per day (India time) with orders, sales, cash, UPI, game discounts and average rating, plus a total row.
 * Works from the staff order list, so it needs no server change. Same rules as the other reports:
 * cancelled orders are left out of sales, and money counts as collected once the bill is marked paid.
 */
export function buildDayWise(orders, from, to) {
  const days = new Map(dateKeys(from, to).map((k) => [k, emptyDay(k)]));
  for (const o of orders) {
    const d = days.get(o.localDate || todayKey(new Date(o.createdAt)));
    if (!d) continue;
    const cancelled = o.orderStatus === 'cancelled';
    const amount = Number(o.totalAmount) || 0;
    if (cancelled) d.cancelled += 1;
    else {
      d.orders += 1;
      d.sales += amount;
      d.discount += Number(o.discount) || 0;
    }
    if (o.paymentStatus === 'paid') {
      d.collected += amount;
      if (o.paymentMethod === 'upi') d.upi += amount;
      else if (o.paymentMethod === 'cash') d.cash += amount;
    }
    if (o.feedback?.rating) {
      d.ratingSum += o.feedback.rating;
      d.ratings += 1;
    }
  }
  const rows = [...days.values()].map((d) => ({
    ...d,
    sales: r2(d.sales), cash: r2(d.cash), upi: r2(d.upi), discount: r2(d.discount), collected: r2(d.collected),
    outstanding: r2(d.sales - d.collected),
    rating: d.ratings ? Math.round((d.ratingSum / d.ratings) * 10) / 10 : null,
  }));
  const t = rows.reduce((a, d) => {
    Object.keys(a).forEach((k) => { a[k] += d[k]; });
    return a;
  }, { orders: 0, cancelled: 0, sales: 0, cash: 0, upi: 0, discount: 0, collected: 0, ratingSum: 0, ratings: 0 });
  const total = {
    ...t,
    sales: r2(t.sales), cash: r2(t.cash), upi: r2(t.upi), discount: r2(t.discount), collected: r2(t.collected),
    outstanding: r2(t.sales - t.collected),
    rating: t.ratings ? Math.round((t.ratingSum / t.ratings) * 10) / 10 : null,
    averageOrder: t.orders ? r2(t.sales / t.orders) : 0,
  };
  return { type: 'daywise', from, to, rows, total };
}

export async function fetchDayWise(from, to) {
  return buildDayWise(await fetchOrders(from, to), from, to);
}

export const dayWiseFileName = (r, ext) => `krishna-dine-day-wise-${r.from}_to_${r.to}.${ext}`;

/** CSV that opens straight in Excel / Google Sheets (BOM so Excel reads it as UTF-8). */
export function dayWiseCsv(r) {
  const head = ['Date', 'Day', 'Orders', 'Cancelled', 'Sales (INR)', 'Cash (INR)', 'UPI (INR)', 'Game discount (INR)', 'Collected (INR)', 'Outstanding (INR)', 'Avg rating', 'Ratings'];
  const day = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  const line = (cells) => cells.map((c) => {
    const s = String(c ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',');
  const row = (d, date, dayName) => line([date, dayName, d.orders, d.cancelled, d.sales, d.cash, d.upi, d.discount, d.collected, d.outstanding, d.rating ?? '', d.ratings]);
  const lines = [
    line([`Krishna Dine day-wise sales report: ${r.from} to ${r.to}`]),
    line(['Dates are India time (IST). Cancelled orders are not counted in sales. No GST is charged.']),
    '',
    line(head),
    ...r.rows.map((d) => row(d, d.date, day(d.date))),
    row(r.total, 'TOTAL', ''),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
