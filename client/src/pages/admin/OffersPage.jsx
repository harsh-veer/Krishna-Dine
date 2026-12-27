import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Copy, Megaphone, Plus, RefreshCw, RotateCcw, Search, Send, Trash2, Undo2, Users } from 'lucide-react';
import { PageHeader } from '../../layouts/AdminLayout';
import { Badge, Button, EmptyState, Field, Input, Spinner, Tabs, Textarea } from '../../components/ui';
import { orderApi } from '../../services/endpoints';
import { errorMessage } from '../../services/api';
import { formatDate, formatINR, uid } from '../../utils/format';
import CloudOffers from '../../components/CloudOffers';
import { DEFAULT_TEMPLATES, buildCustomers, fillMessage, greetName, loadOffers, saveOffers, waLink } from '../../utils/offers';

const PAGE = 200; // orders per request (server maximum)
const MAX_PAGES = 100; // 20,000 orders is far more than a year's worth
const SHOW_STEP = 50;

async function fetchAllOrders() {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await orderApi.list({ page, limit: PAGE });
    all.push(...(res.data || []));
    if (!res.meta || page >= res.meta.pages) break;
  }
  return all;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

const PLACEHOLDERS = [
  { tag: '{{name}}', label: 'Customer name' },
  { tag: '{{menu_link}}', label: 'Menu link' },
];

