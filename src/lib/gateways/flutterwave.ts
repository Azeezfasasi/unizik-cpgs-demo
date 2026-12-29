import 'server-only';
import crypto from 'crypto';
import { GatewayError, gatewayFetch, toKobo, type GatewayTxn, type InitInput, type PaymentGateway, type VerifyResult } from './types';

const API = 'https://api.flutterwave.com/v3';

type Resp<T> = { status: string; message: string; data: T; meta?: { page_info?: { total_pages?: number } } };
type Txn = { id: number | string; tx_ref: string; status: string; amount: number; charged_amount?: number; currency: string; created_at?: string };

const toStatus = (s: string): VerifyResult['status'] =>
  s === 'successful' ? 'success' : s === 'failed' ? 'failed' : s === 'cancelled' ? 'abandoned' : 'pending';

/**
 * Flutterwave (API v3, hosted checkout "Flutterwave Standard"). Amounts are in naira, not kobo.
 * Webhooks carry the secret hash set in the Flutterwave dashboard in the `verif-hash` header.
 */
export class FlutterwaveGateway implements PaymentGateway {
  readonly name = 'flutterwave';
  constructor(private readonly secretKey: string, private readonly webhookHash?: string) {}

  private async call<T>(path: string, init?: RequestInit): Promise<Resp<T>> {
    const res = await gatewayFetch('flutterwave', `${API}${path}`, {
      ...init, headers: { authorization: `Bearer ${this.secretKey}`, 'content-type': 'application/json', ...init?.headers },
    });
    const body = (await res.json().catch(() => null)) as Resp<T> | null;
    if (!res.ok || body?.status !== 'success') {
      console.error('[flutterwave] error', res.status, path.split('?')[0], body?.message);
      throw new GatewayError(res.status === 404 ? 'The payment service has no record of this transaction yet.' : 'The payment service could not start or check this payment. Please try again.');
    }
    return body;
  }

  async initialize(p: InitInput) {
    const { data } = await this.call<{ link: string }>('/payments', {
      method: 'POST',
      body: JSON.stringify({
        tx_ref: p.reference, amount: p.amount / 100, currency: 'NGN', redirect_url: p.callbackUrl,
        customer: { email: p.email, name: p.name, phone_number: p.phone },
        customizations: { title: 'UNIZIK CPGS', description: p.description },
        meta: p.metadata,
      }),
    });
    return { authorizationUrl: data.link, reference: p.reference };
  }

  async verify(reference: string): Promise<VerifyResult> {
    let data: Txn;
    try {
      ({ data } = await this.call<Txn>(`/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`));
    } catch (e) {
      // No transaction yet: the student has not paid (or left the checkout).
      if (e instanceof GatewayError && /no record/.test(e.message)) return { status: 'pending', raw: { note: 'No transaction yet' } };
      throw e;
    }
    if (data.tx_ref !== reference) return { status: 'pending', raw: data };
    // `amount` is what the payment was for; `charged_amount` can include fees the customer bore.
    return { status: toStatus(data.status), amount: toKobo(data.amount), currency: data.currency, paidAt: data.created_at ? new Date(data.created_at) : undefined, raw: data };
  }

  /** The dashboard's secret hash, sent unchanged in `verif-hash` (not an HMAC). */
  async verifyWebhook(rawBody: string, headers: Headers) {
    if (!this.webhookHash) return null;
    const a = Buffer.from(headers.get('verif-hash') ?? ''), b = Buffer.from(this.webhookHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const body = JSON.parse(rawBody) as { event?: string; data?: { id?: number | string; tx_ref?: string; status?: string } };
    const event = body.event ?? 'unknown';
    return {
      id: `flutterwave:${event}:${body.data?.id ?? body.data?.tx_ref}:${body.data?.status ?? ''}`,
      event, reference: body.data?.tx_ref, relevant: event === 'charge.completed',
    };
  }

  /** GET /transactions?from=YYYY-MM-DD&to=YYYY-MM-DD&page=n; refuses more than 50 pages. */
  async listTransactions(from: Date, to: Date): Promise<GatewayTxn[]> {
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const out: GatewayTxn[] = [];
    for (let page = 1; page <= 50; page++) {
      const body = await this.call<Txn[]>(`/transactions?${new URLSearchParams({ from: day(from), to: day(to), page: String(page) })}`);
      for (const t of body.data) {
        const created = t.created_at ? new Date(t.created_at) : undefined;
        if (created && (created < from || created > to)) continue;
        out.push({ reference: t.tx_ref, status: toStatus(t.status), amount: toKobo(t.amount) ?? 0, currency: t.currency, createdAt: created, paidAt: t.status === 'successful' ? created : undefined });
      }
      if (page >= (body.meta?.page_info?.total_pages ?? 1)) return out;
    }
    throw new GatewayError('Flutterwave has too many transactions in this period. Choose a shorter date range.');
  }
}
