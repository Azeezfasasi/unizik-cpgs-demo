import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { db } from '@/lib/db';
import { requirePage } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { fullName, naira } from '@/lib/format';
import { lagosStamp } from '@/lib/export';
import { GATEWAY_NAMES, gatewayLabel } from '@/lib/gateways/catalog';
import { paymentFilter, type ListParams } from '@/lib/requests';
import { KIND_LABELS, PAYMENT_STATUSES, REQUEST_KINDS, type RequestKind } from '@/lib/request-status';
import { Department, Faculty, RequestPayment } from '@/models';
import type { RequestPaymentDoc } from '@/models/RequestPayment';
import { Card, EmptyState, PageHeader, PageSkeleton, Pagination, StatCard } from '@/components/ui';
import { PaymentBadge } from '@/components/request-badges';

export const metadata: Metadata = { title: 'Payments' };
const PER_PAGE = 50;

export default function PaymentsPage(props: PageProps<'/payments'>) {
  return <Suspense fallback={<PageSkeleton />}><Payments {...props} /></Suspense>;
}

async function Payments({ searchParams }: PageProps<'/payments'>) {
  const user = await requirePage('request:read');
  const sp = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === 'string' && v)) as ListParams;
  await db();
  const filter = paymentFilter(sp);
  const page = Math.max(1, parseInt(sp.page ?? '1') || 1);
  const [rows, total, sums, faculties, departments] = await Promise.all([
    RequestPayment.find(filter).sort({ paidAt: -1, createdAt: -1 }).skip((page - 1) * PER_PAGE).limit(PER_PAGE).select('-gatewayResponse').lean<RequestPaymentDoc[]>(),
    RequestPayment.countDocuments(filter),
    RequestPayment.aggregate<{ students: number; n: number; amount: number; charges: number }>([
      { $match: { $and: [filter, { status: 'successful' }] } },
      { $group: { _id: null, m: { $addToSet: '$matricNo' }, n: { $sum: 1 }, amount: { $sum: '$amount' }, charges: { $sum: '$charges' } } },
      { $project: { students: { $size: '$m' }, n: 1, amount: 1, charges: 1 } },
    ]),
    Faculty.find().sort({ name: 1 }).select('name').lean(),
    Department.find().sort({ name: 1 }).select('name').lean(),
  ]);
  const sum = sums[0] ?? { students: 0, n: 0, amount: 0, charges: 0 };

  const select = (name: keyof ListParams, label: string, options: [string, string][], any = 'Any') => (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <select id={name} name={name} defaultValue={sp[name] ?? ''} className="input">
        <option value="">{any}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );

  return (
    <>
      <PageHeader title="Payments" description="Everyone who has paid for a statement of result or transcript. Choose “All attempts” under Status for the full history, including failed and pending payments." />

      <Card className="mb-6">
        <form className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><label className="label" htmlFor="q">Search</label><input id="q" name="q" defaultValue={sp.q} placeholder="Matric number, name, request or reference" className="input" /></div>
            <div><label className="label" htmlFor="from">From date</label><input id="from" name="from" type="date" defaultValue={sp.from} className="input" /></div>
            <div><label className="label" htmlFor="to">To date</label><input id="to" name="to" type="date" defaultValue={sp.to} className="input" /></div>
            {select('kind', 'Document', REQUEST_KINDS.map((k) => [k, KIND_LABELS[k]]))}
            {select('status', 'Status', [['all', 'All attempts'], ...PAYMENT_STATUSES.filter((s) => s !== 'successful').map((s): [string, string] => [s, s.replace(/^./, (c) => c.toUpperCase())])], 'Paid')}
            {select('faculty', 'Faculty', faculties.map((f) => [f._id.toString(), f.name]))}
            {select('department', 'Department', departments.map((d) => [d._id.toString(), d.name]))}
            {select('gateway', 'Gateway', GATEWAY_NAMES.map((g) => [g, gatewayLabel(g)]))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary">Apply filters</button>
            {can(user.role, 'payment:export') && (
              <>
                {/* Same form, so the export always uses the dates and filters shown above. */}
                <button formAction="/api/payments/export" name="format" value="xlsx" className="btn-outline">Export Excel</button>
                <button formAction="/api/payments/export" name="format" value="csv" className="btn-outline">Export CSV</button>
              </>
            )}
            <Link href="/payments" className="px-2 text-sm text-muted hover:text-brand">Clear</Link>
            <label className="ml-auto flex items-center gap-2 text-sm text-muted"><input type="checkbox" name="flagged" value="1" defaultChecked={sp.flagged === '1'} className="accent-brand" /> Only payments to check</label>
          </div>
        </form>
      </Card>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard label="Students paid" value={sum.students.toLocaleString()} />
        <StatCard label="Payments" value={sum.n.toLocaleString()} hint="Successful, for these filters" />
        <StatCard label="Fees collected" value={<span className="text-xl sm:text-2xl">{naira(sum.amount)}</span>} tone="accent" />
        <StatCard label="Gateway charges" value={<span className="text-xl sm:text-2xl">{naira(sum.charges)}</span>} tone="navy" hint="Paid by students on top" />
      </div>

      <Card title={`${total.toLocaleString()} ${sp.status ? 'payment attempt' : 'payment'}${total === 1 ? '' : 's'}`} bodyClass="p-0">
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Date</th><th>Student</th><th>Document</th><th>Department</th><th className="text-right">Total</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p._id.toString()}>
                    <td className="text-xs whitespace-nowrap">{lagosStamp(p.paidAt ?? p.createdAt)}<div className="text-muted">{gatewayLabel(p.gateway)}</div></td>
                    <td>{fullName(p)}<div className="text-xs text-muted">{p.matricNo} · {p.email}</div></td>
                    <td>{KIND_LABELS[p.kind as RequestKind]}
                      <div className="font-mono text-xs">{p.paidAt ? <Link className="link" href={`/requests/${p.request}`}>{p.requestNo}</Link> : <span className="text-muted">{p.requestNo}</span>}</div></td>
                    <td>{p.departmentName}<div className="text-xs text-muted">{p.facultyName}</div></td>
                    <td className="text-right whitespace-nowrap tabular-nums">{naira(p.total)}{!!p.charges && <div className="text-xs text-muted">fee {naira(p.amount)}</div>}</td>
                    <td><PaymentBadge status={p.status} />{p.flag && <div className="mt-1 max-w-56 text-xs text-red-700">{p.flag}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No payments match">Change the dates or filters above.</EmptyState>}
        <Pagination page={page} pages={Math.ceil(total / PER_PAGE)} href={(n) => `/payments?${new URLSearchParams({ ...sp, page: String(n) } as Record<string, string>)}`} />
      </Card>
    </>
  );
}
