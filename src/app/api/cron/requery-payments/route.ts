import type { QueryFilter } from 'mongoose';
import { cronAuthorized } from '@/lib/cron';
import { db } from '@/lib/db';
import { settle } from '@/lib/request-payments';
import { RequestPayment } from '@/models';
import type { RequestPaymentDoc } from '@/models/RequestPayment';

export const maxDuration = 60;

const BUDGET_MS = 25_000;
const BATCH = 5;

/**
 * Re-checks pending payments with the gateway: started more than 10 minutes and less than 3 days
 * ago, not checked in the last 5 minutes. Catches students who were debited but whose return or
 * webhook never arrived. Runs daily on Vercel; call it every 15 minutes from an external scheduler
 * for quicker confirmation.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  const started = Date.now();
  await db();
  const query: QueryFilter<RequestPaymentDoc> = {
    status: 'pending',
    createdAt: { $lte: new Date(started - 10 * 60_000), $gte: new Date(started - 3 * 24 * 3600_000) },
    $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lte: new Date(started - 5 * 60_000) } }],
  };
  const due = await RequestPayment.find(query).sort({ createdAt: 1 }).limit(50).select('reference').lean();
  const result = { checked: 0, confirmed: 0, closed: 0, errors: 0, remaining: 0 };
  for (let i = 0; i < due.length && Date.now() - started < BUDGET_MS - 5000; i += BATCH) {
    await Promise.all(due.slice(i, i + BATCH).map(async (p) => {
      try {
        const r = await settle(p.reference, 'requery');
        result.checked++;
        if (r?.changed) result[r.payment.status === 'successful' ? 'confirmed' : 'closed']++;
      } catch (e) {
        result.errors++;
        console.error('[cron requery]', p.reference, e);
      }
    }));
  }
  result.remaining = await RequestPayment.countDocuments(query);
  return Response.json({ ok: true, ...result });
}
