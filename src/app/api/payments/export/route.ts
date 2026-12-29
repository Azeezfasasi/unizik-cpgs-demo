import * as XLSX from 'xlsx';
import { db } from '@/lib/db';
import { requirePermission } from '@/lib/auth';
import { handle } from '@/lib/api';
import { audit } from '@/lib/audit';
import { lagosStamp, toCsv, type Cell } from '@/lib/export';
import { paymentFilter, type ListParams } from '@/lib/requests';
import { KIND_LABELS, type RequestKind } from '@/lib/request-status';
import { RequestPayment } from '@/models';
import type { RequestPaymentDoc } from '@/models/RequestPayment';

export const maxDuration = 60;
const MAX_ROWS = 20_000;

const HEADER = ['Request No', 'Reference', 'Status', 'Note', 'Matric No', 'Surname', 'Other Names', 'Email', 'Phone', 'Document',
  'Programme', 'Department', 'Faculty', 'Session', 'Fee (NGN)', 'Charges (NGN)', 'Total (NGN)', 'Gateway', 'Confirmed by', 'Started', 'Paid'];
const row = (p: RequestPaymentDoc): Cell[] => [
  p.requestNo, p.reference, p.status, p.flag, p.matricNo, p.surname, p.otherNames, p.email, p.phone, KIND_LABELS[p.kind as RequestKind],
  p.programmeName, p.departmentName, p.facultyName, p.sessionLabel, p.amount / 100, p.charges / 100, p.total / 100, p.gateway, p.verifiedBy,
  lagosStamp(p.createdAt), lagosStamp(p.paidAt),
];

/** The payments list, with the same filters and dates as the screen, as Excel or CSV. Audited. */
export const GET = handle(async (req: Request) => {
  const user = await requirePermission('payment:export');
  const { format, ...params } = Object.fromEntries(new URL(req.url).searchParams);
  await db();
  const filter = paymentFilter(params as ListParams);
  const count = await RequestPayment.countDocuments(filter);
  if (count > MAX_ROWS) {
    return new Response(`${count.toLocaleString()} payments match, but an export holds at most ${MAX_ROWS.toLocaleString()}. Go back and choose a shorter date range.`, { status: 422 });
  }
  const payments = await RequestPayment.find(filter).sort({ paidAt: -1, createdAt: -1 }).select('-gatewayResponse').lean<RequestPaymentDoc[]>();
  await audit(user, 'payments.export', 'RequestPayment', undefined, undefined, { format: format === 'csv' ? 'csv' : 'xlsx', count, filters: params });

  const rows = [HEADER, ...payments.map(row)];
  const period = [params.from, params.to].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')).join('_to_') || lagosStamp(new Date()).slice(0, 10);
  const respond = (body: BodyInit, type: string, ext: string) => new Response(body, {
    headers: { 'content-type': type, 'content-disposition': `attachment; filename="cpgs-payments-${period}.${ext}"`, 'cache-control': 'private, no-store' },
  });
  if (format === 'csv') return respond(toCsv(rows), 'text/csv; charset=utf-8', 'csv');

  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [17, 25, 11, 20, 14, 18, 24, 28, 16, 20, 28, 24, 28, 11, 12, 13, 12, 11, 12, 17, 17].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Payments');
  return respond(new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx');
});
