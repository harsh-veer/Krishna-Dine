/**
 * Sending a customer's bill on WhatsApp.
 *
 * Two modes:
 *  - "link" (default, free, no setup): the API returns a wa.me click-to-chat link with the bill
 *    already typed in. Staff tap it, WhatsApp opens on their phone with the customer's chat, and
 *    they press Send. Nothing is sent without that tap.
 *  - "cloud" (automatic): the bill goes out straight from the server through Meta's WhatsApp
 *    Business Cloud API, using an approved template (customers usually have not messaged the
 *    restaurant in the last 24 hours, so plain text messages would be refused).
 *
 * Cloud settings live in the owner's Settings page (Settings.whatsapp). The secret parts can also
 * come from the server environment, which then wins over what is saved in the app:
 *     WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_WABA_ID, WHATSAPP_MODE=cloud,
 *     WHATSAPP_TEMPLATE, WHATSAPP_TEMPLATE_LANG, WHATSAPP_API_VERSION
 * The token saved in the app is encrypted (AES-256-GCM, key from JWT_SECRET) and never sent back
 * to the browser. If a cloud send fails, the API falls back to the wa.me link.
 */
const crypto = require('crypto');
const { env } = require('../config/env');

const MOBILE = /^[6-9]\d{9}$/;

/** "98765 43210", "+91-98765-43210", "098765..." -> "919876543210". Returns null if not an Indian mobile. */
function normalizeIndianMobile(input) {
  let d = String(input || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return MOBILE.test(d) ? `91${d}` : null;
}

/** 24 URL-safe characters (144 random bits): impossible to guess, so one customer cannot open another's bill. */
function newShareToken() {
  return crypto.randomBytes(18).toString('base64url');
}

const SHARE_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
const isShareToken = (t) => SHARE_TOKEN.test(String(t || ''));

function billUrl(token) {
  return `${env.publicMenuUrl}/bill/${token}`;
}

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function istDateTime(d) {
  return new Date(d || Date.now()).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

const PAY = { cash: 'Cash', upi: 'UPI', card: 'Card' };

/** Plain-text bill for WhatsApp (*bold* is WhatsApp formatting). No GST lines unless an old order had tax. */
function buildBillMessage({ restaurant, order }, link) {
  const lines = [];
  lines.push(`*${restaurant.name}*`);
  if (restaurant.address) lines.push(restaurant.address);
  lines.push('');
  lines.push(`Namaste ${order.customerName || ''}`.trim() + ', here is your bill.');
  lines.push(`Bill: ${order.invoiceNumber || order.orderNumber}  |  Table ${order.tableNumber}`);
  lines.push(istDateTime(order.billGeneratedAt || order.createdAt));
  lines.push('');
  for (const i of order.items) lines.push(`${i.quantity} x ${i.name} = ${money(i.lineTotal)}`);
  lines.push('');
  lines.push(`Subtotal: ${money(order.subtotal)}`);
  if (order.discount > 0) lines.push(`${{ christmas: "Santa's Christmas gift", newyear: 'New Year 2027 gift' }[order.discountSource] || 'Game discount'} (${order.discountRate}%): -${money(order.discount)}`);
  if (order.serviceCharge > 0) lines.push(`Service charge (${order.serviceChargeRate}%): ${money(order.serviceCharge)}`);
  if (order.tax > 0) lines.push(`GST (${order.gstRate}%): ${money(order.tax)}`);
  if (order.roundOff) lines.push(`Round off: ${money(order.roundOff)}`);
  lines.push(`*Total: ${money(order.totalAmount)}*`);
  lines.push(order.paymentStatus === 'paid' ? `Paid by ${PAY[order.paymentMethod] || 'cash'}. Thank you!` : 'Payment: pending');
  if (link) {
    lines.push('');
    lines.push(`View or download your bill: ${link}`);
    lines.push('Please rate our food on the same page. Khana kaisa laga? Star dekar batayein.');
  }
  if (restaurant.invoiceFooter) {
    lines.push('');
    lines.push(restaurant.invoiceFooter);
  }
  return lines.join('\n');
}

function waLink(phone91, text) {
  return `https://wa.me/${phone91}?text=${encodeURIComponent(text)}`;
}

/* ---------------- Cloud API configuration ---------------- */

const DEFAULT_API_VERSION = 'v23.0';
/** The bill template the restaurant uses now (krishnaa_bill: bill no. {{1}}, Rs. {{2}}, link {{3}}). */
const DEFAULT_TEMPLATE = 'krishnaa_bill';
const OLD_TEMPLATES = ['restaurant_bill'];
const DEFAULT_BODY_PARAMS = ['bill', 'amount', 'link'];

/** Values a template variable can be filled with. Keys are stored in settings; labels are shown to the owner. */
const VALUE_LABELS = {
  name: 'Customer name',
  restaurant: 'Restaurant name',
  bill: 'Bill number',
  total: 'Bill total (₹)',
  amount: 'Bill amount, number only (for "Rs. {{2}}")',
  link: 'Bill link',
  table: 'Table number',
  date: 'Bill date and time',
  items: 'Items (short list)',
  payment: 'Payment status',
  phone: 'Restaurant phone',
  rating: 'Customer rating (4/5)',
  comment: 'Customer comment',
  event: 'What was sent (Bill sent...)',
  customerPhone: 'Customer mobile',
  sentAt: 'Time sent',
  menuLink: 'Menu link (view-only menu)',
};
const VALUE_KEYS = Object.keys(VALUE_LABELS);

/** Fills every possible template value from the order. */
function templateValues({ restaurant, order, link, extra = {} }) {
  const items = (order.items || []).map((i) => `${i.quantity} x ${i.name}`).join(', ');
  return {
    name: order.customerName || 'Guest',
    restaurant: restaurant.name || '',
    bill: order.invoiceNumber || order.orderNumber || '',
    total: money(order.totalAmount),
    amount: money(order.totalAmount).replace(/^₹/, ''),
    link: link || '',
    table: order.tableNumber ? `Table ${order.tableNumber}` : '',
    date: istDateTime(order.billGeneratedAt || order.createdAt),
    items: items.length > 300 ? `${items.slice(0, 297)}...` : items,
    payment: order.paymentStatus === 'paid' ? `Paid by ${PAY[order.paymentMethod] || 'cash'}` : 'Payment pending',
    phone: restaurant.phone || '',
    rating: order.feedback && order.feedback.rating ? `${order.feedback.rating}/5` : '',
    comment: (order.feedback && order.feedback.comment) || '',
    event: '',
    customerPhone: order.customerPhone ? `+91 ${String(order.customerPhone).slice(-10)}` : '',
    sentAt: '',
    menuLink: env.publicMenuUrl ? `${env.publicMenuUrl}/view-menu` : '',
    ...extra,
  };
}

/** Meta refuses template variables with new lines, tabs, more than 4 spaces in a row, or nothing at all. */
function cleanParam(v, max = 1000) {
  const t = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, max);
  return t || '-';
}

// --- token encryption at rest ---
function key() {
  return crypto.createHash('sha256').update(`whatsapp-token:${env.jwtSecret}`).digest();
}
function encryptSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${enc.toString('base64url')}`;
}
function decryptSecret(stored) {
  if (!stored) return '';
  const [v, iv, tag, enc] = String(stored).split(':');
  if (v !== 'v1' || !enc) return '';
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return ''; // JWT_SECRET changed: the owner must paste the token again
  }
}

/**
 * Works out the cloud settings from what the owner saved (db, with whatsapp.accessToken selected)
 * and the server environment. Secrets in the environment win; template details come from the app
 * once the owner has saved them.
 */
function buildConfig(db = {}, e = process.env) {
  const w = db || {};
  const envToken = String(e.WHATSAPP_TOKEN || '').trim();
  const dbToken = decryptSecret(w.accessToken);
  const saved = !!w.updatedAt;
  // The old restaurant_bill template was replaced by krishnaa_bill: ignore it if still in the environment.
  const envTemplate = OLD_TEMPLATES.includes(String(e.WHATSAPP_TEMPLATE || '').trim()) ? '' : String(e.WHATSAPP_TEMPLATE || '').trim();
  const c = {
    mode: String(e.WHATSAPP_MODE || '').toLowerCase() === 'cloud' || w.mode === 'cloud' ? 'cloud' : 'link',
    token: envToken || dbToken,
    tokenSource: envToken ? 'env' : dbToken ? 'settings' : w.accessToken ? 'unreadable' : '',
    phoneNumberId: String(e.WHATSAPP_PHONE_NUMBER_ID || w.phoneNumberId || '').trim(),
    wabaId: String(e.WHATSAPP_WABA_ID || w.wabaId || '').trim(),
    template: (saved && w.templateName) || envTemplate || w.templateName || DEFAULT_TEMPLATE,
    lang: (saved && w.templateLang) || e.WHATSAPP_TEMPLATE_LANG || w.templateLang || 'en',
    apiVersion: e.WHATSAPP_API_VERSION || DEFAULT_API_VERSION,
    bodyParams: Array.isArray(w.bodyParams) && w.bodyParams.length ? [...w.bodyParams] : [...DEFAULT_BODY_PARAMS],
    paramNames: Array.isArray(w.paramNames) ? w.paramNames.filter(Boolean) : [],
    headerParam: w.headerParam || 'none',
    urlButtons: normalizeUrlButtons(w),
    thanks: replyTemplate(w.thanks),
    apology: replyTemplate(w.apology),
    ratingAuto: !!w.ratingAuto,
    apologyMax: Math.max(1, Math.min(4, Number(w.apologyMax) || 3)),
    autoSend: !!w.autoSend,
    ownerAlert: ownerAlertConfig(w.ownerAlert),
    marketing: marketingConfig(w.marketing),
    envLocked: ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_WABA_ID', 'WHATSAPP_MODE'].filter((k) => String(e[k] || '').trim() && (k !== 'WHATSAPP_MODE' || String(e[k]).toLowerCase() === 'cloud')),
  };
  c.enabled = c.mode === 'cloud' && !!c.token && !!c.phoneNumberId;
  return c;
}

/**
 * Dynamic URL buttons ("Visit website" with {{1}} at the end of the URL) and what fills {{1}}:
 * the private bill code, or a fixed text the owner types. Static buttons (Call, plain URL, quick
 * reply) need nothing sent, so they are not listed. Old single-button settings are carried over.
 */
function normalizeUrlButtons(w = {}) {
  let list = Array.isArray(w.urlButtons) ? w.urlButtons : [];
  if (!list.length && w.buttonParam === 'billToken') list = [{ index: Number(w.buttonIndex) || 0, source: 'billToken' }];
  const seen = new Set();
  return list
    .map((b) => ({ index: Math.max(0, Math.min(9, Number(b.index) || 0)), source: b.source === 'fixed' ? 'fixed' : 'billToken', fixed: String(b.fixed || '').trim() }))
    .filter((b) => !seen.has(b.index) && seen.add(b.index))
    .sort((a, b) => a.index - b.index);
}

/**
 * Marketing (offer) template sent from the Offers page, for example krishna_merry.
 * buttonValue fills {{1}} of a dynamic website button; empty = worked out from the button URL.
 */
const DEFAULT_MARKETING_TEMPLATE = 'krishna_merry';
function marketingConfig(m = {}) {
  const x = m || {};
  return {
    templateName: String(x.templateName || DEFAULT_MARKETING_TEMPLATE).trim(),
    templateLang: String(x.templateLang || 'en').trim() || 'en',
    bodyParams: Array.isArray(x.bodyParams) ? [...x.bodyParams] : [],
    paramNames: Array.isArray(x.paramNames) ? x.paramNames.filter(Boolean) : [],
    headerParam: x.headerParam || 'none',
    buttonValue: String(x.buttonValue || '').replace(/\s+/g, ''),
  };
}

/**
 * What goes in {{1}} of a dynamic website button of an offer template.
 *   https://site/view-menu{{1}}  -> "?from=whatsapp"            (opens https://site/view-menu?from=whatsapp)
 *   https://site/{{1}}           -> "view-menu?from=whatsapp"   (opens the menu too)
 *   https://site/page?x=1{{1}}   -> "&from=whatsapp"
 */
function marketingButtonValue(url = '', own = '') {
  const mine = cleanButtonValue(own, url);
  if (mine) return mine;
  const base = String(url).replace(/\{\{\s*1\s*\}\}.*$/, '');
  if (/\/$/.test(base)) return /\/view-menu\/?$/.test(base) ? '?from=whatsapp' : 'view-menu?from=whatsapp';
  if (base.includes('?')) return /[?&]$/.test(base) ? 'from=whatsapp' : '&from=whatsapp';
  return '?from=whatsapp';
}

/** Thank-you / apology template settings (sent after a customer rates the food). */
const DEFAULT_REPLY_PARAMS = ['name', 'restaurant'];
function replyTemplate(t = {}) {
  const x = t || {};
  return {
    templateName: String(x.templateName || '').trim(),
    templateLang: String(x.templateLang || 'en').trim(),
    bodyParams: Array.isArray(x.bodyParams) ? [...x.bodyParams] : [...DEFAULT_REPLY_PARAMS],
    paramNames: Array.isArray(x.paramNames) ? x.paramNames.filter(Boolean) : [],
  };
}

/**
 * Alert to the owner's own WhatsApp each time a bill / thank-you / sorry reaches a customer.
 * With a template name it sends that approved template (works any time). Without one it sends
 * plain text, which Meta only delivers if the owner messaged the business number in the last 24 h.
 */
const DEFAULT_OWNER_ALERT_PARAMS = ['event', 'customerPhone', 'bill', 'total', 'sentAt'];
function ownerAlertConfig(a = {}) {
  const x = a || {};
  return {
    enabled: !!x.enabled,
    phone: String(x.phone || ''),
    phone91: normalizeIndianMobile(x.phone || ''),
    templateName: String(x.templateName || '').trim(),
    templateLang: String(x.templateLang || 'en').trim() || 'en',
    bodyParams: Array.isArray(x.bodyParams) && x.bodyParams.length ? [...x.bodyParams] : [...DEFAULT_OWNER_ALERT_PARAMS],
    paramNames: Array.isArray(x.paramNames) ? x.paramNames.filter(Boolean) : [],
    failures: x.failures !== false,
    push: x.push !== false,
  };
}

/** The plain-text owner alert (used when no template is set). */
function ownerAlertText(v) {
  const lines = [`*${v.event}*`];
  if (v.customerPhone) lines.push(`Customer: ${v.customerPhone}${v.name && v.name !== 'Guest' ? ` (${v.name})` : ''}`);
  if (v.bill) lines.push(`Bill: ${v.bill}${v.table ? `  |  ${v.table}` : ''}`);
  if (v.total && v.total !== money(0)) lines.push(`Amount: ${v.total}`);
  if (v.rating) lines.push(`Rating: ${v.rating}`);
  if (v.error) lines.push(`Reason: ${v.error}`);
  lines.push(v.sentAt);
  return lines.join('\n');
}

/** Sends the owner alert (template if set, else plain text). Throws on a Meta error. */
async function sendOwnerAlert({ values }, fetchImpl = globalThis.fetch, config) {
  const c = config || cloudConfig();
  const a = c.ownerAlert || ownerAlertConfig();
  if (!a.phone91) throw new Error('WhatsApp API: No owner alert number set in Settings.');
  let body;
  if (a.templateName) {
    const tc = { ...c, template: a.templateName, lang: a.templateLang, bodyParams: a.bodyParams, paramNames: a.paramNames, headerParam: 'none', urlButtons: [] };
    body = buildTemplatePayload(tc, { phone91: a.phone91, values });
  } else {
    body = { messaging_product: 'whatsapp', recipient_type: 'individual', to: a.phone91, type: 'text', text: { preview_url: false, body: ownerAlertText(values).slice(0, 4000) } };
  }
  const data = await graph(c, `${encodeURIComponent(c.phoneNumberId)}/messages`, { method: 'POST', body, fetchImpl });
  return { messageId: data.messages && data.messages[0] && data.messages[0].id, via: a.templateName ? 'template' : 'text' };
}

/** Which reply a rating gets: apology for 1..apologyMax stars, thanks above. */
function replyKindFor(rating, c) {
  return Number(rating) <= c.apologyMax ? 'apology' : 'thanks';
}

/** Sends the thanks or apology template. Same Graph call as the bill, no header or buttons. */
async function sendRatingReply({ phone91, restaurant, order, kind }, fetchImpl = globalThis.fetch, config) {
  const c = config || cloudConfig();
  const t = c[kind];
  if (!t || !t.templateName) throw new Error(`WhatsApp API: No ${kind === 'thanks' ? 'thank-you' : 'apology'} template set in Settings.`);
  const tc = { ...c, template: t.templateName, lang: t.templateLang, bodyParams: t.bodyParams, paramNames: t.paramNames, headerParam: 'none', urlButtons: [] };
  const values = templateValues({ restaurant, order, link: '' });
  const body = buildTemplatePayload(tc, { phone91, values });
  const data = await graph(c, `${encodeURIComponent(c.phoneNumberId)}/messages`, { method: 'POST', body, fetchImpl });
  return { messageId: data.messages && data.messages[0] && data.messages[0].id };
}

/** Sync, environment-only view (kept for old callers and tests). */
function cloudConfig() {
  return buildConfig({}, process.env);
}

/** Reads the saved settings (with the token) and returns the effective config. */
async function loadConfig() {
  const { Settings } = require('../models');
  await Settings.get();
  const s = await Settings.findOne({ key: 'restaurant' }).select('+whatsapp.accessToken').lean();
  return buildConfig((s && s.whatsapp) || {}, process.env);
}

/** The template message body for the Graph API. */
function buildTemplatePayload(c, { phone91, values, buttonText }) {
  const param = (k, i) => {
    const p = { type: 'text', text: cleanParam(values[k]) };
    if (c.paramNames.length) p.parameter_name = c.paramNames[i];
    return p;
  };
  const components = [];
  if (c.headerParam && c.headerParam !== 'none') {
    components.push({ type: 'header', parameters: [{ type: 'text', text: cleanParam(values[c.headerParam], 60) }] });
  }
  if (c.bodyParams.length) components.push({ type: 'body', parameters: c.bodyParams.map(param) });
  for (const btn of c.urlButtons || []) {
    // The value is added to the end of the button's URL, so no spaces.
    const v = (btn.source === 'fixed' ? btn.fixed || '?from=whatsapp' : buttonText || '').replace(/\s+/g, '');
    if (!v) continue;
    components.push({ type: 'button', sub_type: 'url', index: String(btn.index), parameters: [{ type: 'text', text: v.slice(0, 2000) }] });
  }
  const template = { name: c.template, language: { code: c.lang } };
  if (components.length) template.components = components;
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone91, type: 'template', template };
}

/** Plain-language hints for the Graph API errors a restaurant is likely to hit. */
const ERROR_HINTS = {
  190: 'The access token is wrong or has expired. Create a permanent System User token in Meta Business Settings and paste it again.',
  10: 'The token does not have WhatsApp permission. Give the System User whatsapp_business_messaging and whatsapp_business_management.',
  200: 'The token does not have WhatsApp permission. Give the System User whatsapp_business_messaging and whatsapp_business_management.',
  100: 'Meta did not accept a value. Check the Phone number ID and the template settings.',
  131030: 'This number is not in the test recipient list. Add it in Meta, or use your live business number.',
  131026: 'The customer could not be reached. The number may not be on WhatsApp.',
  131047: 'More than 24 hours since the customer last messaged you. Only an approved template can be sent.',
  131042: 'There is a payment problem on the WhatsApp Business account. Add a payment method in Meta Business Settings.',
  131031: 'The WhatsApp Business account is locked by Meta.',
  131049: 'Meta held this marketing message back to protect the customer from too many business messages. Try this customer another day.',
  131050: 'This customer has stopped marketing messages from your business.',
  131056: 'Too many messages to this customer in a short time. Try again in a minute.',
  130429: 'Sending too fast. Try again in a minute.',
  132000: 'The number of template variables does not match the approved template. Use "Check setup" to see what it expects.',
  132001: 'Meta has no approved template with this name and language. Check the spelling and language code (for example en or en_US).',
  132005: 'A filled-in variable is too long for the template.',
  132007: 'A filled-in variable breaks the template\'s rules.',
  132012: 'The variable format does not match the template. Use "Check setup" to fill in the right slots.',
  132015: 'This template is paused by Meta because of low quality.',
  132016: 'This template is disabled by Meta.',
  133010: 'The business phone number is not registered on the Cloud API yet.',
};

function graphError(res, data) {
  const err = (data && data.error) || {};
  const code = err.code;
  const sub = err.error_subcode;
  const details = err.error_data && err.error_data.details;
  const hint = ERROR_HINTS[code] || ERROR_HINTS[sub] || '';
  const raw = [err.message || `HTTP ${res.status}`, details].filter(Boolean).join(' - ');
  const e = new Error(`WhatsApp API: ${hint || raw}`);
  e.metaCode = code;
  e.metaSubcode = sub;
  e.metaMessage = raw;
  return e;
}

async function graph(c, path, { method = 'GET', body, fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(`https://graph.facebook.com/${c.apiVersion}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data && data.error)) throw graphError(res, data);
  return data;
}

