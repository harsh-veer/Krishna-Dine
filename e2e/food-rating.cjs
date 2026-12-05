/* Browser check for food ratings with a mock backend on :5000 (in-memory API + real Socket.IO, no MongoDB) and Vite on :5173.
   A customer rates the food from the bill link (and from the order page) and the rating pops up live on the
   kitchen, waiter and owner screens.
   Usage: node e2e/food-rating.cjs [outDir]   (start Vite first: npm --prefix client run dev) */
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');
const { Server } = require('../server/node_modules/socket.io');

const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();
const restaurant = { name: 'Krishna Hotel and Restaurant', brandName: 'Krishna Dine', address: 'Akbarpur, Ambedkar Nagar, Uttar Pradesh', phone: '+91 98765 00000', invoiceFooter: 'Thank you for dining with us!' };
const users = {
  'admin@krishnadine.local': { id: 'u1', name: 'Owner', role: 'admin', isOwner: true },
  'kitchen@krishnadine.local': { id: 'u2', name: 'Kitchen', role: 'kitchen' },
  'ravi@krishnadine.local': { id: 'u3', name: 'Ravi', role: 'waiter' },
};
const BILL_TOKEN = 'Qm9vX2xpbmtfdGVzdF8xMjM0';
const ORDER_TOKEN = 'track-o1';

const mk = (id, n, table, name, items, status, mins, extra = {}) => {
  const lines = items.map(([nm, price, q]) => ({ menuItem: nm, name: nm, price, quantity: q, isVegetarian: true, lineTotal: price * q, notes: '' }));
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  return {
    id, orderNumber: `KD-20261205-0${n}`, tableId: `t${table}`, tableNumber: table, customerName: name, customerPhone: '', items: lines, specialInstructions: '',
    subtotal, discountRate: 0, discount: 0, serviceChargeRate: 0, serviceCharge: 0, gstRate: 0, cgst: 0, sgst: 0, tax: 0, roundOff: 0, totalAmount: subtotal,
    orderStatus: status, cancellationReason: '', paymentStatus: 'pending', paymentMethod: null, isClosed: false, createdAt: iso(mins), updatedAt: iso(mins - 5),
    statusHistory: [{ status: 'pending', at: iso(mins), byName: '' }], invoiceNumber: null, billGeneratedAt: null, billSharedAt: null, billSharedVia: null,
    paidAt: null, closedAt: null, localDate: '2026-12-05', feedback: null, billReady: false, version: 4, ...extra,
  };
};
const orders = [
  mk('o1', 14, '04', 'Ravi', [['Paneer Butter Masala', 220, 2], ['Butter Naan', 45, 4], ['Sweet Lassi', 80, 2]], 'served', 50, { invoiceNumber: 'INV/2026-27/00014', billGeneratedAt: iso(3), billReady: true, customerPhone: '9876543210', billSharedAt: iso(2), billSharedVia: 'link' }),
  mk('o2', 15, '07', 'Sunita', [['Veg Chowmein', 120, 1], ['Manchurian Dry', 140, 1]], 'served', 40, { invoiceNumber: 'INV/2026-27/00015', billGeneratedAt: iso(1), billReady: true }),
  mk('o3', 16, '02', 'Amit', [['Dal Makhani', 180, 1], ['Jeera Rice', 120, 1]], 'preparing', 8),
  mk('o4', 17, '09', 'Pooja', [['Masala Dosa', 110, 2]], 'served', 70, { feedback: { rating: 4, comment: 'Dosa was crisp', at: iso(30) } }),
];
const byId = (id) => orders.find((o) => o.id === id);
const pub = ({ customerPhone, billSharedAt, billSharedVia, paidAt, closedAt, localDate, invoiceNumber, billGeneratedAt, ...o }) => ({ ...o, statusHistory: o.statusHistory.map(({ status, at }) => ({ status, at })) });
const toRating = (o) => ({ id: o.id, orderNumber: o.orderNumber, tableNumber: o.tableNumber, customerName: o.customerName, items: o.items.map((i) => `${i.quantity}× ${i.name}`), rating: o.feedback.rating, comment: o.feedback.comment, at: o.feedback.at });

