// Offer messages the owner sends by hand from their own WhatsApp (wa.me links, no Cloud API, no cost).
// Templates, the menu link and "sent" marks are kept in this browser only (no server change needed).
import { storage } from '../services/storage';

const KEY = 'kd.offers.v1';

export const RESTAURANT = 'Krishna Hotel & Restaurant, Akbarpur';

export function defaultMenuLink() {
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  return /^https?:\/\/(localhost|127\.)/.test(origin) || !origin ? 'https://krishna-dine.vercel.app/view-menu' : `${origin}/view-menu`;
}

export const DEFAULT_TEMPLATES = [
  {
    id: 'xmas-newyear-en',
    title: 'Christmas & New Year (English)',
    text: [
      '🎄 *Krishna Hotel & Restaurant, Akbarpur* 🎄',
      '',
      'Namaste {{name}} ji!',
      'Wishing you and your family a Merry Christmas and a Happy New Year 2027.',
      '',
      'Celebrate the festive season with us. Enjoy our special Christmas and New Year offers when you dine with family and friends.',
      '',
      '📖 See our menu: {{menu_link}}',
      '',
      'We look forward to serving you again!',
      'Krishna Hotel & Restaurant, Akbarpur',
    ].join('\n'),
  },
  {
    id: 'xmas-newyear-hi',
    title: 'क्रिसमस और नया साल (हिंदी)',
    text: [
      '🎄 *कृष्णा होटल एंड रेस्टोरेंट, अकबरपुर* 🎄',
      '',
      'नमस्ते {{name}} जी!',
      'आपको और आपके परिवार को क्रिसमस और नए साल 2027 की हार्दिक शुभकामनाएँ।',
      '',
      'इस त्योहार के मौसम में परिवार और दोस्तों के साथ आइए और हमारे खास क्रिसमस और नए साल के ऑफ़र का आनंद लीजिए।',
      '',
      '📖 हमारा मेनू देखें: {{menu_link}}',
      '',
      'आपका फिर से स्वागत करने का इंतज़ार रहेगा!',
      'कृष्णा होटल एंड रेस्टोरेंट, अकबरपुर',
    ].join('\n'),
  },
];

export function loadOffers() {
  const saved = storage.get(KEY, null);
  const templates = Array.isArray(saved?.templates) && saved.templates.length ? saved.templates : DEFAULT_TEMPLATES.map((t) => ({ ...t }));
  return {
    templates,
    selectedId: saved?.selectedId && templates.some((t) => t.id === saved.selectedId) ? saved.selectedId : templates[0].id,
    menuLink: saved?.menuLink || defaultMenuLink(),
    sent: saved?.sent && typeof saved.sent === 'object' ? saved.sent : {}, // { [templateId]: { [phone91]: isoDate } }
    channel: saved?.channel === 'manual' ? 'manual' : 'cloud', // Offers page tab: Business API or own WhatsApp
  };
}

export function saveOffers(state) {
  storage.set(KEY, state);
}

/** Same rule as the server: a 10-digit Indian mobile starting 6-9, returned as 91XXXXXXXXXX. */
export function normalizeIndianMobile(input) {
  let d = String(input || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `91${d}` : null;
}

const GENERIC_NAMES = /^(guest|customer|walk[\s-]?in|table\s*\d*|na|n\/a|-|\.)$/i;

/** First name for the greeting, or '' when the order only says "Guest" and the like. */
export function greetName(name) {
  const n = String(name || '').trim();
  if (!n || GENERIC_NAMES.test(n)) return '';
  const first = n.split(/\s+/)[0];
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** Fills {{name}}, {{menu_link}} and {{restaurant}}. With no name, "Namaste {{name}} ji" becomes "Namaste ji". */
export function fillMessage(text, { name = '', menuLink = '' } = {}) {
  return String(text || '')
    .replace(/[ \t]*\{\{\s*name\s*\}\}/gi, name ? ` ${name}` : '')
    .replace(/\{\{\s*menu_link\s*\}\}/gi, menuLink)
    .replace(/\{\{\s*restaurant\s*\}\}/gi, RESTAURANT)
    .replace(/^ +/gm, '');
}

export function waLink(phone91, text) {
  return `https://wa.me/${phone91}?text=${encodeURIComponent(text)}`;
}

/** One row per mobile number: latest name, visits, last visit, total spent. Cancelled orders are skipped. */
export function buildCustomers(orders) {
  const map = new Map();
  for (const o of orders || []) {
    if (o.orderStatus === 'cancelled') continue;
    const phone = normalizeIndianMobile(o.customerPhone);
    if (!phone) continue;
    const at = o.createdAt ? new Date(o.createdAt).getTime() : 0;
    const row = map.get(phone);
    if (!row) {
      map.set(phone, { phone, name: o.customerName || '', visits: 1, lastVisit: at, firstVisit: at, spent: Number(o.totalAmount) || 0 });
    } else {
      row.visits += 1;
      row.spent += Number(o.totalAmount) || 0;
      if (at > row.lastVisit) {
        row.lastVisit = at;
        if (o.customerName && !GENERIC_NAMES.test(o.customerName.trim())) row.name = o.customerName;
      }
      if (!row.name || GENERIC_NAMES.test(row.name.trim())) row.name = o.customerName || row.name;
      if (at < row.firstVisit) row.firstVisit = at;
    }
  }
  return [...map.values()].sort((a, b) => b.lastVisit - a.lastVisit);
}