/**
 * Sends the bill through the WhatsApp Business Cloud API using the approved template.
 * `config` defaults to the environment-only config (old behaviour).
 */
async function sendViaCloud({ phone91, restaurant, order, link, buttonText }, fetchImpl = globalThis.fetch, config) {
  const c = config || cloudConfig();
  const values = templateValues({ restaurant, order, link });
  // Build the buttons from the approved template itself (when the WABA ID is set), so only
  // website buttons whose URL ends in {{1}} get a value, at their real position. Call and
  // static buttons never get parameters.
  const tpl = await fetchTemplate(c, c.template, c.lang, fetchImpl).catch(() => null);
  const tc = { ...c, bodyParams: currencySafeParams(c.bodyParams, tpl), urlButtons: resolveUrlButtons(c.urlButtons, tpl) };
  const data = await postTemplate(c, tc, { phone91, values, buttonText }, fetchImpl);
  return { messageId: data.messages && data.messages[0] && data.messages[0].id };
}

/**
 * Posts a template message. If the template could not be read, Meta's answer tells us the real
 * button layout, so fix and retry (max 3 tries):
 *  #132018 "Button at index 1 is of type Call and does not support parameters" -> drop that button's value
 *  #131008 "Button at index 0 of type Url requires a parameter"                -> add a value for that button
 */
