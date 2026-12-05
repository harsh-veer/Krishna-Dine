/* Browser check of the staff panels running inside the "KD Staff" Android app, with a fake
   window.KrishnaDineApp bridge and a mock API + Socket.IO on :5000. Needs a production build on :5173
   (npm run build && npx vite preview --port 5173 in client/).
   Usage: SHOTS=dir CHROME=/path/to/chrome node e2e/staff-app.cjs */
const http = require('http');
const path = require('path');
const { chromium } = require('playwright');
const { Server } = require(path.join(__dirname, '..', 'server', 'node_modules', 'socket.io'));

const SHOTS = process.env.SHOTS || '.';
const ok = (c, m) => { if (!c) throw new Error('FAILED: ' + m); console.log('  ✓ ' + m); };
const users = {
  admin: { id: 'u1', _id: 'u1', name: 'Owner', email: 'admin@kd.local', role: 'admin', isOwner: true },
  kitchen: { id: 'u2', _id: 'u2', name: 'Chef', email: 'kitchen@kd.local', role: 'kitchen' },
  waiter: { id: 'u3', _id: 'u3', name: 'Ravi', email: 'waiter@kd.local', role: 'waiter' },
};
const FB = { projectId: 'kd-test', senderId: '123', appId: '1:123:android:abc', apiKey: 'AIza', packageName: 'com.krishnadine.staff' };
let fcmReady = true;
const registered = [];
const unregistered = [];
const tests = [];

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const p = req.url.split('?')[0].replace(/^\/api/, '');
    const role = (req.headers.authorization || '').replace('Bearer ', '');
    const json = body ? JSON.parse(body) : {};
    let data = [];
    const fail = (code, message, error) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: false, error: { message, code: error } })); };
    if (p === '/auth/login') { const r = json.email.split('@')[0]; data = { token: r, user: users[r], mustChangePassword: false }; }
    else if (p === '/auth/me') data = { user: users[role], mustChangePassword: false };
    else if (p === '/auth/logout') data = {};
    else if (p === '/push/key' || p === '/push/subscribe') return fail(400, 'web push must not be used inside the app', 'X');
    else if (p === '/push/fcm/config') { if (!fcmReady) return fail(503, 'Alarm alerts are not set up on the server yet. The server has no Firebase service account key yet.', 'FCM_NOT_READY'); data = FB; }
    else if (p === '/push/fcm/register') { registered.push({ role, token: json.token, appVersion: json.appVersion }); data = { registered: true }; }
    else if (p === '/push/fcm/unregister') { unregistered.push(json.token); data = {}; }
    else if (p === '/push/status') data = { byRole: {}, thisDevice: { registered: false }, app: { configured: true, problem: '', byRole: { admin: 1, kitchen: 2, waiter: 1 }, thisDevice: { registered: true } } };
    else if (p === '/push/test') { tests.push({ role, ...json }); data = { devices: 1, sent: 1, errors: [], app: { devices: 1, sent: 1 } }; }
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

