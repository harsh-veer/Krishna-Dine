import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { BellRing, CheckCircle2, KeyRound, MessageCircle, Plus, Save, Search, Send, TriangleAlert, X } from 'lucide-react';
import { Button, Field, Input, Spinner, Toggle } from './ui';
import { settingsApi } from '../services/endpoints';
import { errorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';

/** Guess a slot from the sample value given to Meta ("Krishna Hotel" -> restaurant name). */
function guessFromExample(ex, restaurantName = '') {
  const e = String(ex || '').trim().toLowerCase();
  if (!e) return '';
  if ((restaurantName && e.includes(restaurantName.toLowerCase().split(' ')[0])) || /hotel|restaurant|dhaba|cafe|krishna/.test(e)) return 'restaurant';
  if (/^\d\s*\/\s*5$|star/.test(e)) return 'rating';
  if (/^https?:|link|url/.test(e)) return 'link';
  if (/^(rs\.?|₹)|^\d+(\.\d+)?$|total|amount/.test(e)) return 'total';
  if (/^inv|bill/.test(e)) return 'bill';
  if (/table/.test(e)) return 'table';
  return '';
}

/** For named template variables ({{customer_name}}), guess the value from the name. */
function wa_guess(name) {
  const n = String(name).toLowerCase();
  if (/name|customer|guest/.test(n) && !/restaurant|hotel/.test(n)) return 'name';
  if (/restaurant|hotel|business/.test(n)) return 'restaurant';
  if (/bill|invoice|number|no/.test(n)) return 'bill';
  if (/total|amount|price|rs|rupee/.test(n)) return 'total';
  if (/link|url/.test(n)) return 'link';
  if (/table/.test(n)) return 'table';
  if (/date|time/.test(n)) return 'date';
  if (/item|dish|order/.test(n)) return 'items';
  return '';
}

/** Thank-you / apology after a customer rates the food: two templates, threshold and auto-send. */
function RatingReplies({ form, set, options, check }) {
  const tplFor = (kind) => form[kind] || { templateName: '', templateLang: 'en', bodyParams: ['name', 'restaurant'], paramNames: [] };
  const setTpl = (kind, patch) => set(kind, { ...tplFor(kind), ...patch });
  const fill = (kind) => {
    const t = check?.[`${kind}Template`];
    if (!t) return;
    const guess = ['name', 'restaurant', 'rating', 'comment'];
    const cur = tplFor(kind).bodyParams || [];
    setTpl(kind, {
      bodyParams: t.bodyVars.map((v, i) => guessFromExample(t.bodyExamples?.[i]) || (t.named && wa_guess(v)) || (t.bodyVars.length === 1 ? 'restaurant' : (cur.length === t.bodyVars.length && cur[i]) || guess[i]) || 'name'),
      paramNames: t.named ? [...t.bodyVars] : [],
    });
  };
  return (
    <div className="space-y-3 border-t border-cream-200 pt-4" data-testid="wa-rating-replies">
      <p className="text-sm font-bold">After a customer rates the food</p>
      <p className="text-xs text-brand-900/60">Send a thank-you for a good rating or a sorry message for a low one, from the rated order or the Food ratings page. Each needs its own approved template. Leave a name empty to not use it.</p>
      <Field label="Which ratings get the sorry message">
        <select className="input" value={form.apologyMax || 3} onChange={(e) => set('apologyMax', Number(e.target.value))} data-testid="wa-apology-max">
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? '1 star' : `1 to ${n} stars`} get sorry; {n + 1}{n + 1 < 5 ? ` to 5` : ''} stars get thank you</option>)}
        </select>
      </Field>
      {[['thanks', 'Thank-you template'], ['apology', 'Sorry (apology) template']].map(([kind, label]) => {
        const t = tplFor(kind);
        const named = t.paramNames?.length > 0;
        return (
          <div key={kind} className="space-y-2 rounded-xl border border-cream-200 p-3" data-testid={`wa-${kind}`}>
            <div className="grid grid-cols-[1fr_6.5rem] gap-2">
              <Field label={label}><Input value={t.templateName} onChange={(e) => setTpl(kind, { templateName: e.target.value.trim().toLowerCase() })} placeholder={kind === 'thanks' ? 'kh_thank_you' : 'kh_sorry'} data-testid={`wa-${kind}-name`} /></Field>
              <Field label="Language"><Input value={t.templateLang} onChange={(e) => setTpl(kind, { templateLang: e.target.value.trim() })} placeholder="en" /></Field>
            </div>
            {(t.bodyParams || []).map((k, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-24 shrink-0 font-mono text-xs text-brand-900/70">{`{{${named ? t.paramNames[i] : i + 1}}}`}</span>
                <select className="input" value={k} onChange={(e) => setTpl(kind, { bodyParams: t.bodyParams.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`${label} variable ${i + 1}`}>
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {!named && <button type="button" className="rounded-lg p-2 text-brand-900/50 hover:bg-cream-100" onClick={() => setTpl(kind, { bodyParams: t.bodyParams.filter((_, j) => j !== i) })} aria-label="Remove variable"><X className="h-4 w-4" /></button>}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              {!named && <Button size="xs" variant="ghost" icon={Plus} onClick={() => setTpl(kind, { bodyParams: [...(t.bodyParams || []), 'name'] })}>Add variable</Button>}
              {check?.[`${kind}Template`] && <Button size="xs" variant="secondary" onClick={() => fill(kind)} data-testid={`wa-${kind}-fill`}>Fill slots from template</Button>}
            </div>
          </div>
        );
      })}
      <label className="flex items-center gap-2.5 text-sm font-semibold">
        <Toggle checked={!!form.ratingAuto} onChange={(v) => set('ratingAuto', v)} label="Reply to ratings automatically" />
        Send it automatically as soon as the customer rates (if they gave a number)
      </label>
    </div>
  );
}

const OWNER_ALERT_DEFAULT = { enabled: false, phone: '', templateName: '', templateLang: 'en', bodyParams: ['event', 'customerPhone', 'bill', 'total', 'sentAt'], paramNames: [], failures: true, push: true };
const fmtTime = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/**
 * Owner alerts: each time a bill / thank-you / sorry goes to a customer (or fails), the owner
 * gets a WhatsApp on their own mobile and a phone notification. Shows the last alerts too.
 */
function OwnerAlerts({ form, set, options, check, log, owner, dirty }) {
  const a = { ...OWNER_ALERT_DEFAULT, ...(form.ownerAlert || {}) };
  const setA = (patch) => set('ownerAlert', { ...a, ...patch });
  const named = a.paramNames?.length > 0;
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const fill = () => {
    const t = check?.ownerAlertTemplate;
    if (!t) return;
    const guess = ['event', 'customerPhone', 'bill', 'total', 'sentAt'];
    setA({ bodyParams: t.bodyVars.map((_, i) => guess[i] || 'event'), paramNames: t.named ? [...t.bodyVars] : [] });
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await settingsApi.testOwnerAlert();
      setResult(r);
      if (r.whatsapp === 'sent') toast.success('Test alert sent. Check your WhatsApp.');
      else toast.error(`WhatsApp alert: ${r.whatsapp}${r.error ? ` - ${r.error}` : ''}`, { duration: 9000 });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="space-y-3 border-t border-cream-200 pt-4" data-testid="wa-owner-alert">
      <p className="flex items-center gap-2 text-sm font-bold"><BellRing className="h-4 w-4" /> Alert me when a message goes to a customer</p>
      <label className="flex items-center gap-2.5 text-sm font-semibold">
        <Toggle checked={a.enabled} onChange={(v) => setA({ enabled: v })} label="Owner alerts" />
        Send me a WhatsApp each time a bill, thank-you or sorry is sent
      </label>
      {a.enabled && (
        <>
          <Field label="My mobile number (gets the alerts)" hint="Your personal WhatsApp number, not the business number.">
            <Input type="tel" inputMode="tel" value={a.phone} onChange={(e) => setA({ phone: e.target.value })} placeholder="98765 43210" data-testid="wa-owner-phone" />
          </Field>
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <Field label="Alert template (recommended)" hint="Empty = plain text, which only reaches you within 24 h of you messaging the business number.">
              <Input value={a.templateName} onChange={(e) => setA({ templateName: e.target.value.trim().toLowerCase() })} placeholder="kh_owner_alert" data-testid="wa-owner-template" />
            </Field>
            <Field label="Language"><Input value={a.templateLang} onChange={(e) => setA({ templateLang: e.target.value.trim() })} placeholder="en" /></Field>
          </div>
          {a.templateName && (
            <div className="space-y-2">
              {(a.bodyParams || []).map((k, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-24 shrink-0 font-mono text-xs text-brand-900/70">{`{{${named ? a.paramNames[i] : i + 1}}}`}</span>
                  <select className="input" value={k} onChange={(e) => setA({ bodyParams: a.bodyParams.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Owner alert variable ${i + 1}`}>
                    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  {!named && <button type="button" className="rounded-lg p-2 text-brand-900/50 hover:bg-cream-100" onClick={() => setA({ bodyParams: a.bodyParams.filter((_, j) => j !== i) })} aria-label="Remove variable"><X className="h-4 w-4" /></button>}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {!named && <Button size="xs" variant="ghost" icon={Plus} onClick={() => setA({ bodyParams: [...(a.bodyParams || []), 'event'] })}>Add variable</Button>}
                {check?.ownerAlertTemplate && <Button size="xs" variant="secondary" onClick={fill} data-testid="wa-owner-fill">Fill slots from template</Button>}
              </div>
            </div>
          )}
          <label className="flex items-center gap-2.5 text-sm font-semibold">
            <Toggle checked={a.failures} onChange={(v) => setA({ failures: v })} label="Alert on failures" />
            Also alert me when a message could NOT be sent
          </label>
          <label className="flex items-center gap-2.5 text-sm font-semibold">
            <Toggle checked={a.push} onChange={(v) => setA({ push: v })} label="Phone notification" />
            Also show a notification on my phone (KD Staff app / installed app, free)
          </label>
          {owner && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" icon={Send} loading={testing} disabled={dirty || !(form.ownerAlert && form.ownerAlert.enabled)} onClick={test} data-testid="wa-owner-test">Send test alert</Button>
              {dirty && <span className="text-xs text-brand-900/55">Save first, then test.</span>}
            </div>
          )}
          {result && (
            <p className="rounded-xl bg-cream-50 p-2 text-xs" data-testid="wa-owner-test-result">
              WhatsApp: <strong>{result.whatsapp}</strong>{result.via ? ` (${result.via})` : ''}{result.error ? ` - ${result.error}` : ''} · Notification: <strong>{result.push}</strong>
            </p>
          )}
        </>
      )}
      {log?.length > 0 && (
        <div className="space-y-1" data-testid="wa-owner-log">
          <p className="text-xs font-semibold text-brand-900/70">Recent alerts</p>
          {log.slice(0, 8).map((l, i) => (
            <p key={i} className={`text-xs ${l.ok && l.whatsapp !== 'failed' ? 'text-brand-900/70' : 'text-amber-800'}`}>
              {fmtTime(l.at)} · {l.event}{l.orderNumber ? ` · ${l.orderNumber}` : ''}{l.customer ? ` · ${l.customer}` : ''} · WhatsApp alert: {l.whatsapp}{l.error ? ` (${l.error})` : ''}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

const BUTTON_TYPE = { URL: 'Website', PHONE_NUMBER: 'Call', QUICK_REPLY: 'Quick reply', COPY_CODE: 'Copy code' };

/**
 * Template buttons. Static ones (Call phone number, plain website link) need nothing.
 * A website button whose URL ends in {{1}} needs a value: the private bill code or a fixed text.
 */
function UrlButtons({ form, set, template, billLinkBase }) {
  const list = form.urlButtons || [];
  const update = (i, patch) => set('urlButtons', list.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const tplButtons = template?.buttons || [];
  const urlOf = (idx) => tplButtons.find((b) => b.index === idx)?.url || '';
  const preview = (b) => {
    const u = urlOf(b.index);
    if (!u) return '';
    const v = b.source === 'fixed' ? b.fixed || '' : 'Xy3...bill-code';
    return u.replace(/\{\{\s*1\s*\}\}/, v);
  };
  const statics = tplButtons.filter((b) => !b.dynamic);
  return (
    <div className="space-y-2" data-testid="wa-buttons">
      <p className="text-sm font-semibold">Buttons</p>
      {statics.length > 0 && (
        <p className="text-xs text-brand-900/60">{statics.map((b) => `"${b.text}" (${BUTTON_TYPE[b.type] || b.type})`).join(', ')}: fixed in the template, nothing to set.</p>
      )}
      {list.map((b, i) => (
        <div key={i} className="space-y-1.5 rounded-xl border border-cream-200 p-3" data-testid="wa-url-button">
          <div className="flex items-center gap-2">
            <select className="input !w-auto shrink-0" value={b.index} onChange={(e) => update(i, { index: Number(e.target.value) })} aria-label="Which template button">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>Button {n + 1}{tplButtons[n] ? `: ${tplButtons[n].text}` : ''}</option>)}
            </select>
            <span className="shrink-0 text-xs font-semibold">{'{{1}}'} =</span>
            <select className="input" value={b.source} onChange={(e) => update(i, { source: e.target.value })} aria-label={`Value for button ${b.index + 1}`}>
              <option value="fixed">Fixed text</option>
              <option value="billToken">Private bill code</option>
            </select>
            <button type="button" className="rounded-lg p-2 text-brand-900/50 hover:bg-cream-100" onClick={() => set('urlButtons', list.filter((_, j) => j !== i))} aria-label="Remove button setting"><X className="h-4 w-4" /></button>
          </div>
          {b.source === 'fixed' && (
            <Input value={b.fixed || ''} onChange={(e) => update(i, { fixed: e.target.value.replace(/\s+/g, '') })} placeholder="?from=whatsapp" aria-label={`Fixed text for button ${b.index + 1}`} data-testid="wa-button-fixed" />
          )}
          {b.source === 'billToken' && <p className="text-xs text-brand-900/55">Use this when the button URL in Meta is {billLinkBase}{'{{1}}'}.</p>}
          {preview(b) && <p className="break-all text-xs text-brand-900/55">Opens: {preview(b)}</p>}
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        icon={Plus}
        onClick={() => {
          const used = new Set(list.map((b) => b.index));
          const next = tplButtons.find((b) => b.dynamic && !used.has(b.index))?.index ?? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !used.has(n));
          set('urlButtons', [...list, { index: next ?? 0, source: 'fixed', fixed: '?from=whatsapp' }]);
        }}
      >
        Add website button with {'{{1}}'}
      </Button>
      {!template && <p className="text-xs text-brand-900/50">Tip: press Check setup, then Fill slots from template, to set the buttons for you.</p>}
    </div>
  );
}

/** Keys a template slot can be filled with (labels come from the server). */
const FIELDS = ['mode', 'phoneNumberId', 'wabaId', 'templateName', 'templateLang', 'bodyParams', 'paramNames', 'headerParam', 'urlButtons', 'autoSend', 'thanks', 'apology', 'ratingAuto', 'apologyMax', 'ownerAlert'];

/**
 * Owner settings for the WhatsApp Business Cloud API: keys, approved template and how its
 * variables are filled, automatic sending after payment, "Check setup" and "Send test".
 */
export default function WhatsAppSettings() {
  const { user } = useAuth();
  const owner = !!user?.isOwner;
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState(null);
  const [tpl, setTpl] = useState(null); // last template read from Meta, kept after Save for button previews
  const [checking, setChecking] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);

  const load = (d) => {
    setData(d);
    setForm(Object.fromEntries(FIELDS.map((k) => [k, Array.isArray(d[k]) ? [...d[k]] : d[k] && typeof d[k] === 'object' ? JSON.parse(JSON.stringify(d[k])) : d[k]])));
  };
  useEffect(() => {
    settingsApi.whatsapp().then(load).catch((e) => toast.error(errorMessage(e)));
  }, []);

  if (!form) return <div className="card p-5"><Spinner /></div>;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const locked = (envKey) => data.envLocked?.includes(envKey);
  const named = form.paramNames?.length > 0;
  const options = data.valueOptions || [];
  const dirty = token || FIELDS.some((k) => JSON.stringify(form[k]) !== JSON.stringify(data[k]));

  const save = async (extra = {}) => {
    setSaving(true);
    try {
      const body = { ...form, ...extra };
      if (token) body.accessToken = token.trim();
      if (!named) body.paramNames = [];
      for (const k of ['thanks', 'apology']) if (body[k] && !body[k].paramNames?.length) body[k] = { ...body[k], paramNames: [] };
      if (body.ownerAlert) body.ownerAlert = { ...OWNER_ALERT_DEFAULT, ...body.ownerAlert, paramNames: body.ownerAlert.paramNames?.length ? body.ownerAlert.paramNames : [] };
      load(await settingsApi.updateWhatsapp(body));
      setToken('');
      setCheck(null);
      toast.success('WhatsApp settings saved');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      const r = await settingsApi.checkWhatsapp();
      setCheck(r);
      if (r.template) setTpl(r.template);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  /** Use what Meta says the template needs: one slot per variable, the header and the link button. */
  const fillFromTemplate = () => {
    const t = check?.template;
    if (!t) return;
    const guess = ['name', 'bill', 'total', 'link', 'restaurant', 'date', 'table', 'items', 'payment', 'phone'];
    // Keep the owner's choices if the count already matches; otherwise start from a sensible order.
    const keep = (form.bodyParams || []).length === t.bodyVars.length ? form.bodyParams : [];
    const byName = (v) => wa_guess(v);
    // "Rs. {{2}}" / "₹{{2}}" in the text already shows the currency, so that slot gets the number only.
    const afterRs = (v) => new RegExp(`(rs\\.?|inr|₹)\\s*\\{\\{\\s*${v}\\s*\\}\\}`, 'i').test(t.bodyText || '');
    const bodyParams = t.bodyVars
      .map((v, i) => keep[i] || guessFromExample(t.bodyExamples?.[i]) || (t.named && byName(v)) || guess[i] || 'name')
      .map((k, i) => (k === 'total' && afterRs(t.bodyVars[i]) ? 'amount' : k));
    setForm((f) => ({
      ...f,
      bodyParams,
      paramNames: t.named ? [...t.bodyVars] : [],
      headerParam: t.headerHasVar ? (f.headerParam !== 'none' ? f.headerParam : 'restaurant') : 'none',
      urlButtons: (t.buttons || []).filter((b) => b.dynamic).map((b) => {
        const had = (f.urlButtons || []).find((x) => x.index === b.index);
        if (had) return had;
        // A button that points at our bill page gets the bill code; any other website gets a harmless tag.
        return /\/bill\/\{\{\s*1\s*\}\}/.test(b.url) ? { index: b.index, source: 'billToken', fixed: '' } : { index: b.index, source: 'fixed', fixed: b.url.includes('?') ? 'whatsapp' : '?from=whatsapp' };
      }),
    }));
    toast.success('Slots filled. Check what goes in each, then Save.');
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await settingsApi.testWhatsapp(testPhone.trim());
      toast.success(`Test bill sent to ${r.phone}. Check that phone.`);
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
    } finally {
      setTesting(false);
    }
  };

  const cloud = form.mode === 'cloud';
  return (
    <div className="card space-y-4 p-5" data-testid="whatsapp-settings">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold"><MessageCircle className="h-5 w-5 text-[#1F8A4C]" /> WhatsApp bill</h2>
        {data.enabled ? (
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-800" data-testid="wa-status">Automatic sending on</span>
        ) : (
          <span className="rounded-full bg-cream-100 px-2.5 py-1 text-xs font-bold text-brand-900/60" data-testid="wa-status">{data.mode === 'cloud' ? 'Not ready' : 'Manual (WhatsApp link)'}</span>
        )}
      </div>
      {!owner && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Only the owner can change these settings.</p>}

      <label className="flex items-center gap-2.5 text-sm font-semibold">
        <Toggle checked={cloud} disabled={!owner || locked('WHATSAPP_MODE')} onChange={(v) => set('mode', v ? 'cloud' : 'link')} label="Use WhatsApp Business API" />
        Send bills straight from the restaurant's WhatsApp Business number
      </label>
      {!cloud && <p className="text-sm text-brand-900/60">Now staff press Send in WhatsApp themselves. Turn this on to send bills automatically through your Meta-approved WhatsApp Business API.</p>}

      {cloud && (
        <fieldset disabled={!owner} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Phone number ID" hint={locked('WHATSAPP_PHONE_NUMBER_ID') ? 'Set on the server' : 'Meta > WhatsApp > API Setup'}>
              <Input value={form.phoneNumberId} onChange={(e) => set('phoneNumberId', e.target.value.replace(/\D/g, ''))} disabled={locked('WHATSAPP_PHONE_NUMBER_ID')} inputMode="numeric" data-testid="wa-phone-id" />
            </Field>
            <Field label="WhatsApp Business Account ID" hint="Optional. Lets Check setup read your template.">
              <Input value={form.wabaId} onChange={(e) => set('wabaId', e.target.value.replace(/\D/g, ''))} disabled={locked('WHATSAPP_WABA_ID')} inputMode="numeric" data-testid="wa-waba-id" />
            </Field>
          </div>
          <Field
            label="Permanent access token"
            hint={data.tokenSource === 'env' ? 'Set on the server (WHATSAPP_TOKEN).' : data.tokenSet ? `Saved, ends in ...${data.tokenHint}. Paste a new one to replace it.` : data.tokenSource === 'unreadable' ? 'The saved token can no longer be read. Paste it again.' : 'System User token from Meta Business Settings. Stored encrypted; never shown again.'}
          >
            <div className="flex gap-2">
              <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={data.tokenSet ? '••••••••' : 'EAAG...'} disabled={data.tokenSource === 'env'} data-testid="wa-token" />
              {data.tokenSource === 'settings' && <Button variant="secondary" icon={KeyRound} onClick={() => save({ clearToken: true })} title="Remove the saved token">Remove</Button>}
            </div>
          </Field>

          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field label="Approved template name"><Input value={form.templateName} onChange={(e) => set('templateName', e.target.value.trim().toLowerCase())} placeholder="krishnaa_bill" data-testid="wa-template" /></Field>
            <Field label="Language code"><Input value={form.templateLang} onChange={(e) => set('templateLang', e.target.value.trim())} placeholder="en" data-testid="wa-lang" /></Field>
          </div>

          <div className="space-y-2" data-testid="wa-slots">
            <p className="text-sm font-semibold">What goes in each template variable</p>
            {(form.bodyParams || []).map((k, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-24 shrink-0 font-mono text-xs text-brand-900/70">{`{{${named ? form.paramNames[i] : i + 1}}}`}</span>
                <select className="input" value={k} onChange={(e) => set('bodyParams', form.bodyParams.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Variable ${i + 1}`}>
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {!named && (
                  <button type="button" className="rounded-lg p-2 text-brand-900/50 hover:bg-cream-100" onClick={() => set('bodyParams', form.bodyParams.filter((_, j) => j !== i))} aria-label="Remove variable"><X className="h-4 w-4" /></button>
                )}
              </div>
            ))}
            {!named && <Button size="xs" variant="ghost" icon={Plus} onClick={() => set('bodyParams', [...(form.bodyParams || []), 'name'])}>Add variable</Button>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Header variable" hint="Only if the template header has {{1}}.">
              <select className="input" value={form.headerParam} onChange={(e) => set('headerParam', e.target.value)}>
                <option value="none">None</option>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>

          </div>

          <UrlButtons form={form} set={set} template={check?.template || tpl} billLinkBase={data.billLinkBase} />

          <label className="flex items-center gap-2.5 text-sm font-semibold">
            <Toggle checked={!!form.autoSend} onChange={(v) => set('autoSend', v)} label="Send automatically after payment" />
            Send automatically as soon as payment is recorded (if the customer gave a number)
          </label>

          <RatingReplies form={form} set={set} options={options} check={check} />

          <OwnerAlerts form={form} set={set} options={options} check={check} log={data.ownerAlertLog} owner={owner} dirty={dirty} />
        </fieldset>
      )}

      {owner && (
        <div className="flex flex-wrap gap-2">
          <Button icon={Save} loading={saving} disabled={!dirty} onClick={() => save()} data-testid="wa-save">Save WhatsApp settings</Button>
          {data.mode === 'cloud' && <Button variant="secondary" icon={Search} loading={checking} onClick={runCheck} disabled={dirty} data-testid="wa-check">Check setup</Button>}
        </div>
      )}
      {!owner && data.mode === 'cloud' && <Button variant="secondary" icon={Search} loading={checking} onClick={runCheck} data-testid="wa-check">Check setup</Button>}

      {check && (
        <div className={`space-y-2 rounded-2xl p-4 text-sm ${check.ok ? 'bg-brand-50 text-brand-900' : 'bg-amber-50 text-amber-900'}`} data-testid="wa-check-result">
          {check.number && <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> {check.number.name} ({check.number.display}){check.number.quality ? `, quality ${check.number.quality}` : ''}</p>}
          {check.template && (
            <div className="rounded-xl bg-white/70 p-3 text-xs text-brand-900">
              <p className="font-bold">{check.template.name} · {check.template.language} · {check.template.status} · {check.template.category}</p>
              {check.template.headerText && <p className="mt-1 font-semibold">{check.template.headerText}</p>}
              <p className="mt-1 whitespace-pre-wrap">{check.template.bodyText}</p>
              {(check.template.buttons || []).map((b) => (
                <p key={b.index} className="mt-1 text-brand-900/60" data-testid="wa-check-button">
                  Button {b.index + 1}: <strong>{b.text}</strong> · {BUTTON_TYPE[b.type] || b.type}{b.url ? ` · ${b.url}` : ''}{b.phone ? ` · ${b.phone}` : ''}{b.dynamic ? ' (needs {{1}})' : ''}
                </p>
              ))}
              {owner && <Button size="xs" variant="secondary" className="mt-2" onClick={fillFromTemplate} data-testid="wa-fill">Fill slots from template</Button>}
            </div>
          )}
          {['thanksTemplate', 'apologyTemplate', 'ownerAlertTemplate'].map((k) => check[k] && (
            <div key={k} className="rounded-xl bg-white/70 p-3 text-xs text-brand-900" data-testid={`wa-check-${k}`}>
              <p className="font-bold">{{ thanksTemplate: 'Thank-you', apologyTemplate: 'Apology', ownerAlertTemplate: 'Owner alert' }[k]}: {check[k].name} · {check[k].language} · {check[k].status}</p>
              <p className="mt-1 whitespace-pre-wrap">{check[k].bodyText}</p>
            </div>
          ))}
          {check.problems.map((p, i) => <p key={i} className="flex gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {p}</p>)}
          {check.note && <p className="text-xs opacity-80">{check.note}</p>}
          {check.ownerAlertNote && <p className="text-xs opacity-80">{check.ownerAlertNote}</p>}
          {check.ok && <p className="font-semibold">Everything matches. Send a test to be sure.</p>}
          {!check.template && check.templates?.length > 0 && <p className="text-xs">Approved templates: {check.templates.map((t) => `${t.name} (${t.language})`).join(', ')}</p>}
        </div>
      )}

      {owner && data.mode === 'cloud' && data.tokenSet && (
        <div className="flex gap-2 border-t border-cream-200 pt-4">
          <Input type="tel" inputMode="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="Your mobile, for a test bill" aria-label="Test number" data-testid="wa-test-phone" />
          <Button className="shrink-0 !bg-[#1F8A4C] hover:!bg-[#18743F]" icon={Send} loading={testing} disabled={dirty || testPhone.replace(/\D/g, '').length < 10} onClick={sendTest} data-testid="wa-test">Send test</Button>
        </div>
      )}
    </div>
  );
}
