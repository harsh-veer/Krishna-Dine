'use strict';
/**
 * Sending a customer's bill on WhatsApp.
 *
 * Two modes:
 *  - "link" (default, free, no setup): the API returns a wa.me click-to-chat link with the bill
 *    already typed in. Staff tap it, WhatsApp opens on their phone with the customer's chat, and
 *    they press Send. Nothing is sent without that tap.
 *  - "cloud" (optional, automatic): the bill goes out straight from the server through Meta's
 *    WhatsApp Business Cloud API. Needs a WhatsApp Business account, a verified business number
 *    and an approved message template. Turn it on with these env vars (see .env.example):
 *        WHATSAPP_MODE=cloud
 *        WHATSAPP_TOKEN=...               permanent access token
 *        WHATSAPP_PHONE_NUMBER_ID=...     the sending number's ID from Meta
 *        WHATSAPP_TEMPLATE=restaurant_bill
 *        WHATSAPP_TEMPLATE_LANG=en
 *    The template body must have 5 variables, in this order:
 *        {{1}} customer name, {{2}} restaurant name, {{3}} invoice number, {{4}} total, {{5}} bill link
 *    If the cloud send fails, the API falls back to the wa.me link so staff can still send it.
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
  if (order.discount > 0) lines.push(`Game discount (${order.discountRate}%): -${money(order.discount)}`);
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

function cloudConfig() {
  const c = {
    mode: String(process.env.WHATSAPP_MODE || 'link').toLowerCase(),
    token: process.env.WHATSAPP_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    template: process.env.WHATSAPP_TEMPLATE || 'restaurant_bill',
    lang: process.env.WHATSAPP_TEMPLATE_LANG || 'en',
    apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
  };
  c.enabled = c.mode === 'cloud' && !!c.token && !!c.phoneNumberId;
  return c;
}

/** Sends the bill through the WhatsApp Business Cloud API using an approved template. */
async function sendViaCloud({ phone91, restaurant, order, link }, fetchImpl = globalThis.fetch) {
  const c = cloudConfig();
  const text = (s) => ({ type: 'text', text: String(s).slice(0, 900) });
  const body = {
    messaging_product: 'whatsapp',
    to: phone91,
    type: 'template',
    template: {
      name: c.template,
      language: { code: c.lang },
      components: [
        {
          type: 'body',
          parameters: [text(order.customerName || 'Guest'), text(restaurant.name), text(order.invoiceNumber || order.orderNumber), text(money(order.totalAmount)), text(link)],
        },
      ],
    },
  };
  const res = await fetchImpl(`https://graph.facebook.com/${c.apiVersion}/${encodeURIComponent(c.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
    throw new Error(`WhatsApp API: ${msg}`);
  }
  return { messageId: data.messages && data.messages[0] && data.messages[0].id };
}

module.exports = { normalizeIndianMobile, newShareToken, isShareToken, billUrl, buildBillMessage, waLink, cloudConfig, sendViaCloud };
