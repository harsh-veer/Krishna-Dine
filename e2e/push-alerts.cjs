/* Browser check for order alerts on the owner, kitchen and waiter panels, against a mock API + Socket.IO on :5000.
   Needs a PRODUCTION build served on :5173 (`npm run build && npx vite preview --port 5173` in client/) so the
   service worker registers. Usage: SHOTS=dir CHROME=/path/to/chrome node e2e/push-alerts.cjs */
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');
const { Server } = require(path.join(__dirname, '..', 'server', 'node_modules', 'socket.io'));

const SHOTS = process.env.SHOTS || '.';
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('  ✓ ' + m); };
const VAPID = 'BBawq6E5aISJhZ87Gjtcz1bk1mB6lCNyC6ZDp_fUyBIrjXUXzwmf4oWLn3EZbPCoE7gVOKNzSxsTFQOFMxhvaRk';
const users = {
  admin: { id: 'u1', _id: 'u1', name: 'Owner', email: 'admin@kd.local', role: 'admin', isOwner: true },
  kitchen: { id: 'u2', _id: 'u2', name: 'Chef', email: 'kitchen@kd.local', role: 'kitchen' },
  waiter: { id: 'u3', _id: 'u3', name: 'Ravi', email: 'waiter@kd.local', role: 'waiter' },
};
const registered = [];
const tests = [];
let keyBroken = false;

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const p = req.url.split('?')[0].replace(/^\/api/, '');
    const role = (req.headers.authorization || '').replace('Bearer ', '');
    const json = body ? JSON.parse(body) : {};
    let data = [];
    if (p === '/auth/login') { const r = json.email.split('@')[0]; data = { token: r, user: users[r], mustChangePassword: false }; }
    else if (p === '/auth/me') data = { user: users[role], mustChangePassword: false };
    else if (p === '/push/key' && keyBroken) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: { message: 'Background alerts are not set up on the server: test', code: 'PUSH_NOT_READY' } }));
    } else if (p === '/push/key') data = { publicKey: VAPID };
    else if (p === '/push/subscribe') { registered.push({ role, endpoint: json.endpoint }); data = { subscribed: true }; }
    else if (p === '/push/status') data = { byRole: { admin: registered.filter((r) => r.role === 'admin').length, kitchen: registered.filter((r) => r.role === 'kitchen').length, waiter: registered.filter((r) => r.role === 'waiter').length }, thisDevice: { registered: true } };
    else if (p === '/push/test') { tests.push({ role, endpoint: json.endpoint }); data = { devices: 1, sent: 1, errors: [] }; }
    else if (p === '/orders') data = [];
    else if (p.startsWith('/orders/ratings')) data = { ratings: [] };
    else if (p === '/settings') data = { restaurantName: 'Krishna Hotel' };
    else if (p.startsWith('/dashboard') || p.startsWith('/reports')) data = {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, data, meta: { total: 0 } }));
  });
});
const io = new Server(server, { cors: { origin: true, credentials: true } });

const order = (id) => ({ id, tableNumber: 5, customerName: 'Guest', items: [{ quantity: 2 }], orderStatus: 'pending', version: 1, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() });

