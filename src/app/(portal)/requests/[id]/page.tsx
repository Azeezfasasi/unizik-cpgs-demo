import { Suspense } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { requirePage } from '@/lib/auth';
import { can } from '@/lib/rbac';
import { fullName, naira } from '@/lib/format';
import { lagosStamp } from '@/lib/export';
import { canReissue } from '@/lib/requests';
import { KIND_LABELS, REQUEST_STATUS_LABELS, type RequestKind, type RequestStatus } from '@/lib/request-status';
import { DocumentRequest, GraduandRecord, RequestPayment, Verification } from '@/models';
import type { DocumentRequestDoc } from '@/models/DocumentRequest';
import type { RequestPaymentDoc } from '@/models/RequestPayment';
import type { StudentDoc } from '@/models/Student';
import { Alert, Badge, Card, DetailList, PageHeader, PageSkeleton } from '@/components/ui';
import { ActionForm, SubmitButton } from '@/components/forms';
import { PaymentBadge, RequestBadge } from '@/components/request-badges';
import { IssueDocumentForm } from '../../records/[id]/IssueDocumentForm';
import { issueDocument } from '../../transcripts/actions';
import { confirmPayment, declineRequest, markSent, sendRequestDocument } from '../actions';

export const metadata: Metadata = { title: 'Document request' };

export default function RequestPage(props: PageProps<'/requests/[id]'>) {
  return <Suspense fallback={<PageSkeleton />}><RequestContent {...props} /></Suspense>;
}

const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '').slice(-10);

