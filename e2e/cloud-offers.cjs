/* Offers > Business API tab (krishna_merry), browser check with a mocked API (only Vite :5173 needed).
   Checks: tab opens first, template check shows approved krishna_merry with its View Menu link and
   preview, test send to own number, select + confirm + batches of 10, already-sent skipped, STOP
   marks a customer, a token error stops the run, Send again, template name saved in settings.
   Usage: PW_CHROMIUM=/usr/bin/google-chrome node e2e/cloud-offers.cjs [outDir] */
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || require('os').tmpdir();
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const owner = { _id: 'u1', id: 'u1', name: 'Owner', email: 'owner@krishnadine.local', role: 'admin', isOwner: true };

const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const orders = [];
const add = (customerName, customerPhone, daysAgo, totalAmount) =>
  orders.push({ id: `o${orders.length + 1}`, orderNumber: `KD-${orders.length + 1}`, customerName, customerPhone, createdAt: day(daysAgo), totalAmount, orderStatus: 'served', items: [] });
add('Ravi Kumar', '9876543210', 1, 450);
add('Sunita Devi', '9123456789', 3, 820);
for (let i = 0; i < 23; i += 1) add(`Customer ${i}`, `7${String(100000000 + i)}`, 5 + i, 200);

const merry = {
  name: 'krishna_merry', language: 'en', status: 'APPROVED', category: 'MARKETING', named: false, bodyVars: [],
  headerFormat: 'TEXT', headerText: 'Merry Christmas!!!', footerText: 'Reply STOP to opt out',
  bodyText: "Hello Sir ! Merry Christmas from Krishna Hotel & Restaurant, Akbarpur! 🎅🎁\n\nCome dine with us again. Scan your table QR, order, and play Santa's game to win 5% to 10% off your bill.\n\nNew Year special offers are coming soon. Stay tuned!\n\n100% pure veg 🌿",
  buttons: [
    { index: 0, type: 'URL', text: 'View Menu', url: 'https://krishna-dine.vercel.app/view-menu{{1}}', dynamic: true },
    { index: 1, type: 'PHONE_NUMBER', text: 'Call Now', phone: '+919876500000', dynamic: false },
  ],
};

const srv = { marketing: { templateName: 'krishna_merry', templateLang: 'en', bodyParams: [], paramNames: [], headerParam: 'none', buttonValue: '' }, sends: {}, optOut: [], batches: [], tests: [], failToken: false, saved: null };

