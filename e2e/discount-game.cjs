/* Browser check with a mocked API (only Vite :5173 needed). The mock uses the real server game rules
   (gameService.applyFlip / publicState / newDeck) and real bill maths (pricingService.computeTotals).
   Covers: invite, play to a win, discount on the order page, timeout loss, Hindi, owner settings and staff views.
   Usage: node e2e/discount-game.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const game = require('../server/services/gameService');
const { computeTotals } = require('../server/services/pricingService');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const BASE = 'http://localhost:5173';

const user = { _id: 'u1', id: 'u1', name: 'Owner', email: 'admin@krishnadine.local', role: 'admin', isOwner: true };
const restaurant = { name: 'Krishna Hotel and Restaurant', brandName: 'Krishna Dine', address: 'Akbarpur, Ambedkar Nagar, Uttar Pradesh', phone: '+91 98765 00000', invoiceFooter: 'Thank you for dining with us!' };
const items = [
  { menuItem: 'm1', name: 'Paneer Butter Masala', price: 220, quantity: 2, isVegetarian: true, notes: '' },
  { menuItem: 'm2', name: 'Butter Naan', price: 45, quantity: 4, isVegetarian: true, notes: '' },
  { menuItem: 'm3', name: 'Sweet Lassi', price: 80, quantity: 2, isVegetarian: true, notes: '' },
];
function makeOrder(id) {
  return { id, orderNumber: `KD-20261201-0${id.slice(1)}`, tableId: 't4', tableNumber: '04', customerName: 'Ravi', customerPhone: '', specialInstructions: '', ...computeTotals(items, { roundTotal: true }), discountSource: null, orderStatus: 'preparing', paymentStatus: 'pending', paymentMethod: null, isClosed: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), statusHistory: [{ status: 'pending', at: new Date().toISOString(), byName: 'Customer' }], invoiceNumber: null, localDate: '2026-12-01', feedback: null, version: 1 };
}
const orders = { o1: makeOrder('o1'), o2: makeOrder('o2') };
const sessions = {};
const settings = { restaurantName: restaurant.name, brandName: 'Krishna Dine', address: restaurant.address, phone: restaurant.phone, serviceChargeEnabled: false, serviceChargeRate: 0, roundTotal: true, invoiceFooter: restaurant.invoiceFooter, upiId: 'krishna@sbi', gameEnabled: true, gameMaxDiscount: 5 };
let flipCalls = 0;

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url());
    const pth = u.pathname.replace(/^\/api/, '');
    const m = pth.match(/^\/orders\/(o\d)(\/.*)?$/);
    const fail = (status, message) => r.fulfill({ status, json: { success: false, error: { message } } });
    let data = [];
    if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (pth === '/settings') { if (r.request().method() === 'PUT') Object.assign(settings, r.request().postDataJSON()); data = settings; }
    else if (pth === '/payments/gateway') data = { gateway: 'none', configured: false };
    else if (m) {
      const [, id, rest = ''] = m;
      const o = orders[id];
      const s = sessions[id];
      if (rest === '') data = o;
      else if (rest === '/bill') data = { restaurant, order: o, payments: [], gateway: 'none' };
      else if (rest === '/game') {
        // Same as the server's expireIfNeeded: clock ran out (plus 3 s grace) -> lost.
        if (s && s.status === 'playing' && Date.now() > s.startedAt.getTime() + game.TIME_LIMIT_MS + 3000) Object.assign(s, { status: 'lost', open: null });
        data = { enabled: settings.gameEnabled, maxDiscount: settings.gameMaxDiscount, timeLimitSec: game.TIME_LIMIT_MS / 1000, eligible: !s && settings.gameEnabled, reason: s ? 'played' : null, game: s ? game.publicState(s, s.deck) : null };
      } else if (rest === '/game/start') {
        if (!s) sessions[id] = { deck: game.newDeck(), status: 'playing', matched: [], open: null, turns: 0, flips: 0, maxDiscount: settings.gameMaxDiscount, discountRate: 0, applied: false, startedAt: new Date(id === 'o2' ? Date.now() - game.TIME_LIMIT_MS + 4000 : Date.now()) };
        data = { state: game.publicState(sessions[id], sessions[id].deck) };
      } else if (rest === '/game/flip') {
        flipCalls += 1;
        try {
          const res = game.applyFlip(s, s.deck, r.request().postDataJSON().index);
          Object.assign(s, res.next);
          if (s.status === 'won') {
            Object.assign(o, computeTotals(items, { roundTotal: true, discountRate: s.discountRate }), { discountSource: 'game', version: o.version + 1, updatedAt: new Date().toISOString() });
            o.statusHistory.push({ status: o.orderStatus, at: new Date().toISOString(), byName: 'Customer', note: `Won ${s.discountRate}% discount in the game` });
            s.applied = true;
          }
          data = { state: game.publicState(s, s.deck), reveal: res.reveal, outcome: res.outcome };
        } catch (e) { return fail(e.statusCode || 409, e.message); }
      }
    }
    r.fulfill({ json: { success: true, data } });
  });

  // ---- Customer plays and wins
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/order/o1?t=tok.o1&placed=1`);
  await p.waitForSelector('[data-testid=game-invite]');
  ok((await p.textContent('[data-testid=game-invite]')).includes('up to 5% off'), 'invite shows the owner maximum (5%)');
  await p.screenshot({ path: path.join(out, 'game-1-invite.png') });

  await p.click('[data-testid=game-play]');
  await p.waitForSelector('[data-testid=game-board]');
  const faces = await p.$$eval('[data-testid^=game-card-]', (els) => els.map((e) => e.dataset.face));
  ok(faces.length === 12 && faces.every((f) => f === ''), '12 cards, all face down, layout not in the page');

  const face = (i) => p.getAttribute(`[data-testid=game-card-${i}]`, 'data-face');
  const known = new Map();
  const matched = new Set();
  const tap = async (i) => {
    const before = flipCalls;
    await p.click(`[data-testid=game-card-${i}]`);
    for (let n = 0; n < 50 && flipCalls === before; n += 1) await p.waitForTimeout(20);
    await p.waitForTimeout(80);
    const f = await face(i);
    if (f) known.set(i, f);
    return f;
  };
  // Turn 1: deliberately two cards, screenshot while both are up (miss or lucky match).
  await tap(0); await tap(1);
  await p.screenshot({ path: path.join(out, 'game-2-playing.png') });
  if (known.get(0) === known.get(1)) { matched.add(0); matched.add(1); }
  await p.waitForTimeout(800);
  // Then play like a player with a good memory.
  for (let guard = 0; guard < 40; guard += 1) {
    if (await p.locator('[data-testid=game-won]').count()) break;
    const pair = [...known].filter(([i]) => !matched.has(i)).find(([i, k], _, arr) => arr.some(([j, kk]) => j !== i && kk === k));
    if (pair) {
      const j = [...known].find(([x, k]) => x !== pair[0] && k === pair[1] && !matched.has(x))[0];
      await tap(pair[0]); await tap(j); matched.add(pair[0]); matched.add(j);
      continue;
    }
    const unknown = [...Array(12).keys()].filter((i) => !known.has(i) && !matched.has(i));
    const a = unknown[0];
    const fa = await tap(a);
    const partner = [...known].find(([x, k]) => x !== a && k === fa && !matched.has(x));
    const second = partner ? partner[0] : unknown[1];
    const fb = await tap(second);
    if (fa === fb) { matched.add(a); matched.add(second); } else await p.waitForTimeout(800);
  }
  await p.waitForSelector('[data-testid=game-won]');
  const s = sessions.o1;
  ok(s.status === 'won' && s.discountRate >= 1 && s.discountRate <= 5, `won ${s.discountRate}% in ${s.turns} turns`);
  await p.waitForSelector('[data-testid=order-discount]');
  const discText = await p.textContent('[data-testid=order-discount]');
  ok(discText.includes(`${s.discountRate}%`) && discText.includes(orders.o1.discount.toFixed(2)), 'discount line on the order with the right amount');
  ok((await p.textContent('[data-testid=game-won]')).includes('now on your bill'), 'win message says it is on the bill');
  const faceUp = await p.$$eval('[data-testid^=game-card-]', (els) => els.filter((e) => e.dataset.face).length);
  ok(faceUp === 12, 'all cards shown after the win');
  await p.screenshot({ path: path.join(out, 'game-3-won.png') });
  await p.locator('[data-testid=order-discount]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(out, 'game-4-bill-on-phone.png') });

  // Refresh: no second game.
  await p.reload();
  await p.waitForSelector('[data-testid=game-won]');
  ok(!(await p.locator('[data-testid=game-play]').count()), 'after refresh: result shown, no new game');

  // ---- Timeout loss, in Hindi
  const h = await ctx.newPage();
  h.on('pageerror', (e) => errors.push(e.message));
  await h.goto(`${BASE}/order/o2?t=tok.o2`);
  await h.evaluate(() => localStorage.setItem('kd_lang', JSON.stringify('hi')));
  await h.reload();
  await h.waitForSelector('[data-testid=game-invite]');
  ok((await h.textContent('[data-testid=game-invite]')).includes('छूट'), 'invite in Hindi');
  await h.screenshot({ path: path.join(out, 'game-5-invite-hindi.png') });
  await h.click('[data-testid=game-play]');
  await h.waitForSelector('[data-testid=game-timer]');
  await h.click('[data-testid=game-card-3]');
  await h.waitForTimeout(500);
  await h.screenshot({ path: path.join(out, 'game-6-hindi-playing.png') });
  await h.waitForSelector('[data-testid=game-lost]', { timeout: 15000 });
  ok(sessions.o2.status === 'lost' && orders.o2.discount === 0 && orders.o2.totalAmount === 780, 'timeout: lost, bill unchanged');
  await h.screenshot({ path: path.join(out, 'game-7-lost-hindi.png') });

  // ---- Staff views
  const staffCtx = await b.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2 });
  await staffCtx.route('**/socket.io/**', (r) => r.abort());
  await staffCtx.route('**/api/**', (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (pth === '/settings') { if (r.request().method() === 'PUT') Object.assign(settings, r.request().postDataJSON()); data = settings; }
    else if (pth === '/payments/gateway') data = { gateway: 'none', configured: false };
    else if (pth === '/orders/o1/bill') data = { restaurant, order: { ...orders.o1, invoiceNumber: 'INV/2026-27/00021' }, payments: [], gateway: 'none' };
    else if (pth === '/orders/o1') data = orders.o1;
    else if (pth === '/orders') return r.fulfill({ json: { success: true, data: [orders.o1, orders.o2], meta: { page: 1, limit: 20, total: 2, pages: 1 } } });
    r.fulfill({ json: { success: true, data } });
  });
  const st = await staffCtx.newPage();
  st.on('pageerror', (e) => errors.push(e.message));
  await st.goto(`${BASE}/login`);
  await st.fill('#email', 'admin@krishnadine.local'); await st.fill('#password', 'Admin@12345x1');
  await st.click('button[type=submit]');
  await st.waitForURL(/\/admin/);
  await st.goto(`${BASE}/admin/orders/o1`);
  await st.waitForSelector('[data-testid=bill-card]');
  ok((await st.textContent('body')).includes(`Won ${s.discountRate}% off in game`), 'staff see the game badge on the order');
  ok((await st.textContent('[data-testid=bill-card]')).includes(`Game discount (${s.discountRate}%)`), 'staff see the discount line on the bill');
  await st.screenshot({ path: path.join(out, 'game-8-admin-order.png') });
  await st.goto(`${BASE}/admin/orders/o1/invoice`);
  await st.waitForTimeout(800);
  ok((await st.textContent('body')).includes('Game discount'), 'invoice shows the discount');
  await st.screenshot({ path: path.join(out, 'game-9-invoice.png') });
  await st.goto(`${BASE}/admin/settings`);
  await st.waitForSelector('[data-testid=game-settings]');
  await st.selectOption('[data-testid=game-max]', '3');
  await st.getByRole('button', { name: 'Save changes' }).click();
  await st.waitForTimeout(500);
  ok(settings.gameMaxDiscount === 3, 'owner can set the maximum discount');
  await st.locator('[data-testid=game-settings]').scrollIntoViewIfNeeded();
  await st.screenshot({ path: path.join(out, 'game-10-settings.png') });

  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
