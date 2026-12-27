/* Owner "Offers" tab, browser check with a mocked API (only Vite :5173 needed).
   Checks: owner sees the tab (waiter-level admin does not), past customers are built from order
   phone numbers (deduplicated over several pages, bad/cancelled skipped), the ready-made Christmas &
   New Year message names the hotel first and has the view-menu link, Send opens wa.me with the
   personal message and marks the customer sent, Copy works, edits and sent marks survive a reload.
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/offers.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const owner = { _id: 'u1', id: 'u1', name: 'Owner', email: 'owner@krishnadine.local', role: 'admin', isOwner: true };
const manager = { ...owner, _id: 'u2', id: 'u2', name: 'Manager', email: 'manager@krishnadine.local', isOwner: false };

const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const orders = [];
const add = (customerName, customerPhone, daysAgo, totalAmount, orderStatus = 'served') =>
  orders.push({ id: `o${orders.length + 1}`, orderNumber: `KD-${orders.length + 1}`, customerName, customerPhone, createdAt: day(daysAgo), totalAmount, orderStatus, items: [] });
add('Ravi Kumar', '9876543210', 1, 450);
add('Guest', '+91 98765 43210', 20, 300); // same person, older visit
add('Sunita Devi', '09123456789', 3, 820);
add('Amit', '12345', 2, 100); // invalid number, skipped
add('Walk-in', '', 2, 100); // no number, skipped
add('Cancelled Only', '9000000001', 4, 0, 'cancelled');
for (let i = 0; i < 230; i += 1) add(`Customer ${i}`, `7${String(100000000 + i)}`, 30 + i, 200); // forces 2 pages

let me = owner;
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1200, height: 1000 }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:5173' });
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.no-print.fixed.right-4{display:none!important}'; document.head.appendChild(st);
  }));
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('https://wa.me/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>WhatsApp</h1>' }));
  const pages = [];
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()); const pth = u.pathname.replace(/^\/api/, '');
    if (pth === '/auth/login' || pth === '/auth/me') return r.fulfill({ json: { success: true, data: { token: 'x', user: me, mustChangePassword: false } } });
    if (pth === '/orders') {
      const page = Number(u.searchParams.get('page') || 1); const limit = Number(u.searchParams.get('limit') || 25);
      pages.push(page);
      const sorted = [...orders].sort((a, c) => new Date(c.createdAt) - new Date(a.createdAt));
      return r.fulfill({ json: { success: true, data: sorted.slice((page - 1) * limit, page * limit), meta: { page, limit, total: sorted.length, pages: Math.ceil(sorted.length / limit) } } });
    }
    if (pth.startsWith('/offers/cloud')) return r.fulfill({ status: 404, json: { success: false, message: 'Not found' } }); // old server
    if (pth === '/reports/dashboard') return r.fulfill({ json: { success: true, data: null } });
    return r.fulfill({ json: { success: true, data: [] } });
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));

  await p.goto('http://localhost:5173/login');
  await p.fill('#email', owner.email); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/admin/);
  await p.getByTestId('dashboard-offers').waitFor({ timeout: 8000 });
  ok(await p.getByTestId('dashboard-offers').isVisible(), 'owner sees "Send offers" button on dashboard');
  ok(await p.getByRole('link', { name: 'Offers' }).first().isVisible(), 'owner sees Offers in the menu');
  await p.getByTestId('dashboard-offers').click();
  await p.waitForURL(/\/admin\/offers/);
  await p.getByText('The server is older than this page').waitFor();
  ok(true, 'Business API tab is first and explains an old server (redeploy Render)');
  await p.getByRole('tab', { name: /My WhatsApp/ }).click();
  await p.getByTestId('offer-customer-list').waitFor();
  ok(pages.includes(1) && pages.includes(2), 'loads every page of orders');

  const text = await p.getByTestId('offer-text').inputValue();
  ok(text.startsWith('🎆 *Krishna Hotel & Restaurant, Akbarpur*') && text.includes('New Year 2027'), 'ready-made New Year message comes first and names the hotel first');
  ok(text.includes('{{menu_link}}') && text.includes('{{name}}'), 'message has name and menu link');
  ok((await p.getByTestId('offer-menu-link').inputValue()) === 'https://krishna-dine.vercel.app/view-menu', 'menu link defaults to the live view-menu page');
  const preview = await p.getByTestId('offer-preview').innerText();
  ok(preview.includes('Namaste Ravi ji!') && preview.includes('https://krishna-dine.vercel.app/view-menu') && !preview.includes('{{'), 'preview fills name and link');

  const rows = p.getByTestId('offer-customer');
  const all = await p.getByRole('tab', { name: /All/ }).innerText();
  ok(/232/.test(all), `232 unique valid customers (got "${all.replace(/\s+/g, ' ')}")`);
  const first = await rows.first().innerText();
  ok(first.includes('Ravi Kumar') && first.includes('2 visits') && first.includes('750'), 'duplicate numbers merged, latest real name kept, visits and spend added');
  ok(!(await p.getByText('Cancelled Only').count()) && !(await p.getByText('Amit', { exact: true }).count()), 'cancelled-only and invalid numbers skipped');
  ok((await rows.count()) === 50, 'shows 50 at a time');
  await p.screenshot({ path: path.join(out, 'offers-1-page.png'), fullPage: true });

  // Send to Ravi
  const [popup] = await Promise.all([ctx.waitForEvent('page'), rows.first().getByTestId('offer-send').click()]);
  await popup.waitForURL(/wa\.me/);
  const wa = new URL(popup.url());
  ok(wa.hostname === 'wa.me' && wa.pathname === '/919876543210', 'opens WhatsApp chat with +91 number');
  const msg = wa.searchParams.get('text');
  ok(msg.startsWith('🎆 *Krishna Hotel & Restaurant, Akbarpur*') && msg.includes('Namaste Ravi ji!') && msg.includes('/view-menu'), 'WhatsApp message is personal and has the menu link');
  await popup.close();
  await p.waitForTimeout(700);
  ok((await p.getByRole('tab', { name: /Sent/ }).innerText()).includes('1'), 'customer moved to Sent');
  ok(!(await p.getByTestId('offer-customer-list').innerText()).includes('Ravi Kumar'), 'Ravi gone from Not sent');

  // Send next -> Sunita (Ravi done)
  const next = await p.getByTestId('offer-send-next').innerText();
  ok(next.includes('Sunita'), 'Send next points at the next customer');
  const [popup2] = await Promise.all([ctx.waitForEvent('page'), p.getByTestId('offer-send-next').click()]);
  await popup2.waitForURL(/wa\.me/);
  ok(new URL(popup2.url()).pathname === '/919123456789', 'Send next opens Sunita (0-prefixed number fixed)');
  await popup2.close();
  await p.waitForTimeout(700);

  // Copy message
  await rows.first().getByRole('button', { name: 'Copy message' }).click();
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  ok(clip.includes('Krishna Hotel & Restaurant') && clip.includes('/view-menu'), 'copy puts the message on the clipboard');
  await p.getByTestId('offer-copy').click();
  const clip2 = await p.evaluate(() => navigator.clipboard.readText());
  ok(clip2.includes('Namaste ji!'), 'Copy message without a customer reads "Namaste ji!"');

  // Hindi template + edit + persistence
  await p.getByRole('tab', { name: /क्रिसमस/ }).click();
  ok((await p.getByTestId('offer-text').inputValue()).startsWith('🎄 *कृष्णा होटल एंड रेस्टोरेंट, अकबरपुर*'), 'Hindi message names the hotel first');
  ok((await p.getByRole('tab', { name: /Sent/ }).innerText()).includes('0'), 'sent marks are per message');
  await p.getByTestId('offer-text').fill('*Krishna Hotel & Restaurant, Akbarpur*\nNew Year special for {{name}} ji: {{menu_link}}');
  await p.screenshot({ path: path.join(out, 'offers-2-hindi-edited.png') });
  await p.reload();
  await p.getByTestId('offer-customer-list').waitFor();
  ok((await p.getByTestId('offer-text').inputValue()).includes('New Year special'), 'edited message kept after reload');
  await p.getByRole('tab', { name: /New Year 2027 offer \(English\)/ }).click();
  ok((await p.getByRole('tab', { name: /Sent/ }).innerText()).includes('2'), 'sent marks kept after reload');
  await p.getByRole('tab', { name: /Sent/ }).click();
  await p.getByTestId('offer-undo').first().click();
  ok((await p.getByRole('tab', { name: /Sent/ }).innerText()).includes('1'), 'undo marks a customer not sent');

  // Mobile look
  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByRole('tab', { name: /Not sent/ }).click();
  await p.screenshot({ path: path.join(out, 'offers-3-mobile.png'), fullPage: true });

  // Non-owner admin: no tab, route redirects
  me = manager;
  await p.setViewportSize({ width: 1200, height: 1000 });
  await p.goto('http://localhost:5173/admin');
  await p.waitForTimeout(600);
  ok(!(await p.getByRole('link', { name: 'Offers' }).count()) && !(await p.getByTestId('dashboard-offers').count()), 'other admins do not see Offers');
  await p.goto('http://localhost:5173/admin/offers');
  await p.waitForTimeout(600);
  ok(!p.url().includes('/offers'), 'other admins are sent away from /admin/offers');

  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
  console.log('ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
