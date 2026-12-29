import 'server-only';
import { requirePermission } from './auth';
import { apiError, v1, type RouteCtx } from './v1';
import type { requestLookupLimiter } from './ratelimit';

type Limiter = typeof requestLookupLimiter;

/** The student's address, passed on by the request site's server (trusted: the call carries its key). */
export const studentIp = (req: Request) => (req.headers.get('x-student-ip') ?? '').trim().slice(0, 64) || 'unknown';

/**
 * A /api/v1/student-requests route: only for the request site's key, with limits counted per
 * student rather than per key.
 */
export function studentRoute(limiter: Limiter, fn: (req: Request, ctx: RouteCtx) => Promise<Response>) {
  return v1(async (req: Request, ctx: RouteCtx) => {
    await requirePermission('request:submit');
    if (!(await limiter.limit(studentIp(req))).success) return apiError(429, 'Too many attempts. Please wait a few minutes and try again.');
    return fn(req, ctx);
  }, { perKeyLimit: false });
}
