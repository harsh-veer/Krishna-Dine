/* New Year 2027 offer, browser check with a mocked API (only Vite :5173 needed). The mock uses the real
   server rules (gameService.festiveOffer / applyFlip / publicState / newDeck) and real bill maths.
   Covers: menu banner (wins over Christmas when both are on), New Year invite and cards, 1-10% gift on
   the bill, Hindi timeout, better luck, staff views, owner settings and the on/off switch.
   Usage: node e2e/new-year-offer.cjs [outDir] */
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
const orders = { o1: makeOrder('o1'), o2: makeOrder('o2'), o3: makeOrder('o3') };
const sessions = {};
const settings = { restaurantName: restaurant.name, brandName: 'Krishna Dine', address: restaurant.address, phone: restaurant.phone, serviceChargeEnabled: false, serviceChargeRate: 0, roundTotal: true, invoiceFooter: restaurant.invoiceFooter, upiId: 'krishna@sbi', gameEnabled: true, gameMaxDiscount: 5, christmasEnabled: true, christmasMinDiscount: 1, christmasMaxDiscount: 10, christmasEndsAt: null, newYearEnabled: true, newYearMinDiscount: 1, newYearMaxDiscount: 10, newYearEndsAt: null };
const table = { id: 't4', tableNumber: '04', tableName: 'Table 4', qrToken: 'tok' };
const menu = { categories: [{ id: 'c1', name: 'Main Course', description: '', displayOrder: 1, isActive: true }], items: items.map((i) => ({ id: i.menuItem, name: i.name, description: '', price: i.price, category: 'c1', isVegetarian: true, isAvailable: true, preparationTime: 15, options: [] })) };
const withActive = (s) => ({ ...s, christmasActive: game.christmasOffer(s).active, newYearActive: game.newYearOffer(s).active });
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
    else if (pth === '/settings') { if (r.request().method() === 'PUT') Object.assign(settings, r.request().postDataJSON()); data = withActive(settings); }
    else if (pth === '/public/settings') data = { serviceChargeRate: 0, gameEnabled: settings.gameEnabled, gameMaxDiscount: 5, christmasOffer: game.christmasOffer(settings), newYearOffer: game.newYearOffer(settings) };
    else if (pth.startsWith('/public/tables/')) data = table;
    else if (pth === '/menu') data = menu;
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
        const offer = game.festiveOffer(settings);
        data = { enabled: settings.gameEnabled || offer.active, theme: offer.theme, christmas: game.christmasOffer(settings), newYear: game.newYearOffer(settings), maxDiscount: offer.active ? offer.maxDiscount : settings.gameMaxDiscount, minDiscount: offer.active ? offer.minDiscount : 1, timeLimitSec: game.TIME_LIMIT_MS / 1000, eligible: !s, reason: s ? 'played' : null, game: s ? game.publicState(s, s.deck) : null };
      } else if (rest === '/game/start') {
        const offer = game.festiveOffer(settings);
        if (!s) sessions[id] = { theme: offer.theme, deck: game.newDeck(undefined, offer.cards), status: 'playing', matched: [], open: null, turns: 0, flips: 0, minDiscount: offer.active ? offer.minDiscount : 0, maxDiscount: offer.active ? offer.maxDiscount : settings.gameMaxDiscount, discountRate: 0, applied: false, startedAt: new Date(id === 'o2' ? Date.now() - game.TIME_LIMIT_MS + 4000 : Date.now()) };
        data = { state: game.publicState(sessions[id], sessions[id].deck) };
      } else if (rest === '/game/flip') {
        flipCalls += 1;
        try {
          const res = game.applyFlip(s, s.deck, r.request().postDataJSON().index);
          Object.assign(s, res.next);
          if (s.status === 'won' && s.discountRate > 0) {
            Object.assign(o, computeTotals(items, { roundTotal: true, discountRate: s.discountRate }), { discountSource: s.theme === 'classic' ? 'game' : s.theme, version: o.version + 1, updatedAt: new Date().toISOString() });
            o.statusHistory.push({ status: o.orderStatus, at: new Date().toISOString(), byName: 'Customer', note: `New Year 2027 gift: won ${s.discountRate}% off in the game` });
            s.applied = true;
          }
          data = { state: game.publicState(s, s.deck), reveal: res.reveal, outcome: res.outcome };
        } catch (e) { return fail(e.statusCode || 409, e.message); }
      }
    }
    r.fulfill({ json: { success: true, data } });
  });

  // ---- Menu shows the New Year banner (Christmas is also on, New Year wins)
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/menu/tok`);
  await p.waitForSelector('[data-testid=ny-banner]');
  const banner = await p.textContent('[data-testid=ny-banner]');
  ok(banner.includes('New Year 2027 offer') && banner.includes('up to 10% off') && !/\d.\d+%/.test(banner), 'menu shows the New Year 2027 banner with "up to 10%"');
  ok(!(await p.locator('[data-testid=xmas-banner]').count()), 'Christmas also on: only the New Year banner shows');
  await p.screenshot({ path: path.join(out, 'ny-1-menu-banner.png') });

  // ---- New Year invite, play to a win
  await p.goto(`${BASE}/order/o1?t=tok.o1&placed=1`);
  await p.waitForSelector('[data-testid=game-invite][data-theme=newyear]');
  const invite = await p.textContent('[data-testid=game-invite]');
  ok(invite.includes('New Year 2027 offer') && invite.includes('Happy New Year 2027') && invite.includes('up to 10% off') && !invite.includes('Santa'), 'New Year invite says "up to 10%"');
  await p.locator('[data-testid=game-invite]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(out, 'ny-2-invite.png') });

  await p.click('[data-testid=game-play]');
  await p.waitForSelector('[data-testid=game-board][data-theme=newyear]');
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
  await tap(0); await tap(1);
  ok(game.NEWYEAR_CARDS.includes(known.get(0)), `New Year cards dealt (${known.get(0)})`);
  await p.locator('[data-testid=game-board]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(out, 'ny-3-playing.png') });
  if (known.get(0) === known.get(1)) { matched.add(0); matched.add(1); }
  await p.waitForTimeout(800);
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
  ok(s.status === 'won' && s.discountRate === game.discountFor(s.turns, 10, { theme: 'newyear', minDiscount: 1 }) && s.discountRate >= 1 && s.discountRate <= 10, `New Year gift ${s.discountRate}% in ${s.turns} turns`);
  await p.waitForSelector('[data-testid=ny-gift]');
  await p.waitForTimeout(1600); // fireworks burst open
  ok((await p.textContent('[data-testid=ny-gift-rate]')).includes(`${s.discountRate}% OFF`), 'fireworks burst shows the discount');
  await p.waitForSelector('[data-testid=order-discount]');
  const discText = await p.textContent('[data-testid=order-discount]');
  ok(discText.includes('New Year 2027 gift') && discText.includes(orders.o1.discount.toFixed(2)) && orders.o1.discountSource === 'newyear', 'New Year gift line on the order with the right amount');
  await p.locator('[data-testid=game-won]').scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, -40));
  await p.screenshot({ path: path.join(out, 'ny-4-gift.png') });
  await p.locator('[data-testid=order-discount]').scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(out, 'ny-5-bill-on-phone.png') });
  await p.reload();
  await p.waitForSelector('[data-testid=game-won]');
  ok(!(await p.locator('[data-testid=game-play]').count()), 'after refresh: result shown, no second game');

  // ---- Hindi, time runs out
  const h = await ctx.newPage();
  h.on('pageerror', (e) => errors.push(e.message));
  await h.goto(`${BASE}/order/o2?t=tok.o2`);
  await h.evaluate(() => localStorage.setItem('kd_lang', JSON.stringify('hi')));
  await h.reload();
  await h.goto(`${BASE}/menu/tok`);
  await h.waitForSelector('[data-testid=ny-banner]');
  ok((await h.textContent('[data-testid=ny-banner]')).includes('नया साल 2027'), 'menu banner in Hindi');
  await h.waitForTimeout(1500); // let the menu fade in
  await h.screenshot({ path: path.join(out, 'ny-0-menu-banner-hindi.png') });
  await h.goto(`${BASE}/order/o2?t=tok.o2`);
  await h.waitForSelector('[data-testid=game-invite]');
  ok((await h.textContent('[data-testid=game-invite]')).includes('नया साल 2027') && (await h.textContent('[data-testid=game-invite]')).includes('10% तक'), 'New Year invite in Hindi says 10% तक');
  await h.locator('[data-testid=game-invite]').scrollIntoViewIfNeeded();
  await h.screenshot({ path: path.join(out, 'ny-6-invite-hindi.png') });
  await h.click('[data-testid=game-play]');
  await h.waitForSelector('[data-testid=game-lost]', { timeout: 15000 });
  ok(sessions.o2.status === 'lost' && orders.o2.discount === 0, 'timeout: no gift, bill unchanged');
  await h.locator('[data-testid=game-lost]').scrollIntoViewIfNeeded();
  await h.screenshot({ path: path.join(out, 'ny-7-lost-hindi.png') });

  // ---- Finished in too many turns: no gift, "Better luck next time"
  ok(game.discountFor(15, 10, { theme: 'newyear', minDiscount: 1 }) === 0 && game.discountFor(14, 10, { theme: 'newyear', minDiscount: 1 }) === 1 && game.discountFor(6, 10, { theme: 'newyear', minDiscount: 1 }) === 10, 'same table as Santa: 6 turns 10%, 14 turns 1%, more = no gift');
  const deck3 = game.newDeck(undefined, game.NEWYEAR_CARDS);
  sessions.o3 = { theme: 'newyear', deck: deck3, status: 'won', matched: deck3.map((_, i) => i), open: null, turns: 18, flips: 36, minDiscount: 1, maxDiscount: 10, discountRate: 0, applied: false, startedAt: new Date() };
  const l = await ctx.newPage();
  l.on('pageerror', (e) => errors.push(e.message));
  await l.goto(`${BASE}/order/o3?t=tok.o3`);
  await l.evaluate(() => localStorage.setItem('kd_lang', JSON.stringify('en')));
  await l.reload();
  await l.waitForSelector('[data-testid=game-luck]');
  ok((await l.textContent('[data-testid=game-luck]')).includes('Better luck next time') && !(await l.locator('[data-testid=game-won]').count()) && orders.o3.discount === 0, '18 turns: Better luck next time, no gift, bill unchanged');
  await l.locator('[data-testid=game-luck]').scrollIntoViewIfNeeded();
  await l.screenshot({ path: path.join(out, 'ny-8-better-luck.png') });
  await l.close();

  // ---- Staff views + owner switch
  const staffCtx = await b.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2 });
  await staffCtx.route('**/socket.io/**', (r) => r.abort());
  await staffCtx.route('**/api/**', (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = [];
    if (pth === '/auth/login' || pth === '/auth/me') data = { token: 'x', user, mustChangePassword: false };
    else if (pth === '/settings') { if (r.request().method() === 'PUT') Object.assign(settings, r.request().postDataJSON()); data = withActive(settings); }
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
  ok((await st.textContent('body')).includes(`New Year 2027 gift: ${s.discountRate}% off`), 'staff see the New Year badge on the order');
  ok((await st.textContent('[data-testid=bill-card]')).includes(`New Year 2027 gift (${s.discountRate}%)`), 'staff see the New Year gift line on the bill');
  await st.screenshot({ path: path.join(out, 'ny-9-admin-order.png') });
  await st.goto(`${BASE}/admin/orders/o1/invoice`);
  await st.waitForTimeout(800);
  ok((await st.textContent('body')).includes('New Year 2027 gift'), 'invoice shows the New Year gift');
  await st.screenshot({ path: path.join(out, 'ny-10-invoice.png') });

  await st.goto(`${BASE}/admin/settings`);
  await st.waitForSelector('[data-testid=ny-settings]');
  ok((await st.textContent('[data-testid=ny-status]')).includes('Live now'), 'owner sees the New Year offer is live');
  const minOpts = await st.$$eval('[data-testid=ny-min] option', (o) => o.map((x) => x.value).join(','));
  ok(minOpts === '1,2,3,4,5,6,7,8,9,10', `gift choices are 1% to 10% (${minOpts})`);
  ok(await st.inputValue('[data-testid=ny-min]') === '1' && await st.inputValue('[data-testid=ny-max]') === '10', 'defaults: lowest 1%, highest 10%');
  await st.getByRole('button', { name: '7 Jan 2027 night' }).click();
  await st.getByRole('button', { name: 'Save changes' }).click();
  await st.waitForTimeout(600);
  const end = new Date(settings.newYearEndsAt);
  ok(settings.newYearMaxDiscount === 10 && end.getFullYear() === 2027 && end.getMonth() === 0 && end.getDate() === 7, `owner set auto end ${settings.newYearEndsAt}`);
  await st.waitForTimeout(3500); // let the save toast go
  await st.addStyleTag({ content: '.fixed { display: none !important; }' }); // floating alert pills cover the card
  await st.locator('[data-testid=ny-settings]').screenshot({ path: path.join(out, 'ny-11-settings.png') });
  // Turn it off: Christmas (still on) comes back on the menu.
  await st.locator('[data-testid=ny-settings] button[aria-label="New Year 2027 offer"]').first().click();
  await st.getByRole('button', { name: 'Save changes' }).click();
  await st.waitForTimeout(600);
  ok(settings.newYearEnabled === false, 'owner can switch the New Year offer off');
  await p.goto(`${BASE}/menu/tok`);
  await p.waitForSelector('[data-testid=xmas-banner]');
  ok(!(await p.locator('[data-testid=ny-banner]').count()), 'New Year off: its banner goes, Christmas shows again');

  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
