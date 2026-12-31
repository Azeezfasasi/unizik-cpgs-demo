import { naira } from '@/lib/format';
import { audit } from '@/lib/audit';
import { UserError } from '@/lib/errors';
import { GatewayError } from '@/lib/gateways';
import { studentIp, studentRoute } from '@/lib/request-api';
import { requestReadLimiter, requestSubmitLimiter } from '@/lib/ratelimit';
import { quote, startPayment } from '@/lib/request-payments';
import { KIND_LABELS, REQUEST_KINDS } from '@/lib/request-status';
import { createRequest } from '@/lib/requests';
import { json, readJson } from '@/lib/v1';

/** GET: the documents students can request and what each costs. */
export const GET = studentRoute(requestReadLimiter, async () => {
  const data = await Promise.all(REQUEST_KINDS.map(async (kind) => {
    const q = await quote(kind);
    return q.available
      ? { kind, label: KIND_LABELS[kind], available: true, amount: naira(q.amount), charges: q.charges ? naira(q.charges) : null, total: naira(q.total) }
      : { kind, label: KIND_LABELS[kind], available: false, reason: q.reason };
  }));
  return json({ data });
});

/**
 * POST: records a request and starts its payment. Returns { requestNo, checkoutUrl }. The Records
 * Unit sees the request only once the payment is confirmed.
 */
export const POST = studentRoute(requestSubmitLimiter, async (req) => {
  const r = await createRequest(await readJson(req));
  await audit(null, 'request.create', 'DocumentRequest', r._id.toString(), undefined, { requestNo: r.requestNo, matricNo: r.matricNo, kind: r.kind, studentIp: studentIp(req) });
  try {
    return json({ data: { requestNo: r.requestNo, checkoutUrl: await startPayment(r._id) } }, 201);
  } catch (e) {
    // The request is saved: let the student retry the payment from its page instead of starting again.
    if (e instanceof UserError || e instanceof GatewayError) return json({ data: { requestNo: r.requestNo, checkoutUrl: null, paymentError: e.message } }, 201);
    throw e;
  }
});
