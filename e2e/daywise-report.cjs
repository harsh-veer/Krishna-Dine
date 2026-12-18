/* Browser check with a mocked API (only Vite :5173 needed): Reports > Day-wise shows one row per day with a total,
   and downloads as PDF and CSV. Usage: node e2e/daywise-report.cjs [outDir]   (CHROME=/path/to/chrome to use a system browser) */
const { chromium } = require('playwright');
const fs = require('fs');
const out = process.argv[2] || require('os').tmpdir();
const assert = (c, m) => { if (!c) throw new Error(m); };

// 3 days of orders, 1-3 Dec 2026, one of them on 2 Dec at 23:50 IST (= 18:20 UTC), one cancelled, one unpaid.
const mk = (i, localDate, createdAt, totalAmount, extra = {}) => ({ id: `o${i}`, _id: `o${i}`, orderNumber: `KD-${i}`, localDate, createdAt, totalAmount, orderStatus: 'served', paymentStatus: 'paid', paymentMethod: 'cash', discount: 0, feedback: null, ...extra });
const orders = [
  mk(1, '2026-12-01', '2026-12-01T07:00:00Z', 500),
  mk(2, '2026-12-01', '2026-12-01T09:00:00Z', 300, { paymentMethod: 'upi', discount: 15, feedback: { rating: 5 } }),
  mk(3, '2026-12-01', '2026-12-01T10:00:00Z', 200, { orderStatus: 'cancelled', paymentStatus: 'pending', paymentMethod: null }),
  mk(4, '2026-12-02', '2026-12-02T18:20:00Z', 420.5, { paymentMethod: 'upi', feedback: { rating: 4 } }),
  mk(5, '2026-12-02', '2026-12-02T12:00:00Z', 180, { paymentStatus: 'pending', paymentMethod: null, feedback: { rating: 3 } }),
];
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'admin@krishnadine.local', role: 'admin' };

(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  const listCalls = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/api/**', (r) => {
    const u = new URL(r.request().url()); const path = u.pathname.replace(/^\/api/, '');
    if (path === '/orders') {
      listCalls.push(Object.fromEntries(u.searchParams));
      const page = Number(u.searchParams.get('page')); const limit = Number(u.searchParams.get('limit'));
      // Pretend the page size is 2 so paging is exercised.
      const size = Math.min(limit, 2);
      return r.fulfill({ json: { success: true, data: orders.slice((page - 1) * size, page * size), meta: { page, limit, total: orders.length, pages: Math.ceil(orders.length / size) } } });
    }
    let data = {};
    if (path === '/auth/login' || path === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (path === '/settings') data = { restaurantName: 'Krishna Hotel and Restaurant', address: 'Akbarpur, Uttar Pradesh', phone: '+91 98765 43210' };
    else if (path.startsWith('/reports/')) data = { type: path.split('/')[2], period: { label: '2026-12-01' }, summary: { totalOrders: 0, completedOrders: 0, cancelledOrders: 0, revenue: 0, collected: 0, outstanding: 0, averageOrderValue: 0, serviceCharge: 0, discount: 0 }, topItems: [], hourly: [], daily: [], paymentMethods: [] };
    else data = [];
    return r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/login');
  await p.fill('#email', 'admin@krishnadine.local'); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]'); await p.waitForURL(/admin/);
  await p.goto('http://localhost:5173/admin/reports');
  await p.getByRole('tab', { name: 'Day-wise' }).or(p.getByRole('button', { name: 'Day-wise' })).first().click();
  await p.fill('[data-testid=daywise-from]', '2026-12-01');
  await p.fill('[data-testid=daywise-to]', '2026-12-03');
  const table = p.locator('[data-testid=daywise-table]');
  await table.waitFor({ timeout: 8000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=daywise-table] tbody tr').length === 3, null, { timeout: 8000 });
  const rows = await table.locator('tbody tr').allInnerTexts();
  const foot = await table.locator('tfoot tr').innerText();
  console.log('  rows:', rows.map((r) => r.replace(/\s+/g, ' ')));
  console.log('  total:', foot.replace(/\s+/g, ' '));
  assert(rows[0].includes('800') && rows[0].includes('15'), 'day 1 should have sales 800 and discount 15');
  assert(/600\.5/.test(rows[1]) && rows[1].includes('180'), 'day 2 should have sales 600.50 and 180 outstanding');
  assert(/1,400\.5/.test(foot), 'total sales should be 1,400.50');
  assert(foot.includes('4') && foot.includes('(3)'), 'total rating should be 4 from 3 ratings');
  const last = listCalls[listCalls.length - 1];
  assert(last.from === '2026-12-01' && last.to === '2026-12-03', 'orders should be fetched for the chosen range');
  assert(listCalls.filter((c) => c.to === '2026-12-03').length === 3, 'all 3 pages should be fetched');
  await p.screenshot({ path: `${out}/daywise-report.png`, fullPage: true });

  const [pdf] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=export-pdf]')]);
  await pdf.saveAs(`${out}/${pdf.suggestedFilename()}`);
  console.log('  ✓ PDF ->', pdf.suggestedFilename());
  const [csv] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=export-csv]')]);
  const csvPath = `${out}/${csv.suggestedFilename()}`; await csv.saveAs(csvPath);
  const text = fs.readFileSync(csvPath, 'utf8');
  console.log('  ✓ CSV ->', csv.suggestedFilename());
  console.log(text.replace(/^\uFEFF/, '').split('\r\n').slice(3).join('\n'));
  assert(text.includes('TOTAL,,4,1,1400.5,500,720.5,15,1220.5,180,4,3'), 'CSV total row');

  // Bad range shows a message and disables downloads.
  await p.fill('[data-testid=daywise-from]', '2026-12-05');
  await p.getByText('"From" date must be before "To" date').waitFor({ timeout: 4000 });
  assert(await p.locator('[data-testid=export-pdf]').isDisabled(), 'PDF button disabled on bad range');

  if (errors.length) throw new Error('page errors ' + errors.join(' | '));
  console.log('  ✓ day-wise report OK');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
