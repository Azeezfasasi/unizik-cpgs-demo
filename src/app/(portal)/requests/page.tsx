import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { db } from '@/lib/db';
import { requirePage } from '@/lib/auth';
import { daysSince, fullName } from '@/lib/format';
import { lagosStamp } from '@/lib/export';
import { requestFilter, SUBMITTED_STATUSES, type ListParams } from '@/lib/requests';
import { KIND_LABELS, OPEN_STATUSES, REQUEST_KINDS, REQUEST_STATUS_LABELS, type RequestKind, type RequestStatus } from '@/lib/request-status';
import { DocumentRequest } from '@/models';
import type { DocumentRequestDoc } from '@/models/DocumentRequest';
import { Card, EmptyState, PageHeader, PageSkeleton, Pagination, StatCard } from '@/components/ui';
import { RequestBadge } from '@/components/request-badges';

export const metadata: Metadata = { title: 'Document requests' };
const PER_PAGE = 25;

export default function RequestsPage(props: PageProps<'/requests'>) {
  return <Suspense fallback={<PageSkeleton />}><Requests {...props} /></Suspense>;
}

async function Requests({ searchParams }: PageProps<'/requests'>) {
  await requirePage('request:read');
  const sp = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === 'string' && v)) as ListParams;
  await db();
  const statuses = SUBMITTED_STATUSES.includes(sp.status as RequestStatus) ? [sp.status as RequestStatus] : sp.status === 'all' ? SUBMITTED_STATUSES : OPEN_STATUSES;
  const filter = requestFilter(sp, statuses);
  const page = Math.max(1, parseInt(sp.page ?? '1') || 1);
  const [rows, total, byStatus] = await Promise.all([
    // Waiting requests: longest waiting first. Anything else: newest first.
    DocumentRequest.find(filter).sort({ paidAt: sp.status ? -1 : 1 }).skip((page - 1) * PER_PAGE).limit(PER_PAGE).lean<DocumentRequestDoc[]>(),
    DocumentRequest.countDocuments(filter),
    DocumentRequest.aggregate<{ _id: RequestStatus; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const n = (s: RequestStatus) => byStatus.find((b) => b._id === s)?.n ?? 0;

  return (
    <>
      <PageHeader title="Document requests"
        description="Statements of result and transcripts requested by students on the request site. A request appears here once its payment has been confirmed by the gateway." />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label="To confirm" value={n('PAID')} href="/requests?status=PAID" hint="Paid, not checked yet" />
        <StatCard label="To issue" value={n('CONFIRMED')} href="/requests?status=CONFIRMED" hint="Payment confirmed" />
        <StatCard label="To send" value={n('ISSUED')} href="/requests?status=ISSUED" tone={n('ISSUED') ? 'danger' : 'brand'} hint="Issued, not sent" />
        <StatCard label="Sent" value={n('SENT')} href="/requests?status=SENT" tone="accent" />
      </div>
      <Card className="mb-6">
        <form className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1.2fr_1.2fr_1fr_1fr_auto]">
          <div><label className="label" htmlFor="q">Search</label><input id="q" name="q" defaultValue={sp.q} placeholder="Request, matric number, name or email" className="input" /></div>
          <div><label className="label" htmlFor="status">Status</label>
            <select id="status" name="status" defaultValue={sp.status ?? ''} className="input">
              <option value="">Needs action</option><option value="all">All</option>
              {SUBMITTED_STATUSES.map((s) => <option key={s} value={s}>{REQUEST_STATUS_LABELS[s]}</option>)}
            </select></div>
          <div><label className="label" htmlFor="kind">Document</label>
            <select id="kind" name="kind" defaultValue={sp.kind ?? ''} className="input">
              <option value="">Any</option>{REQUEST_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select></div>
          <div><label className="label" htmlFor="from">Paid from</label><input id="from" name="from" type="date" defaultValue={sp.from} className="input" /></div>
          <div><label className="label" htmlFor="to">Paid to</label><input id="to" name="to" type="date" defaultValue={sp.to} className="input" /></div>
          <div className="self-end"><button className="btn-primary w-full">Apply</button></div>
        </form>
      </Card>
      <Card title={`${total.toLocaleString()} request${total === 1 ? '' : 's'}`} bodyClass="p-0">
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Request</th><th>Student</th><th>Document</th><th>Department</th><th>Paid</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id.toString()}>
                    <td className="whitespace-nowrap"><Link className="link font-mono text-xs" href={`/requests/${r._id}`}>{r.requestNo}</Link></td>
                    <td>{fullName(r)}<div className="text-xs text-muted">{r.matricNo}</div></td>
                    <td>{KIND_LABELS[r.kind as RequestKind]}<div className="text-xs text-muted">to {r.recipientName}</div></td>
                    <td>{r.departmentName}</td>
                    <td className="text-xs whitespace-nowrap">{lagosStamp(r.paidAt)}
                      {OPEN_STATUSES.includes(r.status as RequestStatus) && <div className="text-muted">{daysSince(r.paidAt)} day(s) waiting</div>}</td>
                    <td><RequestBadge status={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title={sp.status || sp.q ? 'No requests match' : 'Nothing is waiting'}>Paid requests that need action appear here.</EmptyState>}
        <Pagination page={page} pages={Math.ceil(total / PER_PAGE)} href={(p) => `/requests?${new URLSearchParams({ ...sp, page: String(p) } as Record<string, string>)}`} />
      </Card>
    </>
  );
}
