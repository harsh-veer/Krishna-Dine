import { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { Gamepad2, Gift, PartyPopper, Save, ShieldAlert, ShieldCheck } from 'lucide-react';
import { PageHeader } from '../../layouts/AdminLayout';
import { Button, Field, Input, Spinner, Textarea, Toggle } from '../../components/ui';
import { paymentApi, settingsApi } from '../../services/endpoints';
import WhatsAppSettings from '../../components/WhatsAppSettings';
import { errorMessage } from '../../services/api';

const schema = z.object({
  restaurantName: z.string().trim().min(1).max(100),
  brandName: z.string().trim().min(1).max(60),
  address: z.string().trim().max(250),
  phone: z.string().trim().max(30),
  serviceChargeEnabled: z.boolean(),
  serviceChargeRate: z.coerce.number().min(0).max(20),
  roundTotal: z.boolean(),
  gameEnabled: z.boolean(),
  gameMaxDiscount: z.coerce.number().int().min(1).max(5),
  christmasEnabled: z.boolean(),
  christmasMinDiscount: z.coerce.number().int().min(1).max(10),
  christmasMaxDiscount: z.coerce.number().int().min(1).max(10),
  christmasEndsAt: z.string().optional(),
  newYearEnabled: z.boolean(),
  newYearMinDiscount: z.coerce.number().int().min(1).max(10),
  newYearMaxDiscount: z.coerce.number().int().min(1).max(10),
  newYearEndsAt: z.string().optional(),
  invoiceFooter: z.string().trim().max(200),
  upiId: z.string().trim().max(60).refine((v) => !v || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(v), 'Enter a valid UPI ID like krishna@upi'),
}).refine((v) => v.christmasMinDiscount <= v.christmasMaxDiscount, { path: ['christmasMaxDiscount'], message: 'Highest gift must be at least the lowest gift' })
  .refine((v) => v.newYearMinDiscount <= v.newYearMaxDiscount, { path: ['newYearMaxDiscount'], message: 'Highest gift must be at least the lowest gift' });

// Owner picks the end time on their own clock (India); the server stores it as a real moment.
const pad = (n) => String(n).padStart(2, '0');
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// Defaults keep the form saving even against a server that has not been redeployed yet.
const fromServer = (s) => ({ ...s, christmasEnabled: !!s.christmasEnabled, christmasMinDiscount: s.christmasMinDiscount || 1, christmasMaxDiscount: s.christmasMaxDiscount || 10, christmasEndsAt: toLocalInput(s.christmasEndsAt), newYearEnabled: !!s.newYearEnabled, newYearMinDiscount: s.newYearMinDiscount || 1, newYearMaxDiscount: s.newYearMaxDiscount || 10, newYearEndsAt: toLocalInput(s.newYearEndsAt) });
const toServer = (v) => ({ ...v, christmasEndsAt: v.christmasEndsAt ? new Date(v.christmasEndsAt).toISOString() : null, newYearEndsAt: v.newYearEndsAt ? new Date(v.newYearEndsAt).toISOString() : null });

export default function SettingsPage() {
  const [loaded, setLoaded] = useState(false);
  const [gateway, setGateway] = useState(null);
  const [settingsState, setSettingsState] = useState({});
  const { register, handleSubmit, reset, control, formState, watch, setValue } = useForm({ resolver: zodResolver(schema) });

  useEffect(() => {
    settingsApi.get().then((s) => { setSettingsState(s); reset(fromServer(s)); setLoaded(true); }).catch((e) => toast.error(errorMessage(e)));
    paymentApi.gateway().then(setGateway).catch(() => {});
  }, [reset]);

  const onSubmit = handleSubmit(async (v) => {
    try {
      const saved = await settingsApi.update(toServer(v));
      setSettingsState(saved);
      reset(fromServer(saved));
      if (saved.newYearEnabled === undefined && v.newYearEnabled) toast.error('Saved, but the server is still the old version, so the New Year offer was not kept. Do a Manual Deploy on Render, then save again.', { duration: 8000 });
      else if (saved.christmasEnabled === undefined && v.christmasEnabled) toast.error('Saved, but the server is still the old version, so the Christmas offer was not kept. Do a Manual Deploy on Render, then save again.', { duration: 8000 });
      else toast.success('Settings saved. New bills use these rates.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  });

  if (!loaded) return <Spinner />;
  const e = formState.errors;
  return (
    <>
      <PageHeader title="Settings" description="Restaurant details and billing rules used on invoices." actions={<Button icon={Save} onClick={onSubmit} loading={formState.isSubmitting} disabled={!formState.isDirty}>Save changes</Button>} />
      <form onSubmit={onSubmit} className="grid gap-6 lg:grid-cols-2">
        <div className="card space-y-4 p-5">
          <h2 className="font-bold">Restaurant</h2>
          <Field label="Legal / invoice name" error={e.restaurantName?.message}><Input {...register('restaurantName')} /></Field>
          <Field label="App name" error={e.brandName?.message}><Input {...register('brandName')} /></Field>
          <Field label="Address"><Textarea {...register('address')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone"><Input {...register('phone')} /></Field>
          </div>
          <Field label="Invoice footer"><Input {...register('invoiceFooter')} /></Field>
        </div>
        <div className="space-y-6">
          <div className="card space-y-4 p-5">
            <h2 className="font-bold">Billing</h2>
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <Field label="Service charge (%)" error={e.serviceChargeRate?.message} hint="Optional. Shown on the bill only when enabled (or applied per bill)."><Input type="number" step="0.01" {...register('serviceChargeRate')} /></Field>
              <Controller name="serviceChargeEnabled" control={control} render={({ field }) => <label className="mb-7 flex items-center gap-2 text-sm font-semibold"><Toggle checked={field.value} onChange={field.onChange} label="Enable service charge" /> On by default</label>} />
            </div>
            <Controller name="roundTotal" control={control} render={({ field }) => <label className="flex items-center gap-2.5 text-sm font-semibold"><Toggle checked={field.value} onChange={field.onChange} label="Round total" /> Round the total to the nearest rupee</label>} />
          </div>
          <div className="card space-y-4 p-5" data-testid="game-settings">
            <h2 className="flex items-center gap-2 font-bold"><Gamepad2 className="h-5 w-5 text-brand-700" /> Customer game</h2>
            <p className="text-sm text-brand-900/60">After ordering, customers can play one quick memory game per order. Finishing it wins a discount on that order's bill (fewer turns = bigger discount). The phone cannot fake a win: the server checks every move.</p>
            <Controller name="gameEnabled" control={control} render={({ field }) => <label className="flex items-center gap-2.5 text-sm font-semibold"><Toggle checked={field.value} onChange={field.onChange} label="Customer game" /> Show the game to customers</label>} />
            <Field label="Maximum discount a customer can win" error={e.gameMaxDiscount?.message} hint="1% to 5%. The best players get this much; others get less.">
              <select className="input" {...register('gameMaxDiscount')} data-testid="game-max">
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}%</option>)}
              </select>
            </Field>
          </div>
          <div className="card space-y-4 p-5" data-testid="xmas-settings">
            <h2 className="flex items-center gap-2 font-bold"><Gift className="h-5 w-5 text-[#c62828]" /> Christmas Eve offer <span aria-hidden="true">🎅</span></h2>
            <p className="text-sm text-brand-900/60">While this is on, customers see a "Christmas Eve offer" tag on the menu and the game becomes Santa's game with Christmas cards. Winning it gives Santa's gift of 1% to 10% off that order's bill (fewer turns = bigger gift; you choose the lowest and highest gift below). Same rules as the normal game: one game per order, only before the bill is paid, and the server checks every move.</p>
            <Controller name="christmasEnabled" control={control} render={({ field }) => <label className="flex items-center gap-2.5 text-sm font-semibold"><Toggle checked={field.value} onChange={field.onChange} label="Christmas Eve offer" /> Christmas offer is on</label>} />
            {settingsState.christmasEnabled === undefined && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-800" data-testid="xmas-old-server">
                The server has not been updated yet, so this offer cannot be saved or shown to customers. Open Render, press Manual Deploy (Deploy latest commit), wait until it says Live, then reload this page.
              </p>
            )}
            {settingsState.christmasEnabled && (
              <p className={`rounded-xl px-3 py-2 text-xs font-semibold ${settingsState.christmasActive ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`} data-testid="xmas-status">
                {settingsState.christmasActive ? 'Live now: customers can win Santa\'s gift.' : 'Saved as on, but the end time has passed, so customers do not see it. Clear or change the end time.'}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Lowest gift" error={e.christmasMinDiscount?.message} hint="Any win gets at least this.">
                <select className="input" {...register('christmasMinDiscount')} data-testid="xmas-min">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}%</option>)}
                </select>
              </Field>
              <Field label="Highest gift" error={e.christmasMaxDiscount?.message} hint="The best players get this. Customers see &quot;up to&quot; this number.">
                <select className="input" {...register('christmasMaxDiscount')} data-testid="xmas-max">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}%</option>)}
                </select>
              </Field>
            </div>
            <Field label="Switch off automatically at (optional)" hint="Leave empty to keep it on until you turn it off here.">
              <div className="space-y-2">
                <Input type="datetime-local" {...register('christmasEndsAt')} data-testid="xmas-ends" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setValue('christmasEndsAt', `${new Date().getFullYear()}-12-25T23:59`, { shouldDirty: true })}>25 Dec night</Button>
                  <Button variant="ghost" size="sm" onClick={() => setValue('christmasEndsAt', '', { shouldDirty: true })}>No end time</Button>
                </div>
              </div>
            </Field>
            {watch('christmasEnabled') && !settingsState.christmasEnabled && <p className="text-xs text-brand-900/60">Press Save changes to start the offer.</p>}
          </div>
          <div className="card space-y-4 p-5" data-testid="ny-settings">
            <h2 className="flex items-center gap-2 font-bold"><PartyPopper className="h-5 w-5 text-[#3b2a8c]" /> New Year 2027 offer <span aria-hidden="true">🎆</span></h2>
            <p className="text-sm text-brand-900/60">While this is on, customers see a "New Year 2027 offer" banner on the menu and the game becomes the New Year game with party cards (fireworks, balloons, cake...). Winning it gives a New Year gift of 1% to 10% off that order's bill, using the same turns table as Santa's gift (fewer turns = bigger gift). Same rules: one game per order, only before the bill is paid, and the server checks every move. If the Christmas offer is also on, customers get the New Year offer.</p>
            <Controller name="newYearEnabled" control={control} render={({ field }) => <label className="flex items-center gap-2.5 text-sm font-semibold"><Toggle checked={field.value} onChange={field.onChange} label="New Year 2027 offer" /> New Year offer is on</label>} />
            {settingsState.newYearEnabled === undefined && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-800" data-testid="ny-old-server">
                The server has not been updated yet, so this offer cannot be saved or shown to customers. Open Render, press Manual Deploy (Deploy latest commit), wait until it says Live, then reload this page.
              </p>
            )}
            {settingsState.newYearEnabled && (
              <p className={`rounded-xl px-3 py-2 text-xs font-semibold ${settingsState.newYearActive ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`} data-testid="ny-status">
                {settingsState.newYearActive ? 'Live now: customers can win the New Year gift.' : 'Saved as on, but the end time has passed, so customers do not see it. Clear or change the end time.'}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Lowest gift" error={e.newYearMinDiscount?.message} hint="Any gift is at least this.">
                <select className="input" {...register('newYearMinDiscount')} data-testid="ny-min">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}%</option>)}
                </select>
              </Field>
              <Field label="Highest gift" error={e.newYearMaxDiscount?.message} hint="The best players get this. Customers see &quot;up to&quot; this number.">
                <select className="input" {...register('newYearMaxDiscount')} data-testid="ny-max">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}%</option>)}
                </select>
              </Field>
            </div>
            <Field label="Switch off automatically at (optional)" hint="Leave empty to keep it on until you turn it off here.">
              <div className="space-y-2">
                <Input type="datetime-local" {...register('newYearEndsAt')} data-testid="ny-ends" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setValue('newYearEndsAt', '2027-01-01T23:59', { shouldDirty: true })}>1 Jan 2027 night</Button>
                  <Button variant="secondary" size="sm" onClick={() => setValue('newYearEndsAt', '2027-01-07T23:59', { shouldDirty: true })}>7 Jan 2027 night</Button>
                  <Button variant="ghost" size="sm" onClick={() => setValue('newYearEndsAt', '', { shouldDirty: true })}>No end time</Button>
                </div>
              </div>
            </Field>
            {watch('newYearEnabled') && !settingsState.newYearEnabled && <p className="text-xs text-brand-900/60">Press Save changes to start the offer.</p>}
          </div>
          <div className="card space-y-4 p-5">
            <h2 className="font-bold">Payments</h2>
            <Field label="UPI ID shown at billing" error={e.upiId?.message}><Input {...register('upiId')} placeholder="krishnahotel@sbi" /></Field>
            {gateway && (
              <div className={`flex gap-3 rounded-2xl p-4 text-sm ${gateway.configured ? 'bg-brand-50 text-brand-900' : 'bg-amber-50 text-amber-900'}`}>
                {gateway.configured ? <ShieldCheck className="h-5 w-5 shrink-0" /> : <ShieldAlert className="h-5 w-5 shrink-0" />}
                <div>
                  {gateway.configured ? (
                    <>Payment gateway <strong>{gateway.gateway}</strong> is connected. UPI payments can be verified automatically.</>
                  ) : (
                    <>No payment gateway connected. UPI payments stay <strong>pending</strong> until staff confirm the money arrived. To verify automatically, set <code>PAYMENT_GATEWAY=razorpay</code> with your Razorpay keys on the server (see README).</>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </form>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <WhatsAppSettings />
      </div>
    </>
  );
}
