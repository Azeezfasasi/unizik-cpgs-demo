import 'server-only';
import crypto from 'crypto';
import { GatewayError, type GatewayTxn, type InitInput, type PaymentGateway, type VerifyResult } from './types';

const API = 'https://api.paystack.co';

type PaystackResponse<T> = { status: boolean; message: string; data: T };

const toStatus = (s: string): VerifyResult['status'] =>
  s === 'success' ? 'success' : s === 'failed' ? 'failed' : s === 'abandoned' ? 'abandoned' : s === 'reversed' ? 'reversed' : 'pending';

/** Paystack (https://paystack.com/docs/api). The secret key never leaves the server. */
export class PaystackGateway implements PaymentGateway {
  readonly name = 'paystack';
  constructor(private readonly secretKey: string) {}

  private async call<T>(path: string, init?: RequestInit): Promise<PaystackResponse<T>> {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${this.secretKey}`, 'content-type': 'application/json', ...init?.headers },
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      console.error('[paystack] unreachable', path, e);
      throw new GatewayError('The payment service could not be reached. Please try again in a moment.');
    }
    const body = (await res.json().catch(() => null)) as PaystackResponse<T> | null;
    if (!res.ok || !body?.status) {
      console.error('[paystack] error', res.status, path, body?.message);
      // Paystack answers an unknown reference with 400, not 404.
      const unknown = res.status === 404 || (res.status === 400 && /reference not found/i.test(body?.message ?? ''));
      throw new GatewayError(unknown ? 'The payment service has no record of this transaction yet.' : 'The payment service could not start or check this payment. Please try again.');
    }
    return body;
  }

  async initialize(p: InitInput) {
    const { data } = await this.call<{ authorization_url: string; reference: string }>('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({ email: p.email, amount: p.amount, currency: 'NGN', reference: p.reference, callback_url: p.callbackUrl, metadata: p.metadata }),
    });
    return { authorizationUrl: data.authorization_url, reference: data.reference };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const { data } = await this.call<{ status: string; amount: number; currency: string; paid_at?: string; gateway_response?: string }>(
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
    return { status: toStatus(data.status), amount: data.amount, currency: data.currency, paidAt: data.paid_at ? new Date(data.paid_at) : undefined, raw: data };
  }

  /** Paystack's list of transactions, 100 per page; refuses ranges with more than 5,000. */
  async listTransactions(from: Date, to: Date): Promise<GatewayTxn[]> {
    type Row = { reference: string; status: string; amount: number; currency: string; paid_at?: string | null; created_at?: string };
    const out: GatewayTxn[] = [];
    for (let page = 1; page <= 50; page++) {
      const q = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), perPage: '100', page: String(page) });
      const body = await this.call<Row[]>(`/transaction?${q}`) as PaystackResponse<Row[]> & { meta?: { pageCount?: number } };
      for (const t of body.data) {
        out.push({ reference: t.reference, status: toStatus(t.status), amount: t.amount, currency: t.currency,
          paidAt: t.paid_at ? new Date(t.paid_at) : undefined, createdAt: t.created_at ? new Date(t.created_at) : undefined });
      }
      if (page >= (body.meta?.pageCount ?? 1) || body.data.length < 100) return out;
    }
    throw new GatewayError('Paystack has more than 5,000 transactions in this period. Choose a shorter date range.');
  }

  /** Paystack signs each webhook with HMAC-SHA512 of the raw body using the secret key (x-paystack-signature). */
  async verifyWebhook(rawBody: string, headers: Headers) {
    const sig = headers.get('x-paystack-signature') ?? '';
    const expected = crypto.createHmac('sha512', this.secretKey).update(rawBody).digest('hex');
    const a = Buffer.from(sig, 'utf8'), b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const body = JSON.parse(rawBody) as { event: string; data?: { id?: number | string; reference?: string } };
    return {
      id: `paystack:${body.event}:${body.data?.id ?? body.data?.reference}`, event: body.event, reference: body.data?.reference,
      relevant: ['charge.success', 'charge.failed', 'refund.processed'].includes(body.event),
    };
  }
}
