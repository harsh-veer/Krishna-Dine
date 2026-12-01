/* Browser check with a mocked API (only Vite :5173 needed): Weekly, Monthly and Daily reports download as PDF. Usage: node e2e/report-pdf.cjs [outDir] */
const { chromium } = require('playwright');
const out = process.argv[2] || require('os').tmpdir();
const days = (start, n) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(2026, start[0], start[1] + i)); return { date: d.toISOString().slice(0, 10), orders: 5 + (i * 7) % 11, cancelled: i % 4 === 0 ? 1 : 0, revenue: 1800 + (i * 937) % 4200 }; });
const base = (type, label, daily) => ({ type, period: { label }, summary: { totalOrders: 142, completedOrders: 131, cancelledOrders: 11, revenue: 48210.5, subtotal: 46500, serviceCharge: 1710.5, collected: 46300, outstanding: 1910.5, averageOrderValue: 368.02 },
  topItems: [['Paneer Butter Masala', 64, 14080], ['Dal Makhani', 51, 9690], ['Butter Naan', 210, 8400], ['Veg Biryani', 33, 7590], ['Masala Dosa', 40, 6000], ['Sweet Lassi पंजाबी', 28, 2240]].map(([name, quantity, revenue], i) => ({ menuItemId: 'm' + i, name, quantity, revenue })),
  daily, paymentMethods: [{ method: 'cash', orders: 80, amount: 25100 }, { method: 'upi', orders: 49, amount: 21200 }] });
const reports = {
  weekly: base('weekly', '2026-11-25 to 2026-12-01', days([10, 25], 7)),
  monthly: base('monthly', '2026-11', days([10, 1], 30)),
  daily: { ...base('daily', '2026-12-01'), daily: undefined, hourly: Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${h}:00`, orders: h > 10 && h < 23 ? 3 : 0, revenue: h > 10 && h < 23 ? 1100 : 0 })) },
};
const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'admin@krishnadine.local', role: 'admin' };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/api/**', (r) => {
    const u = new URL(r.request().url()); const path = u.pathname.replace(/^\/api/, '');
    let data = {};
    if (path === '/auth/login' || path === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (path.startsWith('/reports/')) data = reports[path.split('/')[2]] || {};
    else if (path === '/settings') data = { restaurantName: 'Krishna Hotel and Restaurant', address: 'Akbarpur, Uttar Pradesh', phone: '+91 98765 43210' };
    else data = [];
    r.fulfill({ json: { success: true, data } });
  });
  await p.goto('http://localhost:5173/login');
  await p.fill('#email', 'admin@krishnadine.local'); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]'); await p.waitForURL(/admin/);
  await p.goto('http://localhost:5173/admin/reports');
  for (const t of ['Weekly', 'Monthly', 'Daily']) {
    await p.getByRole('tab', { name: t }).or(p.getByRole('button', { name: t })).first().click();
    await p.getByText(/Gross sales/).first().waitFor({ timeout: 8000 });
    if (t === 'Weekly') await p.screenshot({ path: `${out}/reports-page.png` });
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=export-pdf]')]);
    const f = `${out}/${dl.suggestedFilename()}`; await dl.saveAs(f);
    console.log('  ✓', t, '->', dl.suggestedFilename());
  }
  if (errors.length) throw new Error('page errors ' + errors.join(' | '));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