async function postTemplate(c, tc, { phone91, values, buttonText }, fetchImpl = globalThis.fetch) {
  const post = (cfg) => graph(c, `${encodeURIComponent(c.phoneNumberId)}/messages`, { method: 'POST', body: buildTemplatePayload(cfg, { phone91, values, buttonText }), fetchImpl });
  let spare = null; // a value taken off a wrong button, moved to the button that needs it
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await post(tc);
    } catch (e) {
      const fixed = attempt < 3 ? fixButtonsFromError(tc.urlButtons, e, spare) : null;
      if (!fixed) throw e;
      tc = { ...tc, urlButtons: fixed.buttons };
      spare = fixed.spare || spare;
    }
  }
}

/**
 * Sends the owner's marketing template (Offers page) to one customer. No variables are needed
 * for a template like krishna_merry; if the template has some, the saved slots fill them
 * (customer name, restaurant, phone, menu link). A dynamic website button gets its {{1}}.
 */
async function sendMarketing({ phone91, name, restaurant }, fetchImpl = globalThis.fetch, config) {
  const c = config || cloudConfig();
  const m = c.marketing || marketingConfig();
  if (!m.templateName) throw new Error('WhatsApp API: No offer template name set.');
  const tpl = await fetchTemplate(c, m.templateName, m.templateLang, fetchImpl).catch(() => null);
  const urlButtons = tpl && Array.isArray(tpl.buttons)
    ? tpl.buttons.filter((b) => b.dynamic).map((b) => ({ index: b.index, source: 'fixed', fixed: marketingButtonValue(b.url, m.buttonValue) }))
    : [{ index: 0, source: 'fixed', fixed: cleanButtonValue(m.buttonValue, '') || '?from=whatsapp' }]; // unknown layout: Meta's answer corrects it
  const tc = { ...c, template: m.templateName, lang: m.templateLang, bodyParams: m.bodyParams, paramNames: m.paramNames, headerParam: m.headerParam, urlButtons };
  const values = templateValues({ restaurant, order: { customerName: name || 'Sir' }, link: '' });
  // Without the template (no WABA ID) a button that does not exist would be refused: retry once with none.
  try {
    const data = await postTemplate(c, tc, { phone91, values }, fetchImpl);
    return { messageId: data.messages && data.messages[0] && data.messages[0].id };
  } catch (e) {
    if (!tpl && e.metaCode === 132000 && tc.urlButtons.length) {
      const data = await postTemplate(c, { ...tc, urlButtons: [] }, { phone91, values }, fetchImpl);
      return { messageId: data.messages && data.messages[0] && data.messages[0].id };
    }
    throw e;
  }
}

