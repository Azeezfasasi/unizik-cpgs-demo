import 'server-only';
import crypto from 'crypto';
import { GatewayError, gatewayFetch, toKobo, type InitInput, type PaymentGateway, type VerifyResult } from './types';

/*
 * Credo (eTranzact). Credo's documentation site could not be read when this was written; the
 * details follow a client library tested against Credo's demo environment (zowesoft/laravel-credo):
 *   - demo keys start 0PUB/0PRI (api.credodemo.com), live keys 1PUB/1PRI (api.credocentral.com);
 *   - initialize: POST /transaction/initialize, Authorization: <public key>, amount in kobo;
 *   - verify: GET /transaction/{credo transRef}/verify, Authorization: <secret key>; amounts in naira,
 *     status 0 = successful;
 *   - webhook header X-Credo-Signature = sha512(secret key + businessCode).
 * Confirm with a demo payment before going live (see docs/GATEWAYS.md). Whatever the webhook or the
 * redirect says, a payment only counts once verify() confirms it and the amount matches.
 */
type Resp<T> = { status: number; message?: string; data: T };
type Txn = { transRef: string; businessRef: string; transAmount: number; debitedAmount?: number; currencyCode?: string; status: number; transactionDate?: string };

export class CredoGateway implements PaymentGateway {
  readonly name = 'credo';
  private readonly base: string;
  constructor(private readonly publicKey: string, private readonly secretKey: string) {
    this.base = /^0/.test(publicKey) ? 'https://api.credodemo.com' : 'https://api.credocentral.com';
  }

  private async call<T>(path: string, key: string, init?: RequestInit): Promise<Resp<T>> {
    const res = await gatewayFetch('credo', `${this.base}${path}`, {
      ...init, headers: { authorization: key, 'content-type': 'application/json', accept: 'application/json', ...init?.headers },
    });
    const body = (await res.json().catch(() => null)) as Resp<T> | null;
    if (!res.ok || body?.status !== 200 || !body.data || typeof body.data !== 'object') {
      console.error('[credo] error', res.status, path.replace(/\/transaction\/[^/]+\//, '/transaction/…/'), body?.message);
      throw new GatewayError(res.status === 404 ? 'The payment service has no record of this transaction yet.' : 'The payment service could not start or check this payment. Please try again.');
    }
    return body;
  }

  async initialize(p: InitInput) {
    const [last, first] = p.name.includes(',') ? p.name.split(',').map((s) => s.trim()) : [p.name, p.name];
    const { data } = await this.call<{ authorizationUrl: string; reference?: string; credoReference: string }>('/transaction/initialize', this.publicKey, {
      method: 'POST',
      body: JSON.stringify({
        amount: p.amount, currency: 'NGN', email: p.email, reference: p.reference, callbackUrl: p.callbackUrl,
        // 1: the University bears Credo's fee (any charge to the student is already in the amount).
        bearer: 1,
        customerFirstName: first, customerLastName: last, customerPhoneNumber: p.phone, narration: p.description,
        metadata: { customFields: Object.entries(p.metadata ?? {}).map(([k, v]) => ({ display_name: k, variable_name: k, value: String(v) })) },
      }),
    });
    if (!data.authorizationUrl || !data.credoReference) throw new GatewayError('The payment service could not start this payment. Please try again.');
    return { authorizationUrl: data.authorizationUrl, reference: p.reference, gatewayRef: data.credoReference };
  }

  async verify(reference: string, gatewayRef?: string): Promise<VerifyResult> {
    if (!gatewayRef) return { status: 'pending', raw: { note: 'Credo reference not recorded' } };
    let data: Txn;
    try {
      ({ data } = await this.call<Txn>(`/transaction/${encodeURIComponent(gatewayRef)}/verify`, this.secretKey));
    } catch (e) {
      if (e instanceof GatewayError && /no record/.test(e.message)) return { status: 'pending', raw: { note: 'No transaction yet' } };
      throw e;
    }
    // The record must be the one this payment started.
    if (data.businessRef && data.businessRef !== reference) return { status: 'pending', raw: data };
    const status: VerifyResult['status'] = Number(data.status) === 0 ? 'success' : 'pending';
    return { status, amount: toKobo(data.transAmount), currency: data.currencyCode ?? 'NGN', paidAt: data.transactionDate ? new Date(data.transactionDate) : undefined, raw: data };
  }

  async verifyWebhook(rawBody: string, headers: Headers) {
    let body: { event?: string; data?: { businessCode?: string; businessRef?: string; transRef?: string } };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const code = body.data?.businessCode;
    if (!code) return null;
    const expected = crypto.createHash('sha512').update(this.secretKey + code).digest('hex');
    const a = Buffer.from((headers.get('x-credo-signature') ?? '').trim().toLowerCase()), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const event = body.event ?? 'unknown';
    return {
      id: `credo:${event}:${body.data?.transRef ?? body.data?.businessRef}`, event, reference: body.data?.businessRef,
      relevant: event === 'transaction.successful' || event === 'transaction.failed',
    };
  }
}
