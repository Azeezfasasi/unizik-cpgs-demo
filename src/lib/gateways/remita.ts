import 'server-only';
import crypto from 'crypto';
import { GatewayError, gatewayFetch, toKobo, type InitInput, type PaymentGateway, type VerifyResult } from './types';

/*
 * Remita (SystemSpecs), used for Treasury Single Account collections. Remita's API reference could
 * not be read automatically when this was written; the calls follow Remita's long-standing
 * "echannelsvc" merchant API as used by existing clients:
 *   - generate RRR: POST /remita/exapp/api/v1/send/api/echannelsvc/merchant/api/paymentinit,
 *     Authorization: remitaConsumerKey=<merchantId>,remitaConsumerToken=sha512(merchantId+serviceTypeId+orderId+amount+apiKey),
 *     amount in naira ("45775.00"); the reply may be wrapped as jsonp(...);
 *   - pay page: /remita/ecomm/finalize.reg?merchantId&hash=sha512(merchantId+rrr+apiKey)&rrr&responseurl
 *     (NOT confirmed against the current docs: test on a Remita demo profile first);
 *   - status: GET …/echannelsvc/{merchantId}/{orderId}/{sha512(orderId+apiKey+merchantId)}/orderstatus.reg,
 *     "00"/"01" paid, "02" failed, "012" abandoned, anything else pending;
 *   - notifications are not signed, so they only trigger a status check.
 * See docs in the payment portal (docs/GATEWAYS.md). A payment only counts once the status check confirms it and the amount matches.
 */
const sha512 = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

/** Remita sometimes wraps JSON as `jsonp ({...})`. */
function parseLoose<T>(text: string): T | null {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try {
    return JSON.parse(text.slice(a, b + 1)) as T;
  } catch {
    return null;
  }
}

export class RemitaGateway implements PaymentGateway {
  readonly name = 'remita';
  private readonly host: string;
  constructor(private readonly merchantId: string, private readonly apiKey: string, private readonly serviceTypeId: string, environment = 'live') {
    this.host = environment === 'demo' ? 'https://demo.remita.net' : 'https://login.remita.net';
  }

  async initialize(p: InitInput) {
    const serviceTypeId = p.serviceTypeId || this.serviceTypeId;
    if (!serviceTypeId) throw new GatewayError('This payment cannot be made through Remita yet. Please contact the CPGS Records Unit.');
    const amount = (p.amount / 100).toFixed(2);
    const token = sha512(this.merchantId + serviceTypeId + p.reference + amount + this.apiKey);
    const res = await gatewayFetch('remita', `${this.host}/remita/exapp/api/v1/send/api/echannelsvc/merchant/api/paymentinit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `remitaConsumerKey=${this.merchantId},remitaConsumerToken=${token}` },
      body: JSON.stringify({ serviceTypeId, amount, orderId: p.reference, payerName: p.name, payerEmail: p.email, payerPhone: p.phone, description: p.description }),
    });
    const body = parseLoose<{ RRR?: string; statuscode?: string; status?: string }>(await res.text());
    const rrr = body?.RRR?.trim();
    if (!res.ok || !rrr) {
      console.error('[remita] RRR not generated', res.status, body?.statuscode, body?.status);
      throw new GatewayError('Remita could not create a payment reference (RRR). Please try again shortly.');
    }
    const q = new URLSearchParams({ merchantId: this.merchantId, hash: sha512(this.merchantId + rrr + this.apiKey), rrr, responseurl: p.callbackUrl });
    return { authorizationUrl: `${this.host}/remita/ecomm/finalize.reg?${q}`, reference: p.reference, gatewayRef: rrr };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const hash = sha512(reference + this.apiKey + this.merchantId);
    const res = await gatewayFetch('remita', `${this.host}/remita/exapp/api/v1/send/api/echannelsvc/${encodeURIComponent(this.merchantId)}/${encodeURIComponent(reference)}/${hash}/orderstatus.reg`, {
      headers: { 'content-type': 'application/json', authorization: `remitaConsumerKey=${this.merchantId},remitaConsumerToken=${hash}` },
    });
    const body = parseLoose<{ status?: string; amount?: number | string; RRR?: string; orderId?: string; paymentDate?: string; transactiontime?: string; message?: string }>(await res.text());
    if (!res.ok || !body) {
      console.error('[remita] status check failed', res.status);
      throw new GatewayError('The payment service could not check this payment. Please try again.');
    }
    if (body.orderId && body.orderId !== reference) return { status: 'pending', raw: body };
    const code = String(body.status ?? '');
    const status: VerifyResult['status'] = code === '00' || code === '01' ? 'success' : code === '02' ? 'failed' : code === '012' ? 'abandoned' : 'pending';
    const when = body.paymentDate ?? body.transactiontime;
    const paidAt = when && !Number.isNaN(Date.parse(when)) ? new Date(when) : undefined;
    return { status, amount: toKobo(body.amount), currency: 'NGN', paidAt, raw: body };
  }

  /** Notifications are not signed: they are only a cue to ask Remita (verify) about the order. */
  async verifyWebhook(rawBody: string) {
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const n = (Array.isArray(body) ? body[0] : body) as { rrr?: string; orderRef?: string; orderId?: string } | undefined;
    const reference = n?.orderId ?? n?.orderRef;
    if (!reference || !/^CPGSREQ[A-Z0-9]+$/.test(reference)) return null;
    return { id: `remita:notification:${n?.rrr ?? reference}`, event: 'notification', reference, relevant: true };
  }
}