const TPL_FIELDS = ['name,status,language,category,components,parameter_format', 'name,status,language,category,components'];
const isMissingObject = (e) => e && (e.metaSubcode === 33 || /does not exist|Unsupported get request|cannot be loaded|nonexisting field/i.test(e.metaMessage || ''));

/** WhatsApp Business Account IDs this token can manage (from Meta's token info). */
async function wabaIdsFromToken(c, fetchImpl = globalThis.fetch) {
  try {
    const r = await graph(c, `debug_token?input_token=${encodeURIComponent(c.token)}`, { fetchImpl });
    const scopes = (r.data && r.data.granular_scopes) || [];
    const ids = scopes.filter((x) => /whatsapp_business_(management|messaging)/.test(x.scope)).flatMap((x) => x.target_ids || []);
    return [...new Set(ids.map(String))];
  } catch {
    return [];
  }
}

/**
 * Reads templates by name. Tries without the newer parameter_format field if Meta refuses it,
 * and if the saved Business Account ID is wrong (for example the Phone number ID or App ID was
 * pasted), finds the right one from the token. Returns { list, wabaId, wabaFixed }.
 */
async function readTemplates(c, name, fetchImpl = globalThis.fetch) {
  const tryId = async (id) => {
    let last;
    // Narrowest first; the last try sends no filters at all (Meta's default fields) and picks the name here.
    const queries = [...TPL_FIELDS.map((f) => `name=${encodeURIComponent(name)}&fields=${f}&limit=50`), 'limit=100', ''];
    for (const q of queries) {
      try {
        const r = await graph(c, `${encodeURIComponent(id)}/message_templates${q ? `?${q}` : ''}`, { fetchImpl });
        return (r.data || []).map(analyseTemplate).filter((t) => t.name === name);
      } catch (e) {
        last = e;
        if (e.metaCode !== 100) break; // only a refused value/field is worth another try
      }
    }
    throw last;
  };
  let firstErr = null;
  if (c.wabaId) {
    try {
      return { list: await tryId(c.wabaId), wabaId: c.wabaId, wabaFixed: false };
    } catch (e) {
      firstErr = e;
      if (e.metaCode !== 100 && !isMissingObject(e)) throw e;
    }
  }
  for (const id of await wabaIdsFromToken(c, fetchImpl)) {
    if (id === c.wabaId) continue;
    try {
      return { list: await tryId(id), wabaId: id, wabaFixed: true };
    } catch {
      /* try the next one */
    }
  }
  const e = firstErr || new Error('WhatsApp API: No WhatsApp Business Account ID set.');
  if (firstErr) {
    const idIsPhone = c.wabaId && c.wabaId === c.phoneNumberId;
    e.message = `WhatsApp API: ${idIsPhone ? 'The WhatsApp Business Account ID is the same as the Phone number ID. They are two different numbers.' : `Meta would not list templates for WhatsApp Business Account ID ${c.wabaId}.`} Meta said: ${firstErr.metaMessage || firstErr.message}`;
    e.readOnly = true;
  }
  throw e;
}