async function run(browser, role, startUrl, { phoneReady = true } = {}) {
  console.log(`\n${role}${phoneReady ? '' : ' (phone settings missing)'}`);
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await ctx.addInitScript((ready) => {
    // What the Android app adds to the page (see android/.../NativeBridge.kt).
    window.__native = { inits: [], setup: 0, signedOut: 0 };
    window.KrishnaDineApp = {
      status: () => JSON.stringify({ version: '1.0.0', notifications: ready, fullScreen: ready, battery: ready, alarmVolume: 80, firebase: true, token: 'tok-abcdefghijklmnopqrstuvwxyz', ready: true }),
      init: (cfg, api) => {
        window.__native.inits.push({ cfg: JSON.parse(cfg), api });
        setTimeout(() => window.dispatchEvent(new CustomEvent('kd-native', { detail: { kind: 'token', token: 'tok-abcdefghijklmnopqrstuvwxyz', error: '' } })), 50);
      },
      openSetup: () => { window.__native.setup += 1; },
      signedOut: () => { window.__native.signedOut += 1; },
      testAlarm: () => {},
      saveFile: () => {},
    };
    window.__tones = 0; window.__siren = 0; window.__hum = null;
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() { if (this.loop) window.__hum = this; else window.__siren += 1; return origPlay.call(this); };
    const AC = window.AudioContext || window.webkitAudioContext;
    const orig = AC.prototype.createOscillator;
    AC.prototype.createOscillator = function patched() { window.__tones += 1; return orig.call(this); };
  }, phoneReady);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://localhost:5173/login');
  await page.fill('#email', `${role}@kd.local`); await page.fill('#password', 'whatever123');
  await page.click('button[type=submit]');
  await page.waitForURL(new RegExp(startUrl));
  if (role === 'admin') await page.goto('http://localhost:5173/admin/orders');

  if (!fcmReady) {
    await page.getByTestId('alerts-button').click();
    await page.getByTestId('push-error').waitFor({ timeout: 10000 });
    ok(/not set up on the server/.test(await page.getByTestId('push-error').textContent()), 'Missing Firebase setup on the server is explained in plain words');
    await page.screenshot({ path: `${SHOTS}/app-${role}-server-not-ready.png` });
    await ctx.close();
    return;
  }

  await page.locator('[data-testid=alerts-button]').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => window.__native.inits.length > 0, null, { timeout: 10000 });
  const init = await page.evaluate(() => window.__native.inits[0]);
  ok(init.cfg.appId === FB.appId && init.api === 'http://localhost:5173', 'Panel hands the server\'s Firebase settings and API address to the app');
  await page.waitForFunction(() => true);
  for (let i = 0; i < 50 && !registered.some((r) => r.role === role); i += 1) await page.waitForTimeout(100);
  ok(registered.some((r) => r.role === role && r.token.startsWith('tok-') && r.appVersion === '1.0.0'), `Phone token registered with the server as ${role}`);
  ok(await page.evaluate(() => !window.__hum), 'No browser keep-alive hum inside the app (the app rings by itself)');

  if (!phoneReady) {
    await page.getByTestId('alerts-banner').waitFor({ timeout: 5000 });
    ok(true, 'Banner shows while phone settings (battery, lock screen) are missing');
    await page.getByTestId('alerts-banner').locator('button').first().click();
    await page.waitForFunction(() => window.__native.setup > 0, null, { timeout: 5000 });
    ok(true, 'Tapping it opens the app\'s phone settings checklist');
    await page.getByTestId('alerts-button').click();
    await page.getByTestId('app-setup').waitFor();
    await page.screenshot({ path: `${SHOTS}/app-${role}-settings-missing.png` });
    await ctx.close();
    return;
  }

  await page.locator('[data-testid=alerts-button][data-state=on]').waitFor({ timeout: 10000 });
  ok(!(await page.getByTestId('alerts-banner').isVisible().catch(() => false)), 'Alerts show as on, no banner');
  await page.getByTestId('alerts-button').click();
  await page.getByTestId('alerts-sheet').waitFor();
  const sheet = await page.getByTestId('alerts-sheet').textContent();
  ok(/rings even when locked/.test(sheet) && /Phone settings for the alarm/.test(sheet), 'Sheet shows the app alarm rows');
  ok(!/Ring with the screen locked \(Android\)/.test(sheet) && !/Turn on sound/.test(sheet), 'Browser-only rows are hidden in the app');
  await page.getByTestId('alerts-test').click();
  await page.getByTestId('alerts-test-result').waitFor();
  ok(tests.some((t) => t.role === role && t.fcmToken === 'tok-abcdefghijklmnopqrstuvwxyz' && !t.endpoint), 'Test alarm goes to this phone through the app token');
  ok(/ring like an alarm clock/.test(await page.getByTestId('alerts-test-result').textContent()), 'Test result explains what should happen');
  await page.getByTestId('alerts-app-devices').waitFor();
  await page.screenshot({ path: `${SHOTS}/app-${role}-sheet.png` });
  await page.keyboard.press('Escape');

  if (role !== 'kitchen') {
    const b = await page.evaluate(() => window.__tones + window.__siren);
    io.emit('new-order', { order: order('o-' + role) });
    await page.getByTestId('new-order-toast').waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    ok(await page.evaluate((x) => window.__tones + window.__siren === x, b), 'Panel shows the new order but leaves the ringing to the app (no double sound)');
  }

  // Sign out: this phone stops getting alarms.
  await page.evaluate(() => { localStorage.clear(); });
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  await ctx.close();
}

async function logoutCheck(browser) {
  console.log('\nsign out');
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await ctx.addInitScript(() => {
    window.__native = { signedOut: 0 };
    window.KrishnaDineApp = {
      status: () => JSON.stringify({ notifications: true, fullScreen: true, battery: true, token: 'tok-logout-abcdefghijklmnop', ready: true }),
      init: () => setTimeout(() => window.dispatchEvent(new CustomEvent('kd-native', { detail: { kind: 'token', token: 'tok-logout-abcdefghijklmnop' } })), 20),
      openSetup: () => {}, signedOut: () => { window.__native.signedOut += 1; }, saveFile: () => {},
    };
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:5173/login');
  await page.fill('#email', 'waiter@kd.local'); await page.fill('#password', 'whatever123');
  await page.click('button[type=submit]');
  await page.waitForURL(/waiter/);
  await page.locator('button[title^="Signed in as"]').click();
  for (let i = 0; i < 30 && !unregistered.length; i += 1) await page.waitForTimeout(100);
  ok(unregistered.includes('tok-logout-abcdefghijklmnop'), 'Signing out removes this phone from order alarms');
  ok(await page.evaluate(() => window.__native.signedOut === 1), 'App is told to stop any ringing');
  await ctx.close();
}

(async () => {
  await new Promise((r) => server.listen(5000, r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    await run(browser, 'kitchen', '/kitchen');
    await run(browser, 'waiter', '/waiter');
    await run(browser, 'admin', '/admin');
    await run(browser, 'waiter', '/waiter', { phoneReady: false });
    fcmReady = false;
    await run(browser, 'kitchen', '/kitchen');
    fcmReady = true;
    await logoutCheck(browser);
  } finally {
    await browser.close();
    io.close(); server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
