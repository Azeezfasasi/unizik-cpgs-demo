import { Suspense } from 'react';
import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { gatewayConfig, testMode } from '@/lib/gateways';
import { GATEWAYS, GATEWAY_NAMES } from '@/lib/gateways/catalog';
import { getRequestSettings } from '@/lib/request-settings';
import { requestSiteUrl } from '@/lib/request-payments';
import { KIND_LABELS, REQUEST_KINDS } from '@/lib/request-status';
import { hint } from '@/lib/secret-box';
import { Alert, Badge, Card, PageHeader, PageSkeleton } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/forms';
import { saveFees, saveGateway, testGateway } from './actions';

export const metadata: Metadata = { title: 'Fees and gateways' };

export default function RequestSettingsPage() {
  return <Suspense fallback={<PageSkeleton />}><Settings /></Suspense>;
}

const SOURCE = { saved: 'saved here', environment: 'from the server environment', missing: 'not set' } as const;

async function Settings() {
  const user = await requirePage('request:fees');
  const [s, configs] = await Promise.all([getRequestSettings(), Promise.all(GATEWAY_NAMES.map(async (n) => [n, await gatewayConfig(n)] as const))]);
  const appUrl = process.env.APP_URL ?? 'http://localhost:3000';

  return (
    <>
      <PageHeader title="Fees and gateways" description={`What students pay for each document on the request site (${requestSiteUrl()}) and how the money is collected. Every change is recorded in the audit log.`} />
      {testMode() && <div className="mb-6"><Alert tone="warning"><b>Test mode is on</b> (PAYMENT_TEST_MODE): payments use the built-in test checkout and no money moves.</Alert></div>}

      <Card title="Documents and fees" className="mb-6">
        <ActionForm action={saveFees} className="space-y-5">
          {REQUEST_KINDS.map((k) => {
            const f = s.fees[k];
            return (
              <fieldset key={k} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <legend className="mb-2 flex items-center gap-3 text-sm font-semibold text-navy">{KIND_LABELS[k]}{!f.amount && <Badge tone="warning">No fee set</Badge>}</legend>
                <div><label className="label" htmlFor={`amount_${k}`}>Fee (₦)</label><input id={`amount_${k}`} name={`amount_${k}`} inputMode="decimal" defaultValue={f.amount ? f.amount / 100 : ''} className="input" /></div>
                <div><label className="label" htmlFor={`gateway_${k}`}>Collected through</label>
                  <select id={`gateway_${k}`} name={`gateway_${k}`} defaultValue={f.gateway} className="input">{GATEWAY_NAMES.map((n) => <option key={n} value={n}>{GATEWAYS[n].label}</option>)}</select></div>
                <div><label className="label" htmlFor={`rst_${k}`}>Remita service type</label><input id={`rst_${k}`} name={`rst_${k}`} inputMode="numeric" defaultValue={f.remitaServiceTypeId} placeholder="Default" className="input" /></div>
                <label className="flex items-center gap-2 text-sm lg:self-end lg:pb-2"><input type="checkbox" name={`enabled_${k}`} defaultChecked={f.enabled} className="accent-brand" /> Open to requests</label>
              </fieldset>
            );
          })}
          <div className="space-y-2 border-t border-line pt-4">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="paused" defaultChecked={s.maintenance.enabled} className="accent-brand" /> <b>Pause new requests and payments</b></label>
            <input name="message" defaultValue={s.maintenance.message} maxLength={300} aria-label="Message shown while paused" className="input" />
            <p className="text-xs text-muted">Students see this message while paused. Tracking and payments already made keep working.</p>
          </div>
          <SubmitButton>Save fees</SubmitButton>
        </ActionForm>
      </Card>

      {!can(user.role, 'request:gateways') ? <p className="text-sm text-muted">Gateway keys and charges are managed by the System Administrator.</p> : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {configs.map(([n, c]) => {
            const g = GATEWAYS[n], rule = s.charges[n];
            return (
              <Card key={n} title={g.label} actions={<span className="flex gap-2">{c.configured ? <Badge tone="success">Keys set</Badge> : <Badge tone="warning">Keys missing</Badge>}{c.enabled ? <Badge tone="brand">On</Badge> : <Badge>Off</Badge>}</span>}>
                <ActionForm action={saveGateway.bind(null, n)} className="space-y-3">
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={c.enabled} className="accent-brand" /> Switched on</label>
                  {g.fields.map((f) => {
                    const src = c.source[f.key], saved = s.gateways[n].values[f.key] ?? '';
                    return (
                      <div key={f.key}>
                        <label className="label" htmlFor={`${n}-${f.key}`}>{f.label} <span className="font-normal text-muted">· {SOURCE[src]}{f.secret && src !== 'missing' ? ` (${hint(c.values[f.key])})` : ''}</span></label>
                        {f.options ? (
                          <select id={`${n}-${f.key}`} name={f.key} defaultValue={saved} className="input"><option value="">Default</option>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                        ) : (
                          <input id={`${n}-${f.key}`} name={f.key} type={f.secret ? 'password' : 'text'} autoComplete="off" defaultValue={f.secret ? '' : saved}
                            placeholder={f.secret && src !== 'missing' ? 'Leave blank to keep the current key' : f.placeholder} className="input font-mono" />
                        )}
                        {f.hint && <p className="mt-1 text-xs text-muted">{f.hint}</p>}
                        {f.secret && src === 'saved' && <label className="mt-1 flex items-center gap-2 text-xs text-muted"><input type="checkbox" name={`clear_${f.key}`} className="accent-brand" /> Remove the saved key</label>}
                      </div>
                    );
                  })}
                  <fieldset className="grid grid-cols-2 gap-2 rounded-md border border-line p-3 sm:grid-cols-4">
                    <legend className="px-1 text-xs font-medium text-muted">Processing charge</legend>
                    <select name="bearer" defaultValue={rule.bearer} aria-label="Who bears the charge" className="input col-span-full">
                      <option value="payer">Added to what the student pays</option><option value="university">Borne by the University (not added)</option>
                    </select>
                    {([['percent', 'Percent'], ['flat', 'Flat (₦)'], ['flatWaivedBelow', 'No flat below (₦)'], ['cap', 'Cap (₦, 0 = none)']] as const).map(([k, l]) => (
                      <label key={k} className="text-xs text-muted">{l}<input name={k} defaultValue={rule[k]} inputMode="decimal" className="input mt-1" /></label>
                    ))}
                  </fieldset>
                  <p className="text-xs text-muted">Webhook ({g.webhookNote}):<br /><code className="break-all text-navy select-all">{appUrl}/api/webhooks/{n}</code></p>
                  <SubmitButton>Save {g.label}</SubmitButton>
                </ActionForm>
                {c.configured && <ActionForm action={testGateway.bind(null, n)} className="mt-3 border-t border-line pt-3"><SubmitButton className="btn-outline text-xs" pendingText="Asking the gateway…">Test the keys</SubmitButton></ActionForm>}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
