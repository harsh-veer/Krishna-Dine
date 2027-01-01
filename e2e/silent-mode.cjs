/* Browser check: inside the KD Staff app, the panel's own order sound follows the phone's
   Silent / Vibrate / Ring setting that the app reports (window.KrishnaDineApp.status().ringer).
   Fake bridge, mock API + Socket.IO on :5000, production build on :5173 (npx vite preview --port 5173).
   Firebase is left "not ready" on purpose so the panel, not the app, does the ringing.
   Usage: SHOTS=dir CHROME=/path/to/chrome node e2e/silent-mode.cjs */
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');
const { Server } = require(path.join(__dirname, '..', 'server', 'node_modules', 'socket.io'));

const SHOTS = process.env.SHOTS || '.';
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('  ✓ ' + m); };
const waiter = { id: 'u3', _id: 'u3', name: 'Ravi', email: 'waiter@kd.local', role: 'waiter' };

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const p = req.url.split('?')[0].replace(/^\/api/, '');
    let data = [];
    const fail = (code, message, error) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { message, code: error } })); };
    if (p === '/auth/login') data = { token: 'waiter', user: waiter, mustChangePassword: false };
    else if (p === '/auth/me') data = { user: waiter, mustChangePassword: false };
    else if (p === '/push/key' || p === '/push/subscribe') return fail(400, 'web push must not be used inside the app', 'X');
    else if (p === '/push/fcm/config') return fail(503, 'Alarm alerts are not set up on the server yet.', 'FCM_NOT_READY');
    else if (p === '/push/status') data = { byRole: {}, thisDevice: { registered: false }, app: { configured: false, problem: '', byRole: {}, thisDevice: { registered: false } } };
    else if (p.startsWith('/orders/ratings')) data = { ratings: [] };
    else if (p === '/settings') data = { restaurantName: 'Krishna Hotel' };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, data, meta: { total: 0 } }));
  });
});
const io = new Server(server, { cors: { origin: true, credentials: true } });
let n = 0;
const order = () => ({ id: `o${n += 1}`, tableNumber: 5, customerName: 'Guest', items: [{ quantity: 2 }], orderStatus: 'pending', version: 1, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() });

async function run(browser, ringer) {
  console.log(`\nphone on ${ringer}`);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await ctx.addInitScript((r) => {
    window.KrishnaDineApp = {
      status: () => JSON.stringify({ version: '1.2.0', notifications: true, fullScreen: true, battery: true, alarmVolume: 80, ringer: r, firebase: false, token: '', ready: false }),
      init: () => {}, openSetup: () => {}, signedOut: () => {}, testAlarm: () => {}, saveFile: () => {},
    };
    window.__sound = 0; window.__vibrate = 0;
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() { if (!this.loop) window.__sound += 1; return origPlay.call(this); };
    const AC = window.AudioContext || window.webkitAudioContext;
    const orig = AC.prototype.createOscillator;
    AC.prototype.createOscillator = function patched() { window.__sound += 1; return orig.call(this); };
    Object.defineProperty(navigator, 'vibrate', { value: () => { window.__vibrate += 1; return true; } });
  }, ringer);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://localhost:5173/login');
  await page.fill('#email', 'waiter@kd.local'); await page.fill('#password', 'whatever123');
  await page.click('button[type=submit]');
  await page.waitForURL(/waiter/);
  await page.locator('[data-testid=alerts-button]').waitFor({ timeout: 10000 });
  await page.mouse.click(200, 400); // a tap unlocks page audio
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => ({ s: window.__sound, v: window.__vibrate }));
  io.emit('new-order', { order: order() });
  await page.getByTestId('new-order-toast').waitFor({ timeout: 8000 });
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({ s: window.__sound, v: window.__vibrate }));
  const sound = after.s > before.s; const vib = after.v > before.v;
  if (ringer === 'silent') ok(!sound && !vib, 'Silent: new order shows, no sound, no vibration');
  if (ringer === 'vibrate') ok(!sound && vib, 'Vibrate: new order vibrates only');
  if (ringer === 'ring') ok(sound && vib, 'Ring: new order plays the tone and vibrates');

  await page.getByTestId('alerts-button').click();
  await page.getByTestId('alerts-sheet').waitFor();
  const note = await page.getByTestId('ringer-note').textContent().catch(() => '');
  if (ringer === 'silent') ok(/Silent/.test(note), 'Alerts sheet says the phone is on Silent');
  if (ringer === 'vibrate') ok(/Vibrate/.test(note), 'Alerts sheet says the phone is on Vibrate');
  if (ringer === 'ring') ok(!note, 'No silent note when the phone rings normally');
  ok(/does not ring/.test(await page.getByTestId('alerts-sheet').textContent()), 'Sheet explains that Silent means no ring');
  await page.screenshot({ path: `${SHOTS}/silent-mode-${ringer}.png` });
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  await ctx.close();
}

(async () => {
  await new Promise((r) => server.listen(5000, r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    for (const r of ['silent', 'vibrate', 'ring']) await run(browser, r);
  } finally {
    await browser.close();
    io.close(); server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
