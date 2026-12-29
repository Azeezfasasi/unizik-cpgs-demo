import { studentRoute } from '@/lib/request-api';
import { requestReadLimiter } from '@/lib/ratelimit';
import { publicRequest, requestByNo } from '@/lib/requests';
import { json, param } from '@/lib/v1';

/** GET: progress and payment of one request. The request number is random, so knowing it is the key. */
export const GET = studentRoute(requestReadLimiter, async (_req, ctx) =>
  json({ data: await publicRequest(await requestByNo(await param(ctx, 'requestNo'))) }));