async function run(browser, role, startUrl) {
  console.log(`\n${role}`);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await ctx.grantPermissions(['notifications'], { origin: 'http://localhost:5173' });
  await ctx.addInitScript(() => {
    // Headless Chrome has no push service ("Registration failed - permission denied"), so the browser's
    // subscription is faked here. Everything else (permission, server registration, service worker
    // push handling, notification, sound) is real.
    const fake = () => {
      const ep = localStorage.getItem('fakePush');
      if (!ep) return null;
      return { endpoint: ep, expirationTime: null, options: { applicationServerKey: null }, toJSON: () => ({ endpoint: ep, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { localStorage.removeItem('fakePush'); return true; } };
    };
    PushManager.prototype.getSubscription = async function getSubscription() { return fake(); };
    PushManager.prototype.subscribe = async function subscribe() { localStorage.setItem('fakePush', 'https://fcm.googleapis.com/fcm/send/fake-' + Math.random().toString(36).slice(2)); return fake(); };
    window.__tones = 0;
    window.__siren = 0;
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() { if (this.loop) window.__hum = this; else window.__siren += 1; return origPlay.call(this); };
    const orig = (window.AudioContext || window.webkitAudioContext).prototype.createOscillator;
    (window.AudioContext || window.webkitAudioContext).prototype.createOscillator = function patched() { window.__tones += 1; return orig.call(this); };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  keyBroken = role === 'admin'; // first run: the server's alert setup is broken
  await page.goto('http://localhost:5173/login');
  await page.fill('#email', `${role}@kd.local`); await page.fill('#password', 'whatever123');
  await page.click('button[type=submit]');
  await page.waitForURL(new RegExp(startUrl));
  if (role === 'admin') await page.goto('http://localhost:5173/admin/orders'); // the mock has no dashboard data
  await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready, null, { timeout: 10000 });

  await page.getByTestId('alerts-button').waitFor({ timeout: 10000 });
  await page.getByTestId('alerts-banner').waitFor({ timeout: 10000 });
  ok(await page.getByTestId('alerts-button').isVisible(), 'Alerts button shows on the panel');
  ok(await page.getByTestId('alerts-banner').isVisible(), 'Banner asks to turn on order alerts');
  await page.screenshot({ path: `${SHOTS}/alerts-${role}-1-off.png` });

  if (role === 'admin') {
    // A server-side failure is explained on the phone instead of "status code 500".
    await page.getByTestId('alerts-banner').locator('button').first().click();
    await page.getByTestId('push-error').waitFor({ timeout: 10000 });
    ok(/not set up on the server/.test(await page.getByTestId('push-error').textContent()), 'Server setup error is shown in plain words');
    await page.screenshot({ path: `${SHOTS}/alerts-admin-error.png` });
    keyBroken = false;
    await page.getByTestId('push-enable').click();
    await page.keyboard.press('Escape');
  } else await page.getByTestId('alerts-banner').locator('button').first().click();
  await page.locator('[data-testid=alerts-button][data-state=on]').waitFor({ timeout: 15000 }).catch(async (e) => { console.log('push state:', await page.getByTestId('alerts-button').getAttribute('data-push'), await page.getByTestId('alerts-button').getAttribute('data-error'), await page.locator('.bg-red-50').allTextContents()); await page.screenshot({ path: SHOTS + '/fail.png' }); throw e; });
  ok(registered.some((r) => r.role === role), `This phone is registered for background alerts as ${role}`);
  ok(!(await page.getByTestId('alerts-banner').isVisible()), 'Banner disappears once alerts are on');

  await page.getByTestId('alerts-button').click();
  await page.getByTestId('alerts-sheet').waitFor();
  if (role !== 'admin') {
    await page.waitForFunction(() => window.__hum && !window.__hum.paused, null, { timeout: 5000 });
    const humPlaying = await page.evaluate(() => Boolean(window.__hum && !window.__hum.paused && window.__hum.loop));
    const txt = await page.getByTestId('locked-toggle').textContent();
    ok(/Turn off/.test(txt), 'Ring-with-screen-locked is on by default for ' + role);
    ok(/Listening for new orders/.test(await page.getByTestId('alerts-sheet').textContent()) && humPlaying === true, 'Background keep-alive sound is playing (lock screen shows "Listening for new orders")');
  } else {
    ok(/Turn on/.test(await page.getByTestId('locked-toggle').textContent()), 'Ring-with-screen-locked is off by default for the owner');
  }
  await page.getByTestId('alerts-test').click();
  await page.getByTestId('alerts-test-result').waitFor();
  ok(tests.some((t) => t.role === role && t.endpoint), 'Test alert is sent to this phone only');
  await page.getByTestId('alerts-devices').waitFor();
  await page.screenshot({ path: `${SHOTS}/alerts-${role}-2-sheet.png`, fullPage: false });
  await page.keyboard.press('Escape');

  // A push message arrives in the service worker (as it would with the app in the background).
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  const regId = await new Promise((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { const r = e.registrations.find((x) => x.scopeURL.startsWith('http://localhost:5173')); if (r) resolve(r.registrationId); });
  });
  const before = await page.evaluate(() => window.__tones + window.__siren);
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: 'http://localhost:5173', registrationId: regId, data: JSON.stringify({ type: 'new-order', title: 'New order · Table 9', body: '2 items', tag: 'order-x', url: '/kitchen' }) });
  let notes = [];
  for (let i = 0; i < 40 && !notes.length; i += 1) {
    notes = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((n) => n.map((x) => ({ title: x.title, requireInteraction: x.requireInteraction, tag: x.tag }))));
    if (!notes.length) await page.waitForTimeout(200);
  }
  if (!notes.length) await page.screenshot({ path: `${SHOTS}/fail-notes-${role}.png` });
  ok(notes.length && notes[0].title === 'New order · Table 9' && notes[0].requireInteraction, 'Push message shows a phone notification that stays until tapped');
  await page.waitForFunction((b) => window.__tones + window.__siren > b, before, { timeout: 5000 });
  ok(true, 'Open panel also rings when the push arrives');

  if (role !== 'kitchen') {
    await page.waitForTimeout(3500); // past the de-duplication window
    const b2 = await page.evaluate(() => window.__tones + window.__siren);
    io.emit('new-order', { order: order('o-' + role) });
    await page.getByTestId('new-order-toast').waitFor({ timeout: 8000 });
    await page.getByTestId('stop-ringing').waitFor();
    ok(await page.evaluate((b) => window.__tones + window.__siren > b, b2), 'Live new order rings and pops up on the panel');
    ok(await page.evaluate(() => window.__siren > 0), 'Ringing uses the alarm-tone audio player (keeps working with the screen locked)');
    await page.screenshot({ path: `${SHOTS}/alerts-${role}-3-ringing.png` });
    io.emit('order-accepted', { order: { ...order('o-' + role), orderStatus: 'accepted' } });
    await page.getByTestId('stop-ringing').waitFor({ state: 'detached', timeout: 5000 });
    ok(true, 'Ringing stops as soon as the kitchen accepts the order');
  }
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  await ctx.close();
}

(async () => {
  await new Promise((r) => server.listen(5000, r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    await run(browser, 'admin', '/admin');
    await run(browser, 'kitchen', '/kitchen');
    await run(browser, 'waiter', '/waiter');
  } finally {
    await browser.close();
    io.close(); server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
