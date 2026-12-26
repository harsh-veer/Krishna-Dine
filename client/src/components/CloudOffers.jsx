import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { AlertTriangle, Ban, Check, CheckCircle2, ExternalLink, Phone, RefreshCw, Save, Search, Send, ShieldCheck, Square, Undo2, Users, X } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, Tabs } from './ui';
import { offerApi, settingsApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { formatDate, formatINR } from '../utils/format';

const BATCH = 10; // customers per request; the server pauses a moment between messages
const SHOW_STEP = 50;

const fmtPhone = (p) => `+91 ${p.slice(2, 7)} ${p.slice(7)}`;

/** WhatsApp-style preview of the approved template, as Meta returned it. */
function TemplatePreview({ check }) {
  const t = check?.template;
  if (!t) return null;
  const header = t.headerFormat === 'TEXT' ? t.headerText : '';
  const footer = t.footerText || '';
  return (
    <div className="rounded-2xl bg-[#efeae2] p-3" data-testid="cloud-offer-preview">
      <div className="max-w-sm rounded-xl bg-white text-sm text-slate-900 shadow">
        <div className="space-y-1 p-3">
          {header && <div className="font-bold">{header}</div>}
          <div className="whitespace-pre-wrap">{t.bodyText}</div>
          {footer && <div className="text-xs text-slate-500">{footer}</div>}
        </div>
        {t.buttons?.map((b) => (
          <div key={b.index} className="flex items-center justify-center gap-1.5 border-t border-slate-100 py-2 text-sm font-medium text-[#00a5f4]">
            {b.type === 'PHONE_NUMBER' ? <Phone className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />} {b.text}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Owner only: send the approved marketing template (e.g. krishna_merry) to past customers through
 * the WhatsApp Business API. Batches of 10, never twice per customer, test to own number first.
 */
export default function CloudOffers({ customers, orders, error: loadError, reload }) {
  const [info, setInfo] = useState(null);
  const [infoError, setInfoError] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('todo');
  const [shown, setShown] = useState(SHOW_STEP);
  const [selected, setSelected] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null); // { list, resend }
  const [run, setRun] = useState(null); // { total, done, sent, failed, skipped, stopped, failures, running }
  const stopRef = useRef(false);

  const loadInfo = useCallback(async () => {
    setInfoError('');
    try {
      const d = await offerApi.cloud();
      setInfo(d);
      setForm((f) => f || { ...d.marketing });
    } catch (e) {
      setInfoError(e?.response?.status === 404 ? 'old-server' : errorMessage(e));
    }
  }, []);
  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  const doCheck = useCallback(async () => {
    setChecking(true);
    try {
      setCheck(await offerApi.check());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    if (info?.ready && info?.wabaSet && !check) doCheck();
  }, [info, check, doCheck]);

  const sends = info?.sends || {};
  const optOut = useMemo(() => new Set(info?.optOut || []), [info]);
  const stateOf = (c) => (optOut.has(c.phone) ? 'stopped' : sends[c.phone]?.status === 'sent' ? 'sent' : sends[c.phone]?.status === 'failed' ? 'failed' : 'todo');

  const q = query.trim().toLowerCase();
  const matching = customers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q.replace(/\D/g, '') || '\u0000'));
  const counts = { todo: 0, sent: 0, failed: 0, stopped: 0, all: matching.length };
  for (const c of matching) counts[stateOf(c)] += 1;
  const list = matching.filter((c) => filter === 'all' || stateOf(c) === filter);
  const notSent = customers.filter((c) => ['todo', 'failed'].includes(stateOf(c)));
  const totals = { sent: customers.filter((c) => stateOf(c) === 'sent').length, total: customers.length };

  const toggle = (phone) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(phone)) n.delete(phone);
      else n.add(phone);
      return n;
    });
  const selectable = list.filter((c) => stateOf(c) !== 'stopped');
  const allShownSelected = selectable.length > 0 && selectable.slice(0, shown).every((c) => selected.has(c.phone));
  const selectShown = () =>
    setSelected((s) => {
      const n = new Set(s);
      for (const c of selectable.slice(0, shown)) (allShownSelected ? n.delete(c.phone) : n.add(c.phone));
      return n;
    });
  const selectedList = customers.filter((c) => selected.has(c.phone) && stateOf(c) !== 'stopped');

  const save = async () => {
    setSaving(true);
    try {
      const body = { templateName: form.templateName.trim(), templateLang: form.templateLang.trim(), bodyParams: form.bodyParams || [], headerParam: form.headerParam || 'none', buttonValue: (form.buttonValue || '').trim() };
      const tpl = check?.template;
      if (tpl?.named) body.paramNames = tpl.bodyVars;
      await settingsApi.updateWhatsapp({ marketing: body });
      toast.success('Offer template saved');
      setForm(null);
      setCheck(null);
      await loadInfo();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await offerApi.test(testPhone);
      toast.success(`Test sent to ${r.phone}. Check WhatsApp on that phone.`);
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
    } finally {
      setTesting(false);
    }
  };

  const startSend = async ({ list: targets, resend }) => {
    setConfirm(null);
    stopRef.current = false;
    const r = { total: targets.length, done: 0, sent: 0, failed: 0, skipped: 0, stopped: '', failures: [], running: true };
    setRun({ ...r });
    for (let i = 0; i < targets.length; i += BATCH) {
      if (stopRef.current) { r.stopped = 'You pressed Stop.'; break; }
      const batch = targets.slice(i, i + BATCH).map((c) => ({ phone: c.phone, name: c.name || '' }));
      try {
        const d = await offerApi.send(batch, resend);
        for (const x of d.results) {
          r[x.result] += 1;
          if (x.result === 'failed') r.failures.push(x);
        }
        r.done += batch.length;
        if (d.stopped) { r.stopped = d.stopped; setRun({ ...r }); break; }
      } catch (e) {
        r.stopped = errorMessage(e);
        break;
      }
      setRun({ ...r });
    }
    r.running = false;
    setRun({ ...r });
    setSelected(new Set());
    await loadInfo();
    if (r.sent) toast.success(`Offer sent to ${r.sent} customer${r.sent === 1 ? '' : 's'}`);
  };

  const setStopped = async (phone, on) => {
    try {
      const d = await offerApi.optOut(phone, on);
      setInfo((i) => ({ ...i, optOut: d.optOut }));
      toast.success(on ? 'Marked: no more offers to this customer' : 'Offers allowed again');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (infoError === 'old-server') {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="The server is older than this page"
        message="Redeploy the API on Render (Manual Deploy > Deploy latest commit), then open this page again."
      />
    );
  }
  if (infoError) return <EmptyState title="Could not load offer settings" message={infoError} action={<Button onClick={loadInfo}>Try again</Button>} />;
  if (!info || !form) return <Spinner label="Loading offer settings" />;

  const tpl = check?.template;
  const vars = tpl ? tpl.bodyVars : [];
  const changed = JSON.stringify({ ...form }) !== JSON.stringify({ ...info.marketing });
  const canSend = info.ready && !run?.running && !changed;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* ---------- Template ---------- */}
      <section className="card space-y-4 p-5" data-testid="cloud-offer-template">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand-700" />
            <h2 className="text-lg font-bold">Approved offer template</h2>
          </div>
          {info.ready ? <Badge tone="green" icon={Check}>Business API ready</Badge> : <Badge tone="amber" icon={AlertTriangle}>Not set up</Badge>}
        </div>
        {!info.ready && (
          <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
            Add the access token and Phone number ID in <Link to="/admin/settings" className="font-semibold underline">Settings &gt; WhatsApp bill</Link> first. The same business number sends the offers.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
          <Field label="Template name (as in Meta)" htmlFor="mk-name">
            <Input id="mk-name" data-testid="mk-name" value={form.templateName} onChange={(e) => setForm({ ...form, templateName: e.target.value.trim().toLowerCase() })} />
          </Field>
          <Field label="Language" htmlFor="mk-lang">
            <Input id="mk-lang" value={form.templateLang} onChange={(e) => setForm({ ...form, templateLang: e.target.value.trim() })} />
          </Field>
        </div>
        <Field
          label="View Menu button: what goes in {{1}}"
          htmlFor="mk-btn"
          hint={`Leave empty: worked out from the button link. ${check?.buttonUrls?.length ? `The button will open ${check.buttonUrls[0].url}` : ''}`}
        >
          <Input id="mk-btn" data-testid="mk-btn" placeholder="automatic (?from=whatsapp)" value={form.buttonValue} onChange={(e) => setForm({ ...form, buttonValue: e.target.value.replace(/\s+/g, '') })} />
        </Field>
        {/^https?:\/\//i.test(form.buttonValue || '') && (
          <p className="-mt-2 flex items-center gap-2 text-xs text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" /> Not a full link here: the button already has its link. Leave this empty.
            <button type="button" className="font-semibold underline" onClick={() => setForm({ ...form, buttonValue: '' })}>Clear</button>
          </p>
        )}
        {vars.length > 0 && (
          <div className="space-y-2">
            <div className="label">Template variables</div>
            {vars.map((v, i) => (
              <Field key={v} label={`{{${v}}}`} htmlFor={`mk-var-${i}`}>
                <Select
                  id={`mk-var-${i}`}
                  value={(form.bodyParams || [])[i] || ''}
                  onChange={(e) => {
                    const p = [...(form.bodyParams || [])];
                    while (p.length < vars.length) p.push('name');
                    p[i] = e.target.value;
                    setForm({ ...form, bodyParams: p.slice(0, vars.length) });
                  }}
                >
                  <option value="">Choose...</option>
                  {info.valueOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button icon={Save} onClick={save} loading={saving} disabled={!changed && !(vars.length && (form.bodyParams || []).length !== vars.length)} data-testid="mk-save">Save</Button>
          <Button variant="secondary" icon={RefreshCw} onClick={doCheck} loading={checking} disabled={!info.ready} data-testid="mk-check">Check with Meta</Button>
        </div>

        {check && (
          <div className="space-y-3" data-testid="mk-check-result">
            {check.unchecked ? (
              <div className="space-y-1 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="mk-check-warning">
                <p className="flex gap-2 font-semibold"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {check.warning}</p>
                <p>{check.hint}</p>
              </div>
            ) : check.ok ? (
              <p className="flex items-center gap-2 rounded-2xl bg-brand-50 p-3 text-sm font-semibold text-brand-800"><CheckCircle2 className="h-5 w-5" /> "{tpl?.name}" is approved and ready to send.</p>
            ) : (
              <ul className="space-y-1 rounded-2xl bg-red-50 p-3 text-sm text-red-800">
                {check.problems.map((p) => <li key={p} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {p}</li>)}
              </ul>
            )}
            {check.note && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="mk-check-note">{check.note}</p>}
            {check.buttonNote && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{check.buttonNote}</p>}
            {tpl && (
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge tone={tpl.status === 'APPROVED' ? 'green' : 'amber'}>{tpl.status}</Badge>
                {tpl.category && <Badge tone="blue">{tpl.category}</Badge>}
                <Badge>{tpl.language}</Badge>
              </div>
            )}
            <TemplatePreview check={check} />
          </div>
        )}
        {!info.wabaSet && info.ready && <p className="text-xs text-brand-900/55">Add the WhatsApp Business Account ID in Settings to check the template here.</p>}

        <div className="space-y-2 rounded-2xl border border-cream-300 p-3">
          <div className="text-sm font-semibold">1. Send a test to yourself first</div>
          <div className="flex gap-2">
            <Input placeholder="Your mobile number" inputMode="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} data-testid="mk-test-phone" />
            <Button variant="secondary" icon={Send} onClick={sendTest} loading={testing} disabled={!info.ready || testPhone.replace(/\D/g, '').length < 10 || changed} data-testid="mk-test">Test</Button>
          </div>
          <p className="text-xs text-brand-900/55">Use your personal number, not the business number. The test is not counted as a customer send.</p>
        </div>
        <p className="text-xs text-brand-900/55">
          Meta charges for each marketing message delivered (see WhatsApp Manager &gt; Insights for the price). Meta may also hold back offers to people who get many business messages.
        </p>
      </section>

      {/* ---------- Customers ---------- */}
      <section className="card space-y-4 p-5" data-testid="cloud-offer-customers">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-brand-700" />
            <h2 className="text-lg font-bold">2. Send to past customers</h2>
            {orders && <Badge tone="green">{customers.length}</Badge>}
          </div>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => { reload(); loadInfo(); }}>Refresh</Button>
        </div>

        {loadError ? (
          <EmptyState title="Could not load customers" message={loadError} />
        ) : !orders ? (
          <Spinner label="Loading past customers" />
        ) : customers.length === 0 ? (
          <EmptyState title="No customer numbers yet" message="Customers appear here when an order has a mobile number." />
        ) : (
          <>
            <div className="space-y-2 rounded-2xl bg-brand-50 p-3 text-sm text-brand-900" data-testid="cloud-offer-progress">
              <div>
                <b>{totals.sent}</b> of <b>{totals.total}</b> customers have "{info.marketing.templateName}".
                {counts.stopped > 0 && <> {optOut.size} stopped offers.</>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="success" size="sm" icon={Send} disabled={!canSend || selectedList.length === 0} onClick={() => setConfirm({ list: selectedList, resend: false })} data-testid="mk-send-selected">
                  Send to selected ({selectedList.length})
                </Button>
                <Button variant="secondary" size="sm" icon={Send} disabled={!canSend || notSent.length === 0} onClick={() => setConfirm({ list: notSent, resend: false })} data-testid="mk-send-all">
                  Send to all not sent ({notSent.length})
                </Button>
              </div>
              {changed && <p className="text-xs text-amber-800">Save the template settings first.</p>}
            </div>

            {run && (
              <div className="space-y-2 rounded-2xl border border-cream-300 p-3 text-sm" data-testid="mk-run">
                <div className="flex items-center justify-between gap-2">
                  <b>{run.running ? `Sending... ${run.done} of ${run.total}` : `Done: ${run.sent} sent, ${run.failed} failed, ${run.skipped} skipped`}</b>
                  {run.running ? (
                    <Button variant="danger-ghost" size="xs" icon={Square} onClick={() => { stopRef.current = true; }}>Stop</Button>
                  ) : (
                    <Button variant="ghost" size="xs" icon={X} onClick={() => setRun(null)} aria-label="Close">Close</Button>
                  )}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-cream-200">
                  <div className="h-full bg-[#25D366] transition-all" style={{ width: `${run.total ? Math.round((run.done / run.total) * 100) : 0}%` }} />
                </div>
                {run.stopped && <p className="text-red-700">Stopped: {run.stopped}</p>}
                {run.failures.length > 0 && (
                  <ul className="max-h-32 overflow-y-auto text-xs text-red-700">
                    {run.failures.map((f) => <li key={f.phone}>{f.name || fmtPhone(f.phone)}: {f.reason}</li>)}
                  </ul>
                )}
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-900/40" />
              <Input className="pl-9" placeholder="Search name or number" value={query} onChange={(e) => { setQuery(e.target.value); setShown(SHOW_STEP); }} />
            </div>
            <Tabs
              tabs={[
                { value: 'todo', label: 'Not sent', count: counts.todo },
                { value: 'sent', label: 'Sent', count: counts.sent },
                { value: 'failed', label: 'Failed', count: counts.failed },
                { value: 'stopped', label: 'Stopped', count: counts.stopped },
                { value: 'all', label: 'All', count: counts.all },
              ]}
              value={filter}
              onChange={(v) => { setFilter(v); setShown(SHOW_STEP); }}
              className="w-fit max-w-full"
              size="sm"
            />

            {list.length === 0 ? (
              <p className="py-6 text-center text-sm text-brand-900/55">{filter === 'todo' ? 'Everyone here has this offer.' : 'Nobody here.'}</p>
            ) : (
              <>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={allShownSelected} onChange={selectShown} data-testid="mk-select-shown" />
                  Select all shown
                </label>
                <ul className="divide-y divide-cream-300/70" data-testid="mk-customer-list">
                  {list.slice(0, shown).map((c) => {
                    const st = stateOf(c);
                    const s = sends[c.phone];
                    return (
                      <li key={c.phone} className="flex flex-wrap items-center gap-3 py-3" data-testid="mk-customer">
                        <input type="checkbox" className="h-4 w-4 accent-brand-700" disabled={st === 'stopped'} checked={selected.has(c.phone)} onChange={() => toggle(c.phone)} aria-label={`Select ${c.name || c.phone}`} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold">{c.name || 'Customer'}</span>
                            {st === 'sent' && <Badge tone="green" icon={Check}>Sent {formatDate(s.at)}</Badge>}
                            {st === 'failed' && <Badge tone="red" icon={AlertTriangle}>Failed</Badge>}
                            {st === 'stopped' && <Badge tone="slate" icon={Ban}>Stopped offers</Badge>}
                          </div>
                          <div className="text-xs text-brand-900/55">
                            {fmtPhone(c.phone)} · {c.visits} visit{c.visits === 1 ? '' : 's'} · last {formatDate(c.lastVisit)} · {formatINR(c.spent)}
                          </div>
                          {st === 'failed' && s.error && <div className="text-xs text-red-700">{s.error}</div>}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {st === 'sent' && (
                            <Button variant="secondary" size="xs" icon={Send} disabled={!canSend} onClick={() => setConfirm({ list: [c], resend: true })}>Send again</Button>
                          )}
                          {st === 'stopped' ? (
                            <Button variant="ghost" size="xs" icon={Undo2} onClick={() => setStopped(c.phone, false)}>Allow</Button>
                          ) : (
                            <Button variant="ghost" size="xs" icon={Ban} title="Customer replied STOP" onClick={() => setStopped(c.phone, true)} data-testid="mk-stop">STOP</Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {list.length > shown && (
              <Button variant="secondary" className="w-full" onClick={() => setShown((n) => n + SHOW_STEP)}>
                Show more ({list.length - shown} left)
              </Button>
            )}
            <p className="text-xs text-brand-900/50">
              When a customer replies STOP on WhatsApp, press STOP next to them here so they never get offers again. Each customer gets "{info.marketing.templateName}" only once unless you press Send again.
            </p>
          </>
        )}
      </section>

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={`Send "${info.marketing.templateName}"?`}
        description="This goes out from your WhatsApp Business number right away and cannot be taken back."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="success" icon={Send} onClick={() => startSend(confirm)} data-testid="mk-confirm">
              Send to {confirm?.list.length} customer{confirm?.list.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm">
          <p>
            <b>{confirm?.list.length}</b> customer{confirm?.list.length === 1 ? '' : 's'} will get the approved template <b>{info.marketing.templateName}</b> ({info.marketing.templateLang}).
            {confirm?.resend ? ' They already got it once.' : ' Anyone who already got it or stopped offers is skipped.'}
          </p>
          <p className="text-brand-900/60">Sent 10 at a time. You can press Stop. Meta charges for each delivered marketing message.</p>
        </div>
      </Modal>
    </div>
  );
}
