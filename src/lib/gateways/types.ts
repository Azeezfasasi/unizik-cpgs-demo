export type InitInput = {
  reference: string;
  /** Kobo. */
  amount: number;
  email: string;
  name: string;
  phone: string;
  /** e.g. "School fees 2026/2027 · UNZ-26-8F3K9Q2M" */
  description: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
  /** Remita revenue head for this document type, if it has its own. */
  serviceTypeId?: string;
};

export type InitResult = {
  authorizationUrl: string;
  reference: string;
  /** The gateway's own id when it differs from ours (Credo's transRef, Remita's RRR). */
  gatewayRef?: string;
};

export type VerifyResult = {
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'reversed';
  /** Kobo, as confirmed by the gateway. */
  amount?: number;
  currency?: string;
  paidAt?: Date;
  raw: unknown;
};

export type GatewayWebhookEvent = {
  id: string;
  event: string;
  reference?: string;
  /** The event may change a payment's status, so the payment is checked with the gateway. */
  relevant: boolean;
};

/** One transaction as the gateway's own records show it (for reconciliation). */
export type GatewayTxn = {
  reference: string;
  status: VerifyResult['status'];
  /** Kobo. */
  amount: number;
  currency?: string;
  paidAt?: Date;
  createdAt?: Date;
};

/** One payment provider behind a single interface; each document type names the one it uses. */
export interface PaymentGateway {
  readonly name: string;
  initialize(p: InitInput): Promise<InitResult>;
  /** Asks the gateway about a payment: our reference, and its own id when it has one. */
  verify(reference: string, gatewayRef?: string): Promise<VerifyResult>;
  /** The event when the request is a genuine webhook from the gateway (signature checked), else null. */
  verifyWebhook(rawBody: string, headers: Headers): Promise<GatewayWebhookEvent | null>;
  /** Every transaction started between the two dates (only gateways that offer such a list). */
  listTransactions?(from: Date, to: Date): Promise<GatewayTxn[]>;
}

/** A gateway problem whose message is safe to show to the student. */
export class GatewayError extends Error {}

/** Naira with kobo → kobo, rounded (gateways that answer in major units). */
export const toKobo = (naira: unknown) => {
  const n = Number(naira);
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
};

/** Fetch with a timeout and a friendly error when the gateway cannot be reached. */
export async function gatewayFetch(name: string, url: string, init: RequestInit = {}) {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    console.error(`[${name}] unreachable`, url.replace(/\/\/([^/]+)\/.*/, '//$1/…'), e);
    throw new GatewayError('The payment service could not be reached. Please try again in a moment.');
  }
}
