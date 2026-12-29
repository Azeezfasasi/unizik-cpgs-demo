import { missing } from '@/lib/errors';
import { studentRoute } from '@/lib/request-api';
import { requestReadLimiter } from '@/lib/ratelimit';
import { settle } from '@/lib/request-payments';
import { json, readJson } from '@/lib/v1';

/** POST { reference }: asks the gateway about a payment, after checkout or when the student re-checks. */
export const POST = studentRoute(requestReadLimiter, async (req) => {
  const reference = String((await readJson(req)).reference ?? '');
  const res = /^CPGSREQ[A-F0-9]{16}$/.test(reference) ? await settle(reference, 'callback') : null;
  if (!res) missing('No payment was found for this reference.');
  return json({ data: { requestNo: res.payment.requestNo, status: res.payment.status } });
});
