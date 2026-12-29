import { audit } from '@/lib/audit';
import { studentIp, studentRoute } from '@/lib/request-api';
import { requestLookupLimiter } from '@/lib/ratelimit';
import { lookupStudent } from '@/lib/requests';
import { json, readJson } from '@/lib/v1';

/** POST { matricNo }: the student's name and programmes. A POST so the number stays out of address logs. */
export const POST = studentRoute(requestLookupLimiter, async (req) => {
  const { matricNo } = await readJson(req);
  const data = await lookupStudent(matricNo);
  await audit(null, 'request.lookup', 'Student', undefined, undefined, { matricNo: data.matricNo, studentIp: studentIp(req) });
  return json({ data });
});