(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.no-print.fixed.right-4{display:none!important}'; document.head.appendChild(st);
  }));
  await ctx.route('**/socket.io/**', (r) => r.abort());
  await ctx.route('**/api/**', async (r) => {
    const u = new URL(r.request().url()); const pth = u.pathname.replace(/^\/api/, '');
    const body = r.request().postDataJSON ? (() => { try { return r.request().postDataJSON(); } catch { return null; } })() : null;
    const j = (data, status = 200) => r.fulfill({ status, json: status === 200 ? { success: true, data } : { success: false, message: data } });
    if (pth === '/auth/login' || pth === '/auth/me') return j({ token: 'x', user: owner, mustChangePassword: false });
    if (pth === '/orders') {
      const page = Number(u.searchParams.get('page') || 1); const limit = Number(u.searchParams.get('limit') || 25);
      return r.fulfill({ json: { success: true, data: orders.slice((page - 1) * limit, page * limit), meta: { page, limit, total: orders.length, pages: Math.ceil(orders.length / limit) } } });
    }
    if (pth === '/offers/cloud') return j({ ready: true, wabaSet: true, marketing: srv.marketing, campaign: `${srv.marketing.templateName}:en`, sends: srv.sends, optOut: srv.optOut, valueOptions: [{ value: 'name', label: 'Customer name' }] });
    if (pth === '/offers/cloud/check' && srv.unreadable) return j({ ok: false, unchecked: true, problems: [], buttonUrls: [], template: null, warning: 'Could not read the template from Meta, so it was not checked: Meta would not list templates for WhatsApp Business Account ID 1484172927012258. Meta said: Invalid parameter', hint: 'You can still send. Send a test to yourself first.' });
    if (pth === '/offers/cloud/check') return j({ ok: true, problems: [], note: srv.checkNote, template: merry, buttonUrls: [{ text: 'View Menu', url: 'https://krishna-dine.vercel.app/view-menu?from=whatsapp', value: '?from=whatsapp' }] });
    if (pth === '/offers/cloud/test') { srv.tests.push(body.phone); return j({ sent: true, phone: '+919999900000' }); }
    if (pth === '/offers/cloud/opt-out') {
      const p91 = `91${body.phone.slice(-10)}`;
      srv.optOut = body.optedOut ? [...new Set([...srv.optOut, p91])] : srv.optOut.filter((x) => x !== p91);
      return j({ optOut: srv.optOut });
    }
    if (pth === '/offers/cloud/send') {
      srv.batches.push(body);
      let stopped = null;
      const results = body.customers.map((c) => {
        if (stopped) return { ...c, result: 'skipped', reason: 'Stopped' };
        if (srv.optOut.includes(c.phone)) return { ...c, result: 'skipped', reason: 'Stopped offers' };
        if (srv.sends[c.phone]?.status === 'sent' && !body.resend) return { ...c, result: 'skipped', reason: 'Already sent' };
        if (srv.failToken) { stopped = 'The access token is wrong or has expired.'; srv.sends[c.phone] = { status: 'failed', error: stopped, at: new Date().toISOString() }; return { ...c, result: 'failed', reason: stopped }; }
        srv.sends[c.phone] = { status: 'sent', at: new Date().toISOString() };
        return { ...c, result: 'sent' };
      });
      return j({ results, stopped });
    }
    if (pth === '/settings/whatsapp' && r.request().method() === 'PUT') { srv.saved = body; srv.marketing = { ...srv.marketing, ...body.marketing }; return j({}); }
    if (pth === '/reports/dashboard') return j(null);
    return j([]);
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));

  await p.goto('http://localhost:5173/login');
  await p.fill('#email', owner.email); await p.fill('#password', 'Admin@12345x1');
  await p.click('button[type=submit]');
  await p.waitForURL(/\/admin/);
  await p.goto('http://localhost:5173/admin/offers');
  await p.getByTestId('mk-check-result').waitFor({ timeout: 8000 });
  await p.getByTestId('mk-customer-list').waitFor();
  ok((await p.getByTestId('mk-name').inputValue()) === 'krishna_merry', 'Business API tab opens first with krishna_merry');
  const res = await p.getByTestId('mk-check-result').innerText();
  ok(/approved and ready/.test(res) && res.includes('MARKETING'), 'template check says approved marketing template');
  const prev = await p.getByTestId('cloud-offer-preview').innerText();
  ok(prev.includes('Merry Christmas!!!') && prev.includes('Reply STOP') && prev.includes('View Menu') && prev.includes('Call Now'), 'preview shows header, footer and both buttons');
  ok((await p.getByText('https://krishna-dine.vercel.app/view-menu?from=whatsapp').count()) > 0, 'shows where View Menu opens');
  ok(/25/.test(await p.getByRole('tab', { name: /Not sent/ }).innerText()), '25 customers not sent yet');
  await p.screenshot({ path: path.join(out, 'cloud-offers-1-page.png'), fullPage: true });

  // Test to own number
  await p.getByTestId('mk-test-phone').fill('99999 00000');
  await p.getByTestId('mk-test').click();
  await p.getByText(/Test sent to \+919999900000/).waitFor();
  ok(srv.tests.length === 1, 'test send goes to the typed number only');

  // Select 2 and send
  const rows = p.getByTestId('mk-customer');
  await rows.nth(0).locator('input[type=checkbox]').check();
  await rows.nth(1).locator('input[type=checkbox]').check();
  await p.getByTestId('mk-send-selected').click();
  await p.getByTestId('mk-confirm').waitFor();
  ok((await p.getByRole('dialog').innerText()).includes('2 customers'), 'confirm says how many');
  await p.screenshot({ path: path.join(out, 'cloud-offers-2-confirm.png') });
  await p.getByTestId('mk-confirm').click();
  await p.getByText('Done: 2 sent, 0 failed, 0 skipped').waitFor();
  ok(srv.batches.length === 1 && srv.batches[0].customers.length === 2 && srv.batches[0].customers[0].phone === '919876543210', 'selected customers sent in one batch');
  await p.getByRole('tab', { name: /^Sent\s*2/ }).waitFor({ timeout: 5000 });
  ok(true, 'they move to Sent');

  // STOP a customer
  await rows.first().getByTestId('mk-stop').click();
  await p.getByText('Marked: no more offers').waitFor();
  ok(srv.optOut.length === 1, 'STOP saved on the server');

  // Send to all not sent: 22 left -> batches of 10, 10, 2
  srv.batches = [];
  await p.getByTestId('mk-send-all').click();
  ok((await p.getByRole('dialog').innerText()).includes('22 customers'), 'all-not-sent skips sent and stopped');
  await p.getByTestId('mk-confirm').click();
  await p.getByText('Done: 22 sent').waitFor();
  ok(srv.batches.map((x) => x.customers.length).join(',') === '10,10,2', 'sent in batches of 10');
  ok(srv.batches.every((x) => !x.customers.some((c) => srv.optOut.includes(c.phone))), 'stopped customer never sent');
  await p.screenshot({ path: path.join(out, 'cloud-offers-3-done.png'), fullPage: true });

  // Send again to one sent customer, with a token error -> run stops and shows why
  srv.failToken = true;
  await p.getByRole('tab', { name: /^Sent/ }).click();
  await rows.first().getByRole('button', { name: 'Send again' }).click();
  await p.getByTestId('mk-confirm').click();
  await p.getByText(/Stopped: The access token is wrong/).waitFor();
  ok(srv.batches.at(-1).resend === true, 'Send again asks the server to resend');
  await p.getByRole('tab', { name: /Failed\s*1/ }).waitFor({ timeout: 5000 });
  ok(true, 'failed customer listed under Failed');

  // Full link typed in the button box -> warning + Clear
  await p.getByTestId('mk-btn').fill('https://krishna-dine.vercel.app/view-menu');
  ok(await p.getByText('Not a full link here').isVisible(), 'warns when a full link is typed in the button box');
  await p.getByRole('button', { name: 'Clear' }).click();
  ok((await p.getByTestId('mk-btn').inputValue()) === '', 'Clear empties the button box');

  // Wrong Business Account ID found from the token -> note says which to save
  srv.checkNote = 'The saved WhatsApp Business Account ID (555) is wrong. Your token\'s account is 888: put that in Settings > WhatsApp bill and save.';
  await p.getByTestId('mk-check').click();
  await p.getByTestId('mk-check-note').waitFor();
  ok((await p.getByTestId('mk-check-note').innerText()).includes('888'), 'check shows the right Business Account ID to save');

  // Template cannot be read (token without template rights): warning only, sending still allowed
  srv.unreadable = true;
  await p.getByTestId('mk-check').click();
  await p.getByTestId('mk-check-warning').waitFor();
  ok((await p.getByTestId('mk-check-warning').innerText()).includes('You can still send'), 'unreadable template is a warning that says sending still works');
  ok(await p.getByTestId('mk-test').isEnabled() && await p.getByTestId('mk-send-all').isEnabled(), 'test and send stay enabled without the template check');
  await p.screenshot({ path: path.join(out, 'cloud-offers-5-unchecked.png') });
  srv.unreadable = false;

  // Change template name -> must save before sending
  await p.getByTestId('mk-name').fill('krishna_newyear');
  ok(await p.getByTestId('mk-send-all').isDisabled(), 'sending waits until the new template is saved');
  await p.getByTestId('mk-save').click();
  await p.getByText('Offer template saved').waitFor();
  ok(srv.saved.marketing.templateName === 'krishna_newyear' && srv.saved.marketing.templateLang === 'en', 'template name saved in WhatsApp settings');

  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: path.join(out, 'cloud-offers-4-mobile.png'), fullPage: true });

  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await b.close();
  console.log('ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