async function RequestContent({ params }: PageProps<'/requests/[id]'>) {
  const user = await requirePage('request:read');
  const { id } = await params;
  if (!Types.ObjectId.isValid(id)) notFound();
  await db();
  const r = await DocumentRequest.findById(id).lean<DocumentRequestDoc>();
  // An unpaid request has not been submitted yet: the Records Unit does not see it.
  if (!r || (r.status === 'AWAITING_PAYMENT' && !(await RequestPayment.exists({ request: r._id, paidAt: { $ne: null } })))) notFound();
  const [payments, doc, rec, reissue] = await Promise.all([
    RequestPayment.find({ request: r._id }).sort({ createdAt: -1 }).select('-gatewayResponse').lean<RequestPaymentDoc[]>(),
    r.document ? Verification.findById(r.document).lean() : null,
    GraduandRecord.findById(r.record).select('locked illegible student courses').populate('student').lean<{ locked: boolean; illegible?: boolean; courses: unknown[]; student: StudentDoc }>(),
    canReissue(r),
  ]);
  const act = can(user.role, 'request:process');
  const kind = r.kind as RequestKind;
  const s = rec?.student;
  const issuable = (r.status === 'CONFIRMED' || reissue) && rec?.locked && !rec.illegible;
  const known = !!s && (!!s.email || !!s.phone);
  const matches = !!s && ((!!s.email && s.email === r.email) || (!!s.phone && digits(s.phone) === digits(r.phone)));

  return (
    <>
      <PageHeader back={{ href: '/requests', label: 'Document requests' }} title={`${KIND_LABELS[kind]}: ${fullName(r)}`}
        description={<><span className="font-mono">{r.requestNo}</span> · {r.matricNo} · {r.programmeName}</>}
        actions={<RequestBadge status={r.status} />} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {(r.status === 'PAID' || r.status === 'CONFIRMED') && !matches && (
            <Alert tone="warning">
              {known ? <>The email and phone given (<b>{r.email}</b>, <b>{r.phone}</b>) do not match those on the student&rsquo;s record (<b>{s?.email ?? 'no email'}</b>, <b>{s?.phone ?? 'no phone'}</b>).</>
                : <>The student&rsquo;s record has no email or phone to compare with those given.</>}{' '}
              Anyone who knows a matric number can make a request, so check that it comes from the student before issuing.{kind === 'TRANSCRIPT' && ' Enter their email and phone on the transcript form only once you have checked them: they are saved to the record.'}
            </Alert>
          )}

          <Card title="Request">
            <DetailList items={[
              ['Student', fullName(r)], ['Matric number', <span key="m" className="font-mono">{r.matricNo}</span>],
              ['Programme', r.programmeName], ['Session', r.sessionLabel], ['Department', r.departmentName], ['Faculty', r.facultyName || '—'],
              ['Email given', r.email], ['Phone given', r.phone],
              ['Addressed to', <span key="a" className="whitespace-pre-line">{r.recipientName}{r.recipientAddress ? `\n${r.recipientAddress}` : ''}</span>],
              ['Send to', r.deliverTo.join(', ')], ['Purpose', r.purpose ?? '—'],
              ['Record', can(user.role, 'record:read') ? <Link key="r" className="link" href={`/records/${r.record}`}>Open the student&rsquo;s record</Link> : '—'],
            ]} />
          </Card>

          {act && r.status === 'PAID' && (
            <Card title="1. Confirm the payment">
              <p className="mb-4 text-sm text-muted">The gateway is asked about the payment once more. After that the document can be issued.</p>
              <ActionForm action={confirmPayment.bind(null, id)}><SubmitButton className="btn-accent" pendingText="Checking with the gateway…">Confirm payment</SubmitButton></ActionForm>
            </Card>
          )}

          {act && (r.status === 'CONFIRMED' || reissue) && (
            <Card title={reissue ? 'Issue again (the earlier document is no longer valid)' : `2. Issue and send the ${KIND_LABELS[kind].toLowerCase()}`}>
              {!issuable ? <Alert tone="warning">The student&rsquo;s record is not final or is flagged illegible, so nothing can be issued until that is resolved.</Alert> : (
                <>
                  {kind === 'TRANSCRIPT' && !rec?.courses.length && <div className="mb-4"><Alert tone="warning">This record has no course results, so the transcript would list no courses. Add them on the student&rsquo;s record first.</Alert></div>}
                  <IssueDocumentForm action={issueDocument.bind(null, r.record.toString())}
                    request={{ id, kind, recipientName: r.recipientName, recipientAddress: r.recipientAddress ?? '', deliverTo: r.deliverTo.join(', ') }}
                    student={{
                      // Only what the record holds: these are saved back to it, and the requester's own details are unverified.
                      phone: s?.phone ?? '', email: s?.email ?? '', address: s?.address ?? '', modeOfStudy: s?.modeOfStudy ?? '',
                      dateRegistered: s?.dateRegistered ? new Date(s.dateRegistered).toISOString().slice(0, 10) : '',
                      admission: (s?.admission ?? []).map((a) => ({ qualification: a.qualification ?? '', date: a.date ?? '', institution: a.institution ?? '' })),
                    }} />
                </>
              )}
            </Card>
          )}

          {doc && !doc.revoked && (
            <Card title="Issued document" actions={can(user.role, 'transcript:issue') && (
              <span className="flex gap-3 text-xs"><a className="link" href={`/api/documents/${doc._id}`} target="_blank" rel="noreferrer">View</a><a className="link" href={`/api/documents/${doc._id}?download=1`}>Download</a></span>
            )}>
              <DetailList items={[['Reference', doc.reference ?? '—'], ['Verification code', <span key="c" className="font-mono">{doc.code}</span>],
                ['Emailed to', r.sentTo.join(', ') || 'Nobody yet'], ['Sent', r.sentAt ? lagosStamp(r.sentAt) : 'Not yet']]} />
              {act && (
                <div className="mt-5 grid grid-cols-1 gap-5 border-t border-line pt-5 md:grid-cols-2">
                  <ActionForm action={sendRequestDocument.bind(null, id)} className="space-y-2">
                    <label className="label" htmlFor="recipients">{r.status === 'SENT' ? 'Email it again' : 'Email it to'}</label>
                    <textarea id="recipients" name="recipients" rows={2} required defaultValue={r.deliverTo.join(', ')} className="input" />
                    <SubmitButton pendingText="Sending…">Send PDF</SubmitButton>
                  </ActionForm>
                  {r.status === 'ISSUED' && (
                    <ActionForm action={markSent.bind(null, id)} className="space-y-2">
                      <label className="label" htmlFor="note">Or sent another way</label>
                      <textarea id="note" name="note" rows={2} required placeholder="e.g. DHL, waybill 1234567890" className="input" />
                      <SubmitButton className="btn-outline">Mark as sent</SubmitButton>
                    </ActionForm>
                  )}
                </div>
              )}
            </Card>
          )}
          {doc?.revoked && <Alert tone="warning">Document {doc.code} was revoked: {doc.revokedReason ?? 'no reason recorded'}</Alert>}

          {act && (r.status === 'PAID' || r.status === 'CONFIRMED') && (
            <details className="card p-5">
              <summary className="cursor-pointer text-sm font-medium text-red-700">Decline this request</summary>
              <ActionForm action={declineRequest.bind(null, id)} className="mt-3 space-y-3">
                <textarea name="reason" rows={2} required className="input" placeholder="Reason, shown to the student" aria-label="Reason for declining" />
                <p className="text-xs text-muted">The payment is not refunded automatically: refund it from the gateway&rsquo;s dashboard if one is due.</p>
                <SubmitButton className="btn-danger">Decline</SubmitButton>
              </ActionForm>
            </details>
          )}
          {r.status === 'DECLINED' && <Alert tone="danger">Declined: {r.declinedReason}</Alert>}
        </div>

        <div className="space-y-6">
          <Card title="Payments" bodyClass="p-0">
            <ul className="divide-y divide-line">
              {payments.map((p) => (
                <li key={p._id.toString()} className="space-y-1 px-5 py-4 text-sm">
                  <div className="flex items-center justify-between gap-3"><b className="text-navy tabular-nums">{naira(p.total)}</b><PaymentBadge status={p.status} /></div>
                  <div className="text-xs text-muted">Fee {naira(p.amount)}{p.charges ? ` + charge ${naira(p.charges)}` : ''} · {p.gateway}</div>
                  <div className="font-mono text-xs break-all text-muted">{p.reference}{p.gatewayRef ? ` · ${p.gatewayRef}` : ''}</div>
                  <div className="text-xs text-muted">{p.paidAt ? `Paid ${lagosStamp(p.paidAt)}` : `Started ${lagosStamp(p.createdAt)}`}{p.verifiedBy ? ` · confirmed by ${p.verifiedBy}` : ''}</div>
                  {p.flag && <Badge tone="danger">Check</Badge>}{p.flag && <span className="ml-2 text-xs text-red-700">{p.flag}</span>}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="History">
            <ol className="space-y-4">
              {r.events.map((e, i) => (
                <li key={i} className="text-sm">
                  <div className="font-medium text-navy">{REQUEST_STATUS_LABELS[e.status as RequestStatus] ?? e.status}</div>
                  <div className="text-xs text-muted">{lagosStamp(e.at)}{e.byName ? ` · ${e.byName}` : ''}</div>
                  {e.note && <div className="text-xs break-words">{e.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