let io;
function rate(o, body) {
  if (o.feedback) return { status: 409, json: { success: false, error: { message: 'Thank you, feedback was already received for this order' } } };
  o.feedback = { rating: body.rating, comment: body.comment || '', at: new Date().toISOString() };
  o.updatedAt = new Date().toISOString();
  const base = { eventId: Math.random().toString(36), event: 'order-rated', at: o.updatedAt, rating: toRating(o) };
  io.to('staff').emit('order-rated', { ...base, order: o });
  io.to(`order:${o.id}`).emit('order-rated', { ...base, order: pub(o) });
  return null;
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname.replace(/^\/api/, '');
    const json = body ? JSON.parse(body) : {};
    const send = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
    const okd = (data, extra = {}) => send(200, { success: true, data, ...extra });
    let m;
    if (p === '/auth/login') { const user = users[json.email]; return okd({ token: `tk-${user.role}`, user: { ...user, email: json.email }, mustChangePassword: false }); }
    if (p === '/auth/me') { const role = (req.headers.authorization || '').split('tk-')[1]; const e = Object.keys(users).find((k) => users[k].role === role); return okd({ user: { ...users[e], email: e }, mustChangePassword: false }); }
    if (p === '/orders' && req.method === 'GET') return okd(orders, { meta: { page: 1, limit: 200, total: orders.length, pages: 1 } });
    if (p === '/orders/ratings/today' || p === '/orders/ratings') {
      if (p === '/orders/ratings' && req.headers.authorization !== 'Bearer tk-admin') return send(403, { success: false, error: { message: 'Forbidden' } });
      const list = orders.filter((o) => o.feedback).sort((a, b) => new Date(b.feedback.at) - new Date(a.feedback.at)).map(toRating);
      const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      list.forEach((r) => { breakdown[r.rating] += 1; });
      return okd({ days: Number(u.searchParams.get('days') || 1), count: list.length, breakdown, average: list.length ? Math.round((list.reduce((s, r) => s + r.rating, 0) / list.length) * 10) / 10 : null, ratings: list });
    }
    if (p === `/public/bills/${BILL_TOKEN}`) { const o = byId('o1'); return okd({ restaurant, bill: { ...pub(o), invoiceNumber: o.invoiceNumber, billGeneratedAt: o.billGeneratedAt } }); }
    if (p === `/public/bills/${BILL_TOKEN}/feedback`) { const o = byId('o1'); const err = rate(o, json); return err ? send(err.status, err.json) : okd({ feedback: o.feedback }); }
    if ((m = p.match(/^\/orders\/(o\d)\/feedback$/))) {
      if (req.headers['x-order-token'] !== `track-${m[1]}`) return send(401, { success: false, error: { message: 'You can only rate your own orders' } });
      const o = byId(m[1]); const err = rate(o, json); return err ? send(err.status, err.json) : okd(pub(o));
    }
    if ((m = p.match(/^\/orders\/(o\d)\/game$/))) return send(404, { success: false, error: { message: 'off' } });
    if ((m = p.match(/^\/orders\/(o\d)\/bill$/))) return okd({ restaurant, order: byId(m[1]), payments: [], gateway: 'none' });
    if ((m = p.match(/^\/orders\/(o\d)$/))) {
      const o = byId(m[1]);
      if (req.headers.authorization) return okd(o);
      return req.headers['x-order-token'] === `track-${o.id}` ? okd(pub(o)) : send(401, { success: false, error: { message: 'no' } });
    }
    if (p === '/public/settings') return okd(restaurant);
    if (p.startsWith('/push')) return send(404, { success: false, error: { message: 'push off' } });
    return okd([]);
  });
});
io = new Server(server, { cors: { origin: true, credentials: true } });
io.on('connection', (s) => {
  if (s.handshake.auth && s.handshake.auth.token) s.join('staff');
  s.on('track-order', (payload, ack) => {
    const o = byId(payload && payload.orderId);
    if (!o || payload.token !== `track-${o.id}`) return ack && ack({ ok: false });
    s.join(`order:${o.id}`);
    if (ack) ack({ ok: true, order: pub(o) });
  });
});

async function staffPage(browser, email, vp, url) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto('http://localhost:5173/login');
  await p.fill('#email', email);
  await p.fill('#password', 'Secret@12345');
  await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  if (url) await p.goto(`http://localhost:5173${url}`);
  await p.waitForSelector('[data-testid=ratings-button]').catch(async (e) => { await p.screenshot({ path: path.join(out, 'debug-' + email + '.png') }); console.log(p.url(), p.errors); throw e; });
  return p;
}

