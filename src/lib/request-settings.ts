import 'server-only';
import { db } from './db';
import Setting from '@/models/Setting';
import type { GatewayName } from './gateways/catalog';
import type { RequestKind } from './request-status';

/** How the gateway charge is worked out and who bears it (amounts in naira, rate in percent). */
export type ChargeRule = {
  /** 'payer': added on top so the College receives the full fee; 'university': not added. */
  bearer: 'payer' | 'university';
  percent: number;
  flat: number;
  /** The flat part is waived below this amount. */
  flatWaivedBelow: number;
  /** Most the charge can be; 0 = no limit. */
  cap: number;
};

export type GatewaySettings = {
  enabled: boolean;
  /** Field values by key; secret ones are sealed (see secret-box.ts). */
  values: Record<string, string>;
};

export type DocumentFee = {
  /** Students can request this document. */
  enabled: boolean;
  /** Fee in kobo; 0 = not set yet, so it cannot be requested. */
  amount: number;
  gateway: GatewayName;
  /** Remita revenue head, if this document has its own. */
  remitaServiceTypeId?: string;
};

export type RequestSettings = {
  fees: Record<RequestKind, DocumentFee>;
  charges: Record<GatewayName, ChargeRule>;
  gateways: Record<GatewayName, GatewaySettings>;
  /** Pauses new requests and payments; tracking, webhooks and re-checks keep working. */
  maintenance: { enabled: boolean; message: string };
};

const NO_CHARGE: ChargeRule = { bearer: 'payer', percent: 0, flat: 0, flatWaivedBelow: 0, cap: 0 };

/** Fees start unset on purpose: nothing can be requested until the Records Unit enters them. */
export const DEFAULT_REQUEST_SETTINGS: RequestSettings = {
  fees: {
    STATEMENT_OF_RESULT: { enabled: true, amount: 0, gateway: 'paystack' },
    TRANSCRIPT: { enabled: true, amount: 0, gateway: 'paystack' },
  },
  charges: {
    paystack: { bearer: 'payer', percent: 1.5, flat: 100, flatWaivedBelow: 2500, cap: 2000 },
    flutterwave: { bearer: 'payer', percent: 1.4, flat: 0, flatWaivedBelow: 0, cap: 2000 },
    credo: NO_CHARGE,
    remita: NO_CHARGE,
  },
  gateways: {
    paystack: { enabled: true, values: {} },
    flutterwave: { enabled: false, values: {} },
    credo: { enabled: false, values: {} },
    remita: { enabled: false, values: {} },
  },
  maintenance: { enabled: false, message: 'Online requests are paused for maintenance. Please try again later.' },
};

export const REQUEST_SETTINGS_KEY = 'documentRequests';

export async function getRequestSettings(): Promise<RequestSettings> {
  await db();
  const s = await Setting.findById(REQUEST_SETTINGS_KEY).lean();
  const v = (s?.value && typeof s.value === 'object' ? s.value : {}) as Partial<RequestSettings>;
  const d = DEFAULT_REQUEST_SETTINGS;
  return {
    fees: { ...d.fees, ...v.fees },
    charges: { ...d.charges, ...v.charges },
    gateways: { ...d.gateways, ...v.gateways },
    maintenance: { ...d.maintenance, ...v.maintenance },
  };
}

/** Saves single entries by path (e.g. "gateways.paystack"), so two people saving different cards do not undo each other. */
export async function saveRequestSettings(patch: Record<string, unknown>, userId: string) {
  await db();
  // The document must hold an object before paths inside `value` can be set.
  await Setting.updateOne({ _id: REQUEST_SETTINGS_KEY }, { $setOnInsert: { value: { version: 1 } } }, { upsert: true });
  await Setting.updateOne({ _id: REQUEST_SETTINGS_KEY },
    { $set: { ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [`value.${k}`, v])), updatedBy: userId } });
}

/**
 * The charge (kobo) to add so that, after the gateway takes its fee from the total, the full
 * amount is left. Zero when the University bears it.
 */
export function gatewayCharge(amount: number, rule: ChargeRule) {
  if (rule.bearer !== 'payer' || amount <= 0) return 0;
  const pct = rule.percent / 100, cap = rule.cap ? rule.cap * 100 : Infinity, waived = rule.flatWaivedBelow * 100;
  const feeOn = (total: number) => Math.min(cap, Math.ceil(total * pct + (total >= waived ? rule.flat * 100 : 0)));
  // total - fee(total) >= amount; the flat part depends on the total, so settle in a few steps.
  let total = amount;
  for (let i = 0; i < 4; i++) {
    const flat = total >= waived ? rule.flat * 100 : 0;
    const next = Math.ceil((amount + flat) / (1 - pct));
    total = feeOn(next) >= cap ? amount + cap : next;
  }
  while (total - feeOn(total) < amount) total++;
  return total - amount;
}