/** Owner only: write offer messages and send them one by one from the owner's own WhatsApp. */
export default function OffersPage() {
  const [state, setState] = useState(loadOffers);
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('todo');
  const [shown, setShown] = useState(SHOW_STEP);
  const channel = state.channel === 'manual' ? 'manual' : 'cloud';

  useEffect(() => saveOffers(state), [state]);

  const load = useCallback(async () => {
    setOrders(null);
    setError('');
    try {
      setOrders(await fetchAllOrders());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const template = state.templates.find((t) => t.id === state.selectedId) || state.templates[0];
  const sentMap = state.sent[template.id] || {};
  const customers = useMemo(() => buildCustomers(orders || []), [orders]);

  const update = (patch) => setState((s) => ({ ...s, ...patch }));
  const updateTemplate = (patch) => setState((s) => ({ ...s, templates: s.templates.map((t) => (t.id === template.id ? { ...t, ...patch } : t)) }));
  const markSent = (phone, on = true) =>
    setState((s) => {
      const forTpl = { ...(s.sent[template.id] || {}) };
      if (on) forTpl[phone] = new Date().toISOString();
      else delete forTpl[phone];
      return { ...s, sent: { ...s.sent, [template.id]: forTpl } };
    });

  // Wait a moment so the link the owner tapped opens before the list re-orders under their finger.
  const markSentSoon = (phone) => setTimeout(() => markSent(phone), 400);
  const messageFor = (c) => fillMessage(template.text, { name: greetName(c?.name), menuLink: state.menuLink });

  const q = query.trim().toLowerCase();
  const matching = customers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q.replace(/\D/g, '') || '\u0000'));
  const counts = { todo: matching.filter((c) => !sentMap[c.phone]).length, sent: matching.filter((c) => sentMap[c.phone]).length, all: matching.length };
  const list = matching.filter((c) => (filter === 'all' ? true : filter === 'sent' ? !!sentMap[c.phone] : !sentMap[c.phone]));
  const nextToSend = customers.find((c) => !sentMap[c.phone]);

  const addTemplate = () => {
    const t = { id: `t-${uid()}`, title: 'New offer', text: '*Krishna Hotel & Restaurant, Akbarpur*\n\nNamaste {{name}} ji!\n\n\n📖 See our menu: {{menu_link}}' };
    setState((s) => ({ ...s, templates: [...s.templates, t], selectedId: t.id }));
  };
  const removeTemplate = () => {
    if (state.templates.length <= 1) return toast.error('Keep at least one message');
    if (!window.confirm(`Delete the message "${template.title}"?`)) return;
    setState((s) => {
      const templates = s.templates.filter((t) => t.id !== template.id);
      const sent = { ...s.sent };
      delete sent[template.id];
      return { ...s, templates, sent, selectedId: templates[0].id };
    });
  };
  const restoreDefaults = () => {
    if (!window.confirm('Put back the ready-made New Year and Christmas messages? Your own messages stay.')) return;
    setState((s) => {
      const others = s.templates.filter((t) => !DEFAULT_TEMPLATES.some((d) => d.id === t.id));
      return { ...s, templates: [...DEFAULT_TEMPLATES.map((d) => ({ ...d })), ...others], selectedId: DEFAULT_TEMPLATES[0].id };
    });
  };
  const insertTag = (tag) => updateTemplate({ text: `${template.text}${template.text.endsWith(' ') || !template.text ? '' : ' '}${tag}` });

  return (
    <>
      <PageHeader
        title="Offers"
        description={
          channel === 'cloud'
            ? 'Send your Meta-approved offer template (krishna_merry) to past customers from the WhatsApp Business number, many at once.'
            : 'Send festival offers to past customers from your own WhatsApp. Tap Send, WhatsApp opens with the message ready, then press Send there. Free, no Meta template needed.'
        }
      />
      <Tabs
        tabs={[
          { value: 'cloud', label: 'Business API (template)' },
          { value: 'manual', label: 'My WhatsApp (free)' },
        ]}
        value={channel}
        onChange={(v) => update({ channel: v })}
        className="mb-5 w-fit max-w-full"
      />

      {channel === 'cloud' ? (
        <CloudOffers customers={customers} orders={orders} error={error} reload={load} />
      ) : (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* ---------- Message ---------- */}
        <section className="card space-y-4 p-5" data-testid="offer-template-card">
          <div className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-brand-700" />
            <h2 className="text-lg font-bold">Offer message</h2>
          </div>
          <Tabs tabs={state.templates.map((t) => ({ value: t.id, label: t.title || 'Untitled' }))} value={template.id} onChange={(id) => update({ selectedId: id })} className="max-w-full" />
          <Field label="Message name (only you see this)" htmlFor="offer-title">
            <Input id="offer-title" value={template.title} maxLength={60} onChange={(e) => updateTemplate({ title: e.target.value })} />
          </Field>
          <Field label="Message" htmlFor="offer-text" hint="*text* shows bold in WhatsApp. {{name}} becomes the customer's first name, {{menu_link}} your menu link.">
            <Textarea id="offer-text" data-testid="offer-text" rows={12} value={template.text} onChange={(e) => updateTemplate({ text: e.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {PLACEHOLDERS.map((p) => (
              <button key={p.tag} type="button" onClick={() => insertTag(p.tag)} className="chip bg-cream-200 text-brand-900 hover:bg-cream-300">
                + {p.label}
              </button>
            ))}
          </div>
          <Field label="Menu link" htmlFor="offer-menu-link" hint="The view-only menu page. Customers can see dishes and prices but cannot order from it.">
            <Input id="offer-menu-link" data-testid="offer-menu-link" value={state.menuLink} onChange={(e) => update({ menuLink: e.target.value.trim() })} />
          </Field>
          <div>
            <div className="label">Preview</div>
            <div className="whitespace-pre-wrap rounded-2xl bg-[#e7ffdb] p-4 text-sm text-slate-900 shadow-inner" data-testid="offer-preview">
              {messageFor(nextToSend || { name: 'Ramesh' })}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={Copy}
              data-testid="offer-copy"
              onClick={async () => {
                await copyText(fillMessage(template.text, { name: '', menuLink: state.menuLink }));
                toast.success('Message copied (without a name). Paste it in WhatsApp or a status.');
              }}
            >
              Copy message
            </Button>
            <Button variant="secondary" icon={Plus} onClick={addTemplate}>New message</Button>
            <Button variant="danger-ghost" icon={Trash2} onClick={removeTemplate}>Delete</Button>
            <Button variant="ghost" icon={RotateCcw} onClick={restoreDefaults}>Ready-made messages</Button>
          </div>
          <p className="text-xs text-brand-900/50">Messages, the menu link and who you have sent to are saved on this phone or computer.</p>
        </section>

        {/* ---------- Customers ---------- */}
        <section className="card space-y-4 p-5" data-testid="offer-customers-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-brand-700" />
              <h2 className="text-lg font-bold">Past customers</h2>
              {orders && <Badge tone="green">{customers.length}</Badge>}
            </div>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          </div>

          {error ? (
            <EmptyState title="Could not load customers" message={error} />
          ) : !orders ? (
            <Spinner label="Loading past customers" />
          ) : customers.length === 0 ? (
            <EmptyState title="No customer numbers yet" message="Customers appear here when an order has a mobile number." />
          ) : (
            <>
              <div className="rounded-2xl bg-brand-50 p-3 text-sm text-brand-900" data-testid="offer-progress">
                <b>{customers.length - customers.filter((c) => !sentMap[c.phone]).length}</b> of <b>{customers.length}</b> sent "{template.title}".
                {nextToSend && (
                  <a
                    href={waLink(nextToSend.phone, messageFor(nextToSend))}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="offer-send-next"
                    onClick={() => markSentSoon(nextToSend.phone)}
                    className="ml-2 inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3 py-1.5 text-sm font-bold text-white hover:bg-[#1ebe5b]"
                  >
                    <Send className="h-4 w-4" /> Send next: {nextToSend.name || `+${nextToSend.phone}`}
                  </a>
                )}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-900/40" />
                <Input className="pl-9" placeholder="Search name or number" value={query} onChange={(e) => { setQuery(e.target.value); setShown(SHOW_STEP); }} data-testid="offer-search" />
              </div>
              <Tabs
                tabs={[
                  { value: 'todo', label: 'Not sent', count: counts.todo },
                  { value: 'sent', label: 'Sent', count: counts.sent },
                  { value: 'all', label: 'All', count: counts.all },
                ]}
                value={filter}
                onChange={(v) => { setFilter(v); setShown(SHOW_STEP); }}
                className="w-fit max-w-full"
              />

              {list.length === 0 ? (
                <p className="py-6 text-center text-sm text-brand-900/55">{filter === 'todo' ? 'Everyone here has been sent this message.' : 'Nobody here.'}</p>
              ) : (
                <ul className="divide-y divide-cream-300/70" data-testid="offer-customer-list">
                  {list.slice(0, shown).map((c) => {
                    const sentAt = sentMap[c.phone];
                    return (
                      <li key={c.phone} className="flex flex-wrap items-center gap-3 py-3" data-testid="offer-customer">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold">{c.name || 'Customer'}</span>
                            {sentAt && <Badge tone="green" icon={Check}>Sent {formatDate(sentAt)}</Badge>}
                          </div>
                          <div className="text-xs text-brand-900/55">
                            +91 {c.phone.slice(2, 7)} {c.phone.slice(7)} · {c.visits} visit{c.visits === 1 ? '' : 's'} · last {formatDate(c.lastVisit)} · {formatINR(c.spent)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <a
                            href={waLink(c.phone, messageFor(c))}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => markSentSoon(c.phone)}
                            data-testid="offer-send"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#25D366] px-3 text-sm font-bold text-white hover:bg-[#1ebe5b]"
                          >
                            <Send className="h-4 w-4" /> {sentAt ? 'Send again' : 'Send on WhatsApp'}
                          </a>
                          <Button
                            variant="secondary"
                            size="icon"
                            aria-label="Copy message"
                            title="Copy message"
                            onClick={async () => {
                              await copyText(messageFor(c));
                              toast.success(`Message for ${c.name || 'customer'} copied`);
                            }}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          {sentAt && (
                            <Button variant="ghost" size="icon" aria-label="Mark as not sent" title="Mark as not sent" onClick={() => markSent(c.phone, false)} data-testid="offer-undo">
                              <Undo2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {list.length > shown && (
                <Button variant="secondary" className="w-full" onClick={() => setShown((n) => n + SHOW_STEP)}>
                  Show more ({list.length - shown} left)
                </Button>
              )}
              <p className="text-xs text-brand-900/50">
                Tip: send to a few customers at a time. If many people report or block a personal number, WhatsApp can limit it. Customers who saved your number see links as clickable.
              </p>
            </>
          )}
        </section>
      </div>
      )}
    </>
  );
}
