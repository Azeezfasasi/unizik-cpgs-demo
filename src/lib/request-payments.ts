import 'server-only';
import { db } from './db';
import { getGateway, canStartWith, GatewayError } from './gateways';
import { fail } from './errors';
import { esc, naira } from './format';
import { sendMail } from './mail';
import { newReference } from './request-ids';
import { gatewayCharge, getRequestSettings } from './request-settings';
import { KIND_LABELS, type RequestKind } from './request-status';
import { DocumentRequest, RequestPayment } from '@/models';
import type { DocumentRequestDoc } from '@/models/DocumentRequest';
import type { RequestPaymentDoc } from '@/models/RequestPayment';

/** Address of the public request site: gateways send students back here, and emails link to it. */
export const requestSiteUrl = () => (process.env.REQUEST_SITE_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
export const trackUrl = (requestNo: string) => `${requestSiteUrl()}/request/${requestNo}`;

/** A pending payment abandoned at the gateway is closed after this long. */
const ABANDON_AFTER_MS = 24 * 3600_000;

export type SettleResult = { payment: RequestPaymentDoc; changed: boolean };
export type SettledBy = 'webhook' | 'callback' | 'requery' | 'staff';

/**
 * Asks the gateway about a payment and records the answer. A payment becomes successful only when
 * the gateway itself confirms it AND the confirmed amount equals what was charged; otherwise it is
 * flagged for a person to check. The status change is one conditional update, so a webhook and a
 * callback arriving together cannot both "win".
 *
 * `recheckPaid` also asks about a payment already recorded as successful, to catch refunds.
 */
export async function settle(reference: string, via: SettledBy, recheckPaid = false): Promise<SettleResult | null> {
  await db();
  const p = await RequestPayment.findOne({ reference }).lean<RequestPaymentDoc>();
  if (!p) return null;
  if (p.status === 'successful') await applyToRequest(p); // finishes the job if an earlier run stopped half way
  if (p.status === 'reversed' || (p.status === 'successful' && !recheckPaid)) return { payment: p, changed: false };

  const r = await (await getGateway(p.gateway)).verify(reference, p.gatewayRef ?? undefined);
  const now = new Date();
  const reload = async () => (await RequestPayment.findById(p._id).lean<RequestPaymentDoc>())!;

  if (p.status === 'successful') {
    if (r.status !== 'reversed') return { payment: p, changed: false };
    await RequestPayment.updateOne({ _id: p._id, status: 'successful' }, { $set: { status: 'reversed', gatewayResponse: r.raw, lastCheckedAt: now } });
    // Not issued yet: it is unpaid again. Already issued: only the payment shows the refund.
    await DocumentRequest.updateOne({ _id: p.request, payment: p._id, status: { $in: ['PAID', 'CONFIRMED'] } }, {
      $set: { status: 'AWAITING_PAYMENT' }, $unset: { payment: 1, paidAt: 1, confirmedBy: 1, confirmedAt: 1 },
      $push: { events: { status: 'AWAITING_PAYMENT', note: `Payment ${reference} was reversed by the gateway` } },
    });
    return { payment: await reload(), changed: true };
  }

  if (r.status === 'success') {
    if (r.amount !== p.total || (r.currency && r.currency !== 'NGN')) {
      const flag = `Amount mismatch: the gateway confirmed ${r.currency ?? ''} ${((r.amount ?? 0) / 100).toFixed(2)}, expected ${naira(p.total)}`;
      await RequestPayment.updateOne({ _id: p._id }, { $set: { flag, gatewayResponse: r.raw, lastCheckedAt: now } });
      console.error('[settle] flagged', p.requestNo, flag);
      return { payment: await reload(), changed: false };
    }
    const won = await RequestPayment.findOneAndUpdate(
      { _id: p._id, status: { $nin: ['successful', 'reversed'] } },
      { $set: { status: 'successful', paidAt: r.paidAt ?? now, verifiedBy: via, gatewayResponse: r.raw, lastCheckedAt: now }, $unset: { flag: 1 } },
      { returnDocument: 'after' },
    ).lean<RequestPaymentDoc>();
    if (won) await applyToRequest(won);
    return { payment: await reload(), changed: !!won };
  }

  const old = now.getTime() - new Date(p.createdAt).getTime() > ABANDON_AFTER_MS;
  const status = r.status === 'failed' ? 'failed' : r.status === 'reversed' ? 'reversed' : r.status === 'abandoned' && old ? 'abandoned' : null;
  await RequestPayment.updateOne({ _id: p._id, status: 'pending' }, { $set: { ...(status ? { status } : {}), gatewayResponse: r.raw, lastCheckedAt: now } });
  return { payment: await reload(), changed: !!status };
}

/** Moves the request to PAID, once. A second successful payment for the same request is flagged for refund. */
async function applyToRequest(p: RequestPaymentDoc) {
  const req = await DocumentRequest.findOneAndUpdate(
    { _id: p.request, status: 'AWAITING_PAYMENT' },
    { $set: { status: 'PAID', payment: p._id, paidAt: p.paidAt ?? new Date() }, $push: { events: { status: 'PAID', note: `${naira(p.total)} confirmed by ${p.gateway} (${p.reference})` } } },
    { returnDocument: 'after' },
  ).lean<DocumentRequestDoc>();
  if (req) {
    await emailPaid(req, p);
    return;
  }
  if (p.flag) return;
  const other = await DocumentRequest.exists({ _id: p.request, payment: { $ne: p._id } });
  if (other) await RequestPayment.updateOne({ _id: p._id }, { $set: { flag: 'Second payment for a request that was already paid: refund due' } });
}

async function emailPaid(req: DocumentRequestDoc, p: RequestPaymentDoc) {
  const res = await sendMail({
    to: [{ email: req.email }],
    subject: `Payment received for request ${req.requestNo}`,
    html: `<p>Dear ${esc(req.otherNames)} ${esc(req.surname)},</p>
<p>Your payment of <b>${naira(p.total)}</b> for a <b>${esc(KIND_LABELS[req.kind as RequestKind].toLowerCase())}</b> has been confirmed, and your request is now with the Records Unit.</p>
<p>Request number: <b>${esc(req.requestNo)}</b><br/>Payment reference: ${esc(p.reference)}</p>
<p>Follow its progress and see your receipt at <a href="${trackUrl(req.requestNo)}">${trackUrl(req.requestNo)}</a>.</p>`,
  });
  if (!res.sent) console.warn('[request] payment email not sent', req.requestNo, res.reason);
}

/** What a document costs now, or why it cannot be requested. */
export async function quote(kind: RequestKind) {
  const s = await getRequestSettings();
  const fee = s.fees[kind];
  const label = KIND_LABELS[kind];
  const no = (reason: string) => ({ available: false as const, reason });
  if (s.maintenance.enabled) return no(s.maintenance.message);
  if (!fee.enabled || !fee.amount) return no(`${label} requests are not open yet. Please contact the CPGS Records Unit.`);
  if (!(await canStartWith(fee.gateway))) return no(`Payment for a ${label.toLowerCase()} is not available at the moment. Please try again later.`);
  const charges = gatewayCharge(fee.amount, s.charges[fee.gateway]);
  return { available: true as const, amount: fee.amount, charges, total: fee.amount + charges, gateway: fee.gateway, serviceTypeId: fee.remitaServiceTypeId };
}

/**
 * Starts a payment attempt and returns the gateway's checkout address, or null when an earlier
 * attempt turns out to have been paid already (so nobody is charged twice).
 */
export async function startPayment(requestId: DocumentRequestDoc['_id']): Promise<string | null> {
  const earlier = await RequestPayment.find({ request: requestId, status: 'pending' }).select('reference').lean();
  for (const e of earlier) await settle(e.reference, 'requery');
  const req = await DocumentRequest.findById(requestId).lean<DocumentRequestDoc>();
  if (!req) fail('Request not found');
  if (req.status !== 'AWAITING_PAYMENT') return null;
  // A payment the gateway confirmed with the wrong amount needs a person, not another payment.
  if (await RequestPayment.exists({ request: requestId, status: 'pending', flag: { $exists: true } })) {
    fail('An earlier payment for this request needs to be checked by the Records Unit. Please contact them with your request number before paying again.');
  }

  const q = await quote(req.kind as RequestKind);
  if (!q.available) fail(q.reason);
  const p = await RequestPayment.create({
    reference: newReference(), gateway: q.gateway, request: req._id, requestNo: req.requestNo, kind: req.kind,
    matricNo: req.matricNo, surname: req.surname, otherNames: req.otherNames, email: req.email, phone: req.phone,
    faculty: req.faculty, facultyName: req.facultyName, department: req.department, departmentName: req.departmentName,
    programmeName: req.programmeName, sessionLabel: req.sessionLabel,
    amount: q.amount, charges: q.charges, total: q.total,
  });
  try {
    const init = await (await getGateway(p.gateway)).initialize({
      reference: p.reference, amount: p.total, email: req.email, name: `${req.surname}, ${req.otherNames}`, phone: req.phone,
      description: `${KIND_LABELS[req.kind as RequestKind]} · ${req.requestNo}`,
      // Our own reference in the return address, whatever the gateway adds to it.
      callbackUrl: `${requestSiteUrl()}/payment/callback?ref=${p.reference}`,
      metadata: { requestNo: req.requestNo, matricNo: req.matricNo, document: req.kind },
      serviceTypeId: q.serviceTypeId,
    });
    if (init.gatewayRef) await RequestPayment.updateOne({ _id: p._id }, { $set: { gatewayRef: init.gatewayRef } });
    return init.authorizationUrl;
  } catch (e) {
    await RequestPayment.updateOne({ _id: p._id }, { $set: { status: 'failed', flag: 'The gateway could not start this payment' } });
    if (e instanceof GatewayError) fail(e.message);
    throw e;
  }
}