/** A pasted full link in the button box: keep only what comes after the button's own URL. */
function cleanButtonValue(own, url) {
  const v = String(own || '').replace(/\s+/g, '');
  if (!/^https?:\/\//i.test(v)) return v;
  const base = String(url || '').replace(/\{\{\s*1\s*\}\}.*$/, '');
  return base && v.toLowerCase().startsWith(base.toLowerCase()) ? v.slice(base.length) : '';
}

/** Checks the offer template against Meta and says what it looks like. */
async function checkMarketing(c, fetchImpl = globalThis.fetch) {
  const m = c.marketing || marketingConfig();
  const problems = [];
  const out = { ok: false, template: null, problems, buttonUrls: [] };
  if (!c.token || !c.phoneNumberId) problems.push('The WhatsApp Business API is not set up yet (Settings > WhatsApp bill: token and Phone number ID).');
  if (problems.length) return out;
  TEMPLATE_CACHE.clear();
  let list;
  try {
    const r = await readTemplates(c, m.templateName, fetchImpl);
    list = r.list;
    if (r.wabaFixed) {
      out.wabaId = r.wabaId;
      out.note = c.wabaId
        ? `The saved WhatsApp Business Account ID (${c.wabaId}) is wrong. Your token's account is ${r.wabaId}: put that in Settings > WhatsApp bill and save.`
        : `Your WhatsApp Business Account ID is ${r.wabaId}. Put it in Settings > WhatsApp bill and save.`;
    }
  } catch (e) {
    // Reading templates needs extra rights (and the right account ID); sending does not. Bills
    // already go out without it, so this is only a warning.
    out.unchecked = true;
    out.warning = `Could not read the template from Meta, so it was not checked: ${e.message.replace(/^WhatsApp API: /, '')}`;
    out.hint = 'You can still send. Send a test to yourself first: if it arrives with the View Menu and Call Now buttons, everything is fine. To make this check work, the Settings token needs the whatsapp_business_management permission and the WhatsApp Business Account ID must be the one shown in WhatsApp Manager.';
    return out;
  }
  if (/^https?:\/\//i.test(m.buttonValue)) out.buttonNote = 'You typed a full link in the View Menu button box. Only the part after the button\'s own link goes there, so it is ignored. Leave the box empty.';
  const t = list.find((x) => x.language === m.templateLang) || null;
  out.template = t;
  if (!t) {
    problems.push(list.length ? `Template "${m.templateName}" exists in ${list.map((x) => x.language).join(', ')}, not "${m.templateLang}". Change the language code.` : `No template named "${m.templateName}" in this account.`);
  } else {
    if (t.status !== 'APPROVED') problems.push(`Template "${t.name}" is ${t.status}, not APPROVED yet. Meta must approve it before it can be sent.`);
    if (t.category && t.category !== 'MARKETING') out.note = `This template's category is ${t.category}.`;
    if (t.bodyVars.length !== m.bodyParams.length) problems.push(`The template has ${t.bodyVars.length} variable(s) in its text but ${m.bodyParams.length} are filled in.`);
    if (['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'].includes(t.headerFormat)) problems.push(`The template header is a ${t.headerFormat.toLowerCase()}, which this app cannot send yet.`);
    if (t.headerHasVar && m.headerParam === 'none') problems.push('The template header has a variable. Choose what goes in it.');
    for (const b of t.buttons) {
      if (b.type === 'PHONE_NUMBER' && !b.phone) problems.push(`Button "${b.text}" has no phone number.`);
      if (b.dynamic) {
        const v = marketingButtonValue(b.url, m.buttonValue);
        out.buttonUrls.push({ text: b.text, url: b.url.replace(/\{\{\s*1\s*\}\}/, v), value: v });
      }
    }
  }
  out.ok = problems.length === 0;
  return out;
}

/**
 * A template that already writes "Rs. {{2}}" or "₹{{2}}" must get the number only, otherwise the
 * customer sees "Rs. ₹540.00". Swaps "total" for "amount" in such slots.
 */
function currencySafeParams(params = [], tpl) {
  if (!tpl || !tpl.bodyText || tpl.named) return params;
  return params.map((k, i) => {
    if (k !== 'total') return k;
    const v = tpl.bodyVars[i];
    return new RegExp(`(rs\\.?|inr|₹)\\s*\\{\\{\\s*${v}\\s*\\}\\}`, 'i').test(tpl.bodyText) ? 'amount' : k;
  });
}

/** Works out new button settings from Meta's refusal, or null if the error is not about buttons. */
function fixButtonsFromError(buttons, e, spare) {
  const msg = e.metaMessage || '';
  const noParams = /index (\d+)[^.]*does not support parameters/i.exec(msg);
  if (e.metaCode === 132018 && noParams) {
    const i = Number(noParams[1]);
    const taken = buttons.find((b) => b.index === i);
    if (!taken) return null;
    return { buttons: buttons.filter((b) => b.index !== i), spare: taken };
  }
  const needs = /index (\d+) of type Url requires a parameter/i.exec(msg);
  if ((e.metaCode === 131008 || e.metaCode === 132000 || needs) && needs) {
    const i = Number(needs[1]);
    if (buttons.some((b) => b.index === i && (b.source === 'billToken' || b.fixed))) return null; // already had one: something else is wrong
    const from = spare || buttons.find((b) => b.source === 'billToken' || b.fixed) || { source: 'fixed', fixed: '?from=whatsapp' };
    return { buttons: [...buttons.filter((b) => b.index !== i), { index: i, source: from.source, fixed: from.fixed || '' }].sort((a, b) => a.index - b.index) };
  }
  return null;
}

/** Approved templates read from Meta, kept for 10 minutes (keyed by account, name and language). */
const TEMPLATE_CACHE = new Map();
const TEMPLATE_TTL = 10 * 60 * 1000;
async function fetchTemplate(c, name, lang, fetchImpl = globalThis.fetch) {
  if (!c.token || !name) return null;
  const key = `${c.wabaId || 'auto'}|${name}|${lang}`;
  const hit = TEMPLATE_CACHE.get(key);
  if (hit && Date.now() - hit.at < TEMPLATE_TTL) return hit.tpl;
  let found = null;
  try {
    const { list } = await readTemplates(c, name, fetchImpl);
    found = list.find((t) => t.language === lang) || null;
  } catch {
    found = null; // cannot read templates with this token: send without, and do not ask again for 10 minutes
  }
  TEMPLATE_CACHE.set(key, { at: Date.now(), tpl: found });
  return found;
}

/**
 * Which buttons get a {{1}} value. With the template known: exactly its dynamic website buttons,
 * using the owner's setting for that button or a safe default (bill code for a /bill/{{1}} URL,
 * otherwise "?from=whatsapp"). Without it: the owner's settings as saved.
 */
function resolveUrlButtons(saved = [], tpl) {
  if (!tpl || !Array.isArray(tpl.buttons)) return saved;
  return tpl.buttons
    .filter((b) => b.dynamic)
    .map((b) => {
      const own = saved.find((x) => x.index === b.index);
      if (own && (own.source === 'billToken' || own.fixed)) return own;
      return /\/bill\/\{\{\s*1\s*\}\}/.test(b.url) ? { index: b.index, source: 'billToken', fixed: '' } : { index: b.index, source: 'fixed', fixed: b.url.includes('?') ? 'whatsapp' : '?from=whatsapp' };
    });
}

/** Reads a template's text and lists the variables it needs. */
function analyseTemplate(t) {
  const comps = t.components || [];
  const find = (type) => comps.find((x) => String(x.type).toUpperCase() === type);
  const vars = (text) => [...String(text || '').matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((m) => m[1]);
  const body = find('BODY');
  const header = find('HEADER');
  const buttons = (find('BUTTONS') || {}).buttons || [];
  const bodyVars = [...new Set(vars(body && body.text))];
  const named = String(t.parameter_format || '').toUpperCase() === 'NAMED' || bodyVars.some((v) => !/^\d+$/.test(v));
  const btns = buttons.map((b, index) => {
    const type = String(b.type || '').toUpperCase();
    return { index, type, text: b.text || '', url: b.url || '', phone: b.phone_number || '', dynamic: type === 'URL' && /\{\{\s*1\s*\}\}/.test(b.url || ''), example: (b.example && b.example[0]) || '' };
  });
  const urlButton = btns.findIndex((b) => b.dynamic);
  return {
    name: t.name,
    language: t.language,
    status: t.status,
    category: t.category,
    bodyText: (body && body.text) || '',
    bodyVars: named ? bodyVars : bodyVars.sort((a, b) => a - b),
    // Sample values given to Meta, in variable order (used to guess what goes in each slot).
    bodyExamples: (() => {
      const ex = (body && body.example) || {};
      if (Array.isArray(ex.body_text_named_params)) return bodyVars.map((v) => (ex.body_text_named_params.find((x) => x.param_name === v) || {}).example || '');
      return (Array.isArray(ex.body_text) && Array.isArray(ex.body_text[0]) ? ex.body_text[0] : []).map(String);
    })(),
    named,
    headerFormat: header ? String(header.format || '').toUpperCase() : '',
    headerText: (header && header.text) || '',
    headerHasVar: !!(header && vars(header.text).length),
    footerText: (find('FOOTER') || {}).text || '',
    urlButtonIndex: urlButton,
    urlButton: urlButton >= 0 ? btns[urlButton].url : '',
    buttons: btns,
  };
}

/**
 * Checks the setup against Meta: the business number, and (if the WABA ID is set) the template.
 * Returns a list of problems in plain words plus what was found.
 */
async function checkSetup(c, fetchImpl = globalThis.fetch) {
  TEMPLATE_CACHE.clear();
  const problems = [];
  const out = { ok: false, number: null, template: null, templates: [], problems };
  if (!c.token) problems.push('No access token yet.');
  if (!c.phoneNumberId) problems.push('No Phone number ID yet.');
  if (problems.length) return out;

  try {
    const n = await graph(c, `${encodeURIComponent(c.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,name_status,code_verification_status,platform_type`, { fetchImpl });
    out.number = { display: n.display_phone_number, name: n.verified_name, quality: n.quality_rating, nameStatus: n.name_status, platform: n.platform_type };
    if (n.platform_type && n.platform_type !== 'CLOUD_API') problems.push(`This number is set up on ${n.platform_type}, not the Cloud API.`);
    const a = c.ownerAlert;
    if (a && a.enabled) {
      if (!a.phone91) problems.push('Owner alerts are on but the alert number is missing.');
      else if (String(n.display_phone_number || '').replace(/\D/g, '').endsWith(a.phone91.slice(2))) problems.push('The owner alert number is the business number itself. WhatsApp cannot send a message to its own number: use your personal mobile.');
      if (!a.templateName) out.ownerAlertNote = 'Owner alerts have no template, so they go as plain text and only reach you within 24 hours of you sending any message to the business number.';
    }
  } catch (e) {
    problems.push(e.message.replace(/^WhatsApp API: /, ''));
    return out;
  }

  if (!c.wabaId) {
    out.note = 'Add the WhatsApp Business Account ID to also check the template.';
  } else {
    try {
      const r = await graph(c, `${encodeURIComponent(c.wabaId)}/message_templates?fields=name,status,language,category,components,parameter_format&limit=100`, { fetchImpl });
      const list = (r.data || []).map(analyseTemplate);
      out.templates = list.filter((t) => t.status === 'APPROVED').map((t) => ({ name: t.name, language: t.language, category: t.category }));
      for (const [kind, label] of [['thanks', 'Thank-you'], ['apology', 'Apology']]) {
        const r = checkReplyTemplate(list, c[kind], label);
        out[`${kind}Template`] = r.template;
        problems.push(...r.problems);
      }
      if (c.ownerAlert && c.ownerAlert.enabled && c.ownerAlert.templateName) {
        const r = checkReplyTemplate(list, c.ownerAlert, 'Owner alert');
        out.ownerAlertTemplate = r.template;
        problems.push(...r.problems);
      }
      const t = list.find((x) => x.name === c.template && x.language === c.lang) || null;
      out.template = t;
      if (!t) {
        const other = list.filter((x) => x.name === c.template);
        problems.push(other.length
          ? `Template "${c.template}" exists in ${other.map((x) => x.language).join(', ')}, not "${c.lang}". Change the language code.`
          : `No template named "${c.template}" in this account.`);
      } else {
        if (t.status !== 'APPROVED') problems.push(`Template "${t.name}" is ${t.status}, not APPROVED yet.`);
        if (t.bodyVars.length !== c.bodyParams.length) problems.push(`The template has ${t.bodyVars.length} variable(s) in its text but ${c.bodyParams.length} are filled in. Fix the slots below.`);
        if (t.named && c.paramNames.join(',') !== t.bodyVars.join(',')) problems.push('This template uses named variables. Use "Fill slots from template".');
        if (!t.named && c.paramNames.length) problems.push('This template uses numbered variables, but names are saved. Use "Fill slots from template".');
        if (['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'].includes(t.headerFormat)) problems.push(`The template header is a ${t.headerFormat.toLowerCase()}, which this app cannot send yet. Use a template with a text header or none.`);
        if (t.headerHasVar && (!c.headerParam || c.headerParam === 'none')) problems.push('The template header has a variable. Choose what goes in it.');
        if (!t.headerHasVar && c.headerParam && c.headerParam !== 'none') problems.push('The template header has no variable. Set header to "None".');
        for (const b of t.buttons.filter((x) => x.dynamic)) {
          const set = c.urlButtons.find((x) => x.index === b.index);
          if (!set) problems.push(`Button "${b.text}" (${b.url}) needs a value for {{1}}. Choose one under Buttons.`);
          else if (set.source === 'fixed' && !set.fixed) problems.push(`Button "${b.text}" needs the fixed text for {{1}}.`);
        }
        for (const set of c.urlButtons) {
          const b = t.buttons[set.index];
          if (!b || !b.dynamic) problems.push(`Button ${set.index + 1} in the template has no {{1}} to fill. Remove that button setting.`);
        }
      }
    } catch (e) {
      problems.push(`Could not read templates: ${e.message.replace(/^WhatsApp API: /, '')}`);
    }
  }
  out.ok = problems.length === 0;
  return out;
}

/** Problems with a thanks/apology template, given the account's template list. */
function checkReplyTemplate(list, t, label) {
  const problems = [];
  if (!t.templateName) return { template: null, problems };
  const found = list.find((x) => x.name === t.templateName && x.language === t.templateLang) || null;
  if (!found) {
    const other = list.filter((x) => x.name === t.templateName);
    problems.push(other.length ? `${label} template "${t.templateName}" exists in ${other.map((x) => x.language).join(', ')}, not "${t.templateLang}".` : `No ${label.toLowerCase()} template named "${t.templateName}" in this account.`);
    return { template: null, problems };
  }
  if (found.status !== 'APPROVED') problems.push(`${label} template "${found.name}" is ${found.status}, not APPROVED yet.`);
  if (found.bodyVars.length !== t.bodyParams.length) problems.push(`${label} template has ${found.bodyVars.length} variable(s) but ${t.bodyParams.length} are filled in.`);
  if (found.named && t.paramNames.join(',') !== found.bodyVars.join(',')) problems.push(`${label} template uses named variables. Use "Fill slots" for it.`);
  if (['IMAGE', 'VIDEO', 'DOCUMENT', 'LOCATION'].includes(found.headerFormat) || found.headerHasVar || found.buttons.some((b) => b.dynamic)) problems.push(`${label} template must have no header variable, media header or {{1}} button.`);
  return { template: found, problems };
}

module.exports = {
  normalizeIndianMobile, newShareToken, isShareToken, billUrl, buildBillMessage, waLink,
  VALUE_KEYS, VALUE_LABELS, DEFAULT_BODY_PARAMS, DEFAULT_TEMPLATE, OLD_TEMPLATES, currencySafeParams, templateValues, cleanParam, encryptSecret, decryptSecret,
  buildConfig, normalizeUrlButtons, marketingConfig, marketingButtonValue, sendMarketing, checkMarketing, DEFAULT_MARKETING_TEMPLATE, replyTemplate, ownerAlertConfig, ownerAlertText, sendOwnerAlert, istDateTime, DEFAULT_OWNER_ALERT_PARAMS, replyKindFor, sendRatingReply, cloudConfig, loadConfig, buildTemplatePayload, sendViaCloud, fetchTemplate, clearTemplateCache: () => TEMPLATE_CACHE.clear(), resolveUrlButtons, analyseTemplate, checkSetup,
};
