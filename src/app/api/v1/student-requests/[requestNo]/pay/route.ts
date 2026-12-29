import { studentRoute } from '@/lib/request-api';
import { requestSubmitLimiter } from '@/lib/ratelimit';
import { startPayment } from '@/lib/request-payments';
import { requestByNo } from '@/lib/requests';
import { json, param } from '@/lib/v1';

/** POST: pay for an unpaid request. checkoutUrl is null when it turns out to be paid already. */
export const POST = studentRoute(requestSubmitLimiter, async (_req, ctx) => {
  const r = await requestByNo(await param(ctx, 'requestNo'));
  return json({ data: { requestNo: r.requestNo, checkoutUrl: await startPayment(r._id) } });
});
