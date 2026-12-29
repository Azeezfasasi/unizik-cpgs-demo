'use server';

import { z } from 'zod';
import { run } from '@/lib/action';
import { requirePermission } from '@/lib/auth';
import { audit } from '@/lib/audit';
import { fail } from '@/lib/errors';
import { naira } from '@/lib/format';
import { canStartWith, gatewayConfig, getGateway, GatewayError, isGatewayName } from '@/lib/gateways';
import { GATEWAYS, gatewayLabel, type GatewayName } from '@/lib/gateways/catalog';
import { getRequestSettings, saveRequestSettings, type ChargeRule, type DocumentFee } from '@/lib/request-settings';
import { KIND_LABELS, REQUEST_KINDS } from '@/lib/request-status';
import { seal } from '@/lib/secret-box';
import type { ActionState } from '@/lib/action-state';

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const number = (v: string, what: string, max: number) => {
  const n = Number(v.replace(/[,\s₦]/g, '') || 0);
  if (!Number.isFinite(n) || n < 0 || n > max) fail(`Enter a valid ${what}`);
  return n;
};

/** Fees, which documents are open, which gateway collects each, and the pause switch. */
export async function saveFees(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission('request:fees');
    const before = await getRequestSettings();
    const fees = {} as Record<(typeof REQUEST_KINDS)[number], DocumentFee>;
    const warnings: string[] = [];
    for (const kind of REQUEST_KINDS) {
      const gateway = text(fd, `gateway_${kind}`), rst = text(fd, `rst_${kind}`);
      if (!isGatewayName(gateway)) fail('Choose a gateway from the list');
      if (rst && !/^\d{3,20}$/.test(rst)) fail('A Remita service type ID is a number');
      const amount = Math.round(number(text(fd, `amount_${kind}`), `fee for ${KIND_LABELS[kind].toLowerCase()}`, 10_000_000) * 100);
      fees[kind] = { enabled: fd.get(`enabled_${kind}`) === 'on', amount, gateway, ...(rst ? { remitaServiceTypeId: rst } : {}) };
      if (fees[kind].enabled && !amount) warnings.push(`${KIND_LABELS[kind]} has no fee, so students cannot request it yet.`);
      else if (fees[kind].enabled && !(await canStartWith(gateway))) warnings.push(`${KIND_LABELS[kind]} uses ${gatewayLabel(gateway)}, which is off or has no keys: students cannot request it until it is set up.`);
    }
    const maintenance = {
      enabled: fd.get('paused') === 'on',
      message: z.string().min(10, 'Write a message for students (at least 10 characters)').max(300).parse(text(fd, 'message')),
    };
    await saveRequestSettings({ fees, maintenance }, user.id);
    await audit(user, 'requests.fees_update', 'Setting', 'documentRequests', { fees: before.fees, maintenance: before.maintenance }, { fees, maintenance });
    return { ok: true, message: `Saved: ${REQUEST_KINDS.map((k) => `${KIND_LABELS[k]} ${naira(fees[k].amount)}`).join(', ')}. Payments already started keep their amount.`, warnings };
  });
}

/** Light checks that catch a key pasted into the wrong box. */
const KEY_RULES: Record<string, [RegExp, string]> = {
  'paystack.secretKey': [/^sk_(test|live)_/, 'A Paystack secret key starts with sk_live_ or sk_test_'],
  'flutterwave.secretKey': [/^FLWSECK/, 'A Flutterwave secret key starts with FLWSECK'],
  'credo.publicKey': [/^[01]PUB/i, 'A Credo public key starts with 1PUB (live) or 0PUB (demo)'],
  'credo.secretKey': [/^[01]PRI/i, 'A Credo secret key starts with 1PRI (live) or 0PRI (demo)'],
  'remita.merchantId': [/^\d{3,20}$/, 'A Remita merchant ID is a number'],
  'remita.serviceTypeId': [/^\d{3,20}$/, 'A Remita service type ID is a number'],
};

/** Saves a gateway: on or off, its keys (secret ones encrypted; blank keeps the saved one) and its charge. */
export async function saveGateway(name: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission('request:gateways');
    if (!isGatewayName(name)) fail('Unknown gateway');
    const s = await getRequestSettings();
    const values = { ...s.gateways[name].values };
    const changed: string[] = [];
    for (const f of GATEWAYS[name].fields) {
      const v = text(fd, f.key);
      if (fd.get(`clear_${f.key}`) === 'on') {
        if (values[f.key]) { delete values[f.key]; changed.push(`${f.label} removed`); }
        continue;
      }
      if (f.secret ? !v : v === (values[f.key] ?? '')) continue; // unchanged; a blank secret keeps the saved one
      if (v.length > 300) fail(`${f.label} is too long`);
      const rule = KEY_RULES[`${name}.${f.key}`];
      if (v && rule && !rule[0].test(v)) fail(rule[1]);
      if (v && f.options && !f.options.some(([o]) => o === v)) fail(`Choose a valid ${f.label.toLowerCase()}`);
      if (v) values[f.key] = f.secret ? seal(v) : v; else delete values[f.key];
      changed.push(f.label);
    }
    const charge: ChargeRule = {
      bearer: fd.get('bearer') === 'university' ? 'university' : 'payer',
      percent: number(text(fd, 'percent'), 'percentage', 20), flat: number(text(fd, 'flat'), 'flat charge', 1_000_000),
      flatWaivedBelow: number(text(fd, 'flatWaivedBelow'), 'amount', 10_000_000), cap: number(text(fd, 'cap'), 'cap', 1_000_000),
    };
    const enabled = fd.get('enabled') === 'on';
    await saveRequestSettings({ [`gateways.${name}`]: { enabled, values }, [`charges.${name}`]: charge }, user.id);
    // Keys never go into the audit log, only which ones changed.
    await audit(user, 'requests.gateway_update', 'Setting', name, { enabled: s.gateways[name].enabled, charge: s.charges[name] }, { enabled, charge, changed });
    const configured = (await gatewayConfig(name)).configured;
    return { ok: true, message: `${gatewayLabel(name)} saved.`, warnings: enabled && !configured ? ['Its keys are missing, so it cannot collect payments yet.'] : undefined };
  });
}

/** Asks the gateway about a reference that does not exist: "not found" means the keys work. */
export async function testGateway(name: GatewayName): Promise<ActionState> {
  return run(async () => {
    await requirePermission('request:gateways');
    if (!isGatewayName(name)) fail('Unknown gateway');
    try {
      await (await getGateway(name)).verify('CPGSREQCONNECTIONTEST', name === 'credo' ? 'connection-test' : undefined);
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      if (!/no record/i.test(e.message)) fail(`${gatewayLabel(name)}: ${e.message} Check the keys and try again.`);
    }
    return { ok: true, message: `${gatewayLabel(name)} answered: the keys work.` };
  });
}