(async () => {
  await new Promise((r) => server.listen(5000, r));
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  try {
    const kitchen = await staffPage(browser, 'kitchen@krishnadine.local', { width: 1280, height: 820 }, '/kitchen');
    const waiter = await staffPage(browser, 'ravi@krishnadine.local', { width: 420, height: 860 }, '/waiter');
    const admin = await staffPage(browser, 'admin@krishnadine.local', { width: 1280, height: 860 }, '/admin/orders/o1');
    for (const pg of [kitchen, waiter, admin]) {
      await pg.waitForFunction(() => document.querySelector('[data-testid=ratings-summary]')?.textContent.includes('(1)'));
    }
    ok(true, "all three staff screens load today's ratings (1 earlier rating, 4.0)");

    // Customer opens the bill link from WhatsApp on a phone.
    const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const phone = await cctx.newPage();
    phone.errors = [];
    phone.on('pageerror', (e) => phone.errors.push(e.message));
    await phone.goto(`http://localhost:5173/bill/${BILL_TOKEN}`);
    await phone.waitForSelector('[data-testid=feedback-card]');
    ok(await phone.locator('[data-testid=public-bill]').isVisible(), 'bill page shows the bill with a food rating box');
    await phone.locator('[data-testid=feedback-card]').scrollIntoViewIfNeeded();
    await phone.screenshot({ path: path.join(out, 'rating-1-bill-link.png') });
    await phone.click('[data-testid=star-5]');
    ok(await phone.locator('[data-testid=feedback-comment]').isVisible() && (await phone.textContent('[data-testid=feedback-card]')).includes('(optional)'), 'comment box appears right after tapping a star, marked optional');
    ok((await phone.textContent('[data-testid=feedback-label]')).includes('Excellent'), 'picking 5 stars shows "Excellent!"');
    await phone.fill('[data-testid=feedback-comment]', 'Paneer was very soft, loved the lassi');
    await phone.screenshot({ path: path.join(out, 'rating-2-bill-picked.png') });
    await phone.click('[data-testid=feedback-send]');
    await phone.waitForSelector('[data-testid=feedback-done]');
    ok(true, 'customer sends the rating and sees a thank-you');
    await phone.locator('[data-testid=feedback-done]').scrollIntoViewIfNeeded();
    await phone.screenshot({ path: path.join(out, 'rating-3-bill-thanks.png') });

    // Live on every staff screen.
    for (const [name, pg] of [['kitchen', kitchen], ['waiter', waiter], ['owner', admin]]) {
      await pg.waitForSelector('[data-testid=rating-toast]', { timeout: 5000 });
      const t = await pg.textContent('[data-testid=rating-toast]');
      ok(t.includes('Table 04') && t.includes('5/5') && t.includes('loved the lassi'), `${name} screen pops up "Table 04 rated the food 5/5" live`);
      await pg.waitForFunction(() => document.querySelector('[data-testid=ratings-summary]')?.textContent.includes('4.5 (2)'));
      ok(true, `${name} screen's ratings button now shows 4.5 (2)`);
    }
    await kitchen.screenshot({ path: path.join(out, 'rating-4-kitchen-live.png') });
    await waiter.screenshot({ path: path.join(out, 'rating-5-waiter-live.png') });
    await admin.waitForSelector('[data-testid=order-feedback]');
    ok((await admin.textContent('[data-testid=order-feedback]')).includes('★★★★★'), 'owner order page shows the rating right away');
    await admin.screenshot({ path: path.join(out, 'rating-6-owner-order.png') });

    // Kitchen: rated order card in Completed tab.
    await kitchen.waitForTimeout(9500); // let the toast go
    await kitchen.mouse.click(5, 900); // first tap unlocks sound and removes the sound banner
    await kitchen.waitForTimeout(500);
    await kitchen.getByRole('tab', { name: /Completed/ }).first().click();
    await kitchen.waitForSelector('[data-testid=order-rating]', { timeout: 5000 }).catch(async (e) => { await kitchen.screenshot({ path: path.join(out, 'debug-completed.png') }); throw e; });
    ok((await kitchen.locator('[data-testid=order-rating]').count()) >= 2, 'kitchen Completed cards show the stars and comment');
    await kitchen.screenshot({ path: path.join(out, 'rating-7-kitchen-completed.png') });
    await kitchen.click('[data-testid=ratings-button]');
    await kitchen.waitForSelector('[data-testid=ratings-list]');
    ok((await kitchen.locator('[data-testid=ratings-list] li').count()) === 2, "kitchen sees today's ratings list, newest first");
    ok(!(await kitchen.textContent('[data-testid=ratings-list]')).includes('₹'), 'ratings list shows no money');
    await kitchen.screenshot({ path: path.join(out, 'rating-8-kitchen-list.png') });

    // Waiter: Served today tab shows a star on the row.
    await waiter.waitForTimeout(9500);
    await waiter.getByRole('tab', { name: /Served today/ }).click();
    await waiter.waitForSelector('[data-testid=row-rating]');
    ok(true, 'waiter Served today list shows the star rating on the order row');
    await waiter.screenshot({ path: path.join(out, 'rating-9-waiter-served.png') });

    // Second customer rates from the order page in Hindi, after the bill is ready (rating box at the top).
    const p2 = await cctx.newPage();
    await p2.goto('http://localhost:5173/');
    await p2.evaluate(() => localStorage.setItem('kd_my_orders', JSON.stringify([
      { id: 'o2', token: 'track-o2', tableToken: 'tbl7', orderNumber: 'KD-20261205-015', createdAt: new Date().toISOString() },
      { id: 'old1', token: 'x', tableToken: 'tbl7', orderNumber: 'KD261201-007', createdAt: '2026-12-01T13:35:00Z' },
    ])));
    await p2.goto('http://localhost:5173/order/o2');
    await p2.click('[data-testid=lang-toggle] button:nth-child(2)');
    await p2.waitForSelector('[data-testid=feedback-card]');
    ok((await p2.textContent('[data-testid=feedback-card]')).includes('बिल तैयार'), 'order page shows the Hindi "bill is ready, rate the food" box');
    await p2.screenshot({ path: path.join(out, 'rating-10-order-page-hindi.png') });
    const body2 = await p2.textContent('body');
    ok(!body2.includes('KD261201-007') && !body2.includes('पिछले ऑर्डर') && !body2.includes('Earlier orders'), 'order page no longer lists earlier orders from this table');
    ok(body2.includes('कुछ और ऑर्डर करें'), '"Order something else" button is still there');
    await p2.click('[data-testid=star-2]');
    ok((await p2.textContent('[data-testid=feedback-card]')).includes('वैकल्पिक'), 'comment box appears after the stars, marked optional (Hindi)');
    await p2.screenshot({ path: path.join(out, 'rating-12-comment-optional-hindi.png') });
    await p2.fill('[data-testid=feedback-comment]', 'Chowmein thoda thanda tha');
    await p2.click('[data-testid=feedback-send]');
    await p2.waitForSelector('[data-testid=feedback-done]');
    await admin.waitForFunction(() => document.querySelector('[data-testid=ratings-summary]')?.textContent.includes('3.7 (3)'));
    ok(true, 'second rating (2 stars, Hindi page) reaches the owner live: 3.7 (3)');
    await admin.click('[data-testid=ratings-button]');
    await admin.waitForSelector('[data-testid=ratings-list]');
    await admin.screenshot({ path: path.join(out, 'rating-11-owner-list.png') });

    // Owner: Food ratings page from the sidebar, and comments on the Orders list.
    await admin.keyboard.press('Escape');
    await admin.getByRole('link', { name: 'Food ratings' }).first().click();
    await admin.waitForURL(/\/admin\/ratings$/);
    await admin.waitForSelector('[data-testid=rating-row]');
    ok((await admin.locator('[data-testid=rating-row]').count()) === 3, 'owner Food ratings page (sidebar) lists all 3 ratings');
    const pageText = await admin.textContent('[data-testid=ratings-page-list]');
    ok(pageText.includes('Chowmein thoda thanda tha') && pageText.includes('loved the lassi') && pageText.includes('Dosa was crisp'), 'owner sees every comment on the Food ratings page');
    ok((await admin.textContent('[data-testid=ratings-average]')).includes('3.7'), 'owner sees the average 3.7 / 5');
    await admin.screenshot({ path: path.join(out, 'rating-13-owner-ratings-page.png'), fullPage: true });
    await admin.goto('http://localhost:5173/admin/orders');
    await admin.waitForSelector('[data-testid=row-rating]');
    const rows = await admin.locator('[data-testid=row-rating]').allTextContents();
    ok(rows.some((t) => t.includes('5/5') && t.includes('loved the lassi')), 'owner Orders list shows stars, 5/5 and the comment');
    await admin.screenshot({ path: path.join(out, 'rating-14-owner-orders-list.png') });

    const errs = [kitchen, waiter, admin, phone].flatMap((x) => x.errors);
    ok(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  } finally {
    await browser.close();
    io.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
