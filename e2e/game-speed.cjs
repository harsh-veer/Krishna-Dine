/* Game tap speed, browser check with a slow mocked API (400 ms per answer, only Vite :5173 needed).
   Two quick taps must both turn at once (waiting look) and both be sent, one after the other.
   Usage: node e2e/game-speed.cjs */
const { chromium } = require('playwright');
const game = require('../server/services/gameService');
const { computeTotals } = require('../server/services/pricingService');
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const BASE = 'http://localhost:5173';
const items = [{ menuItem: 'm1', name: 'Paneer Butter Masala', price: 220, quantity: 2, isVegetarian: true, notes: '' }];
const order = { id: 'o1', orderNumber: 'KD-20261227-001', tableId: 't4', tableNumber: '04', customerName: 'Ravi', customerPhone: '', ...computeTotals(items, { roundTotal: true }), items, discountSource: null, orderStatus: 'preparing', paymentStatus: 'pending', isClosed: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), statusHistory: [], version: 1 };
const settings = { gameEnabled: true, gameMaxDiscount: 5, newYearEnabled: true };
let session = null;
const sent = [];

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const pth = new URL(r.request().url()).pathname.replace(/^\/api/, '');
    let data = [];
    const offer = game.festiveOffer(settings);
    if (pth === '/orders/o1') data = order;
    else if (pth === '/orders/o1/game') data = { enabled: true, theme: offer.theme, maxDiscount: offer.maxDiscount, minDiscount: offer.minDiscount, timeLimitSec: 75, eligible: !session, reason: null, game: session ? game.publicState(session, session.deck) : null };
    else if (pth === '/orders/o1/game/start') {
      session = { theme: offer.theme, deck: game.newDeck(undefined, offer.cards), status: 'playing', matched: [], open: null, turns: 0, flips: 0, minDiscount: offer.minDiscount, maxDiscount: offer.maxDiscount, discountRate: 0, applied: false, startedAt: new Date() };
      data = { state: game.publicState(session, session.deck) };
    } else if (pth === '/orders/o1/game/flip') {
      const index = r.request().postDataJSON().index;
      sent.push({ index, at: Date.now() });
      await new Promise((res) => setTimeout(res, 400)); // slow server
      const res = game.applyFlip(session, session.deck, index);
      Object.assign(session, res.next);
      data = { state: game.publicState(session, session.deck), reveal: res.reveal, outcome: res.outcome };
    }
    r.fulfill({ json: { success: true, data } });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${BASE}/order/o1?t=tok.o1`);
  await p.click('[data-testid=game-play]');
  await p.waitForSelector('[data-testid=game-board]');
  const t0 = Date.now();
  await p.click('[data-testid=game-card-0]');
  await p.click('[data-testid=game-card-1]');
  const tapMs = Date.now() - t0;
  const waiting = await p.$$eval('.game-card-inner.is-waiting', (e) => e.length);
  ok(waiting >= 1 && tapMs < 400, `both taps taken at once (${tapMs} ms), ${waiting} card(s) turning while the server answers`);
  await p.waitForFunction(() => !document.querySelector('.game-card-inner.is-waiting'));
  ok(sent.length === 2 && sent[0].index === 0 && sent[1].index === 1 && sent[1].at - sent[0].at >= 400, 'both taps reach the server, in order, one at a time');
  ok(session.turns === 1 && !(await p.locator('[data-testid=game-error]').count()), 'one full turn counted, no "too fast" error');
  // Third tap right after a miss starts the next turn without waiting for the cards to drop.
  if (session.matched.length === 0) {
    await p.click('[data-testid=game-card-2]');
    await p.waitForFunction(() => !document.querySelector('.game-card-inner.is-waiting'));
    ok(sent.length === 3 && session.open === 2, 'next card can be tapped straight after a miss');
  }
  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
