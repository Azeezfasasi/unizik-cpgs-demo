import 'server-only';
import { Types } from 'mongoose';
import { z } from 'zod';
import { db } from './db';
import { fail, missing } from './errors';
import { fullName, naira } from './format';
import { lagosDay } from './export';
import { newRequestNo, normaliseRequestNo } from './request-ids';
import { quote } from './request-payments';
import { KIND_LABELS, PAYMENT_STATUSES, REQUEST_KINDS, REQUEST_STATUSES, type RequestKind, type RequestStatus } from './request-status';
import { DocumentRequest, GraduandRecord, RequestPayment, Student, Verification } from '@/models';
import type { DocumentRequestDoc } from '@/models/DocumentRequest';
import type { RequestPaymentDoc } from '@/models/RequestPayment';

// ------------------------------------------------------------------ public side

export const normaliseMatricNo = (s: string) => s.toUpperCase().replace(/\s+/g, '');
const MatricNo = z.string().trim().min(4, 'Enter your registration or matric number').max(30).transform(normaliseMatricNo);

type LeanRecord = {
  _id: Types.ObjectId; locked: boolean; illegible?: boolean; degree: string;
  department: { _id: Types.ObjectId; name: string; faculty?: { _id: Types.ObjectId; name: string } };
  programme?: { name: string } | null; session: { label: string };
};

const recordsOf = (student: Types.ObjectId) => GraduandRecord.find({ student })
  .select('locked illegible degree department programme session')
  .populate({ path: 'department', select: 'name faculty', populate: { path: 'faculty', select: 'name' } })
  .populate('programme', 'name').populate('session', 'label').lean<LeanRecord[]>();

/**
 * What the request site shows for a registration number: who the student is and what they studied.
 * Anyone can type a registration number, so results, contact details and dates are never included.
 */
export async function lookupStudent(input: unknown) {
  const matricNo = MatricNo.parse(input);
  await db();
  const s = await Student.findOne({ matricNo }).select('matricNo surname otherNames').lean();
  const records = s ? await recordsOf(s._id) : [];
  if (!s || !records.length) missing('No postgraduate result was found for this number. Check it and try again, or contact the CPGS Records Unit.');
  return {
    matricNo: s.matricNo, surname: s.surname, otherNames: s.otherNames,
    records: records.map((r) => ({
      id: r._id.toString(), programme: r.programme?.name ?? r.degree, degree: r.degree,
      department: r.department.name, faculty: r.department.faculty?.name ?? '', session: r.session.label,
      /** Only final results can be issued, so nobody pays for one that cannot be. */
      ready: r.locked && !r.illegible,
    })),
  };
}

const email = (msg: string) => z.string().trim().toLowerCase().pipe(z.email(msg));
const NewRequest = z.object({
  matricNo: MatricNo,
  recordId: z.string().regex(/^[a-f0-9]{24}$/i, 'Choose the programme'),
  kind: z.enum(REQUEST_KINDS, { message: 'Choose the document you need' }),
  email: email('Enter a valid email address'),
  phone: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number'),
  purpose: z.string().trim().max(200).optional(),
  recipientName: z.string().trim().max(200).optional(),
  recipientAddress: z.string().trim().max(400).optional(),
  recipientEmail: z.union([z.literal('').transform(() => undefined), email('Enter a valid email address for the recipient')]).optional(),
});

/** Records a request (unpaid). The student's details always come from the repository, never the form. */
export async function createRequest(input: unknown) {
  const d = NewRequest.parse(input);
  await db();
  const s = await Student.findOne({ matricNo: d.matricNo }).select('matricNo surname otherNames').lean();
  const r = s ? (await recordsOf(s._id)).find((x) => x._id.equals(d.recordId)) : undefined;
  if (!s || !r) missing('No postgraduate result was found for this number.');
  if (!r.locked || r.illegible) fail('This result is not final yet, so it cannot be requested. Please contact the CPGS Records Unit.');
  if (d.kind === 'TRANSCRIPT') {
    if (!d.recipientName || d.recipientName.length < 3) fail('Enter the institution or organization that will receive the transcript');
    if (!d.recipientEmail) fail('Enter the email address of the institution that will receive the transcript');
    if (d.recipientEmail === d.email) fail('A transcript is sent to the receiving institution, not to the student. Enter the institution’s email address.');
  }
  const q = await quote(d.kind);
  if (!q.available) fail(q.reason);

  const deliverTo = d.kind === 'TRANSCRIPT' ? [d.recipientEmail!] : [...new Set([d.email, ...(d.recipientEmail ? [d.recipientEmail] : [])])];
  for (let i = 0; i < 5; i++) {
    try {
      return await DocumentRequest.create({
        requestNo: newRequestNo(), kind: d.kind, record: r._id,
        matricNo: s.matricNo, surname: s.surname, otherNames: s.otherNames,
        faculty: r.department.faculty?._id, facultyName: r.department.faculty?.name ?? '',
        department: r.department._id, departmentName: r.department.name,
        programmeName: r.programme?.name ?? r.degree, sessionLabel: r.session.label,
        email: d.email, phone: d.phone, purpose: d.purpose || undefined,
        recipientName: d.recipientName || fullName(s), recipientAddress: d.recipientAddress || undefined, deliverTo,
        events: [{ status: 'AWAITING_PAYMENT', note: 'Request made' }],
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }
  throw new Error('Could not allocate a request number');
}

export async function requestByNo(no: string) {
  await db();
  const requestNo = normaliseRequestNo(no);
  const r = requestNo ? await DocumentRequest.findOne({ requestNo }).lean<DocumentRequestDoc>() : null;
  if (!r) missing('No request was found with this number.');
  return r;
}

const mask = (e: string) => e.replace(/^(.{1,2})[^@]*/, '$1•••');

/** A request as its owner sees it on the request site (never results, staff names or full emails). */
export async function publicRequest(r: DocumentRequestDoc) {
  const [paid, latest, q] = await Promise.all([
    r.payment ? RequestPayment.findById(r.payment).lean<RequestPaymentDoc>() : null,
    RequestPayment.findOne({ request: r._id }).sort({ createdAt: -1 }).lean<RequestPaymentDoc>(),
    r.status === 'AWAITING_PAYMENT' ? quote(r.kind as RequestKind) : null,
  ]);
  const p = paid ?? latest;
  return {
    requestNo: r.requestNo, kind: r.kind, document: KIND_LABELS[r.kind as RequestKind], status: r.status,
    matricNo: r.matricNo, name: fullName(r), programme: r.programmeName, department: r.departmentName, faculty: r.facultyName, session: r.sessionLabel,
    recipientName: r.recipientName, deliverTo: r.deliverTo.map(mask),
    createdAt: r.createdAt, paidAt: r.paidAt ?? null, confirmedAt: r.confirmedAt ?? null, sentAt: r.sentAt ?? null,
    declinedReason: r.status === 'DECLINED' ? r.declinedReason ?? null : null,
    payment: p ? { reference: p.reference, status: p.status, gateway: p.gateway, amount: naira(p.amount), charges: p.charges ? naira(p.charges) : null, total: naira(p.total), paidAt: p.paidAt ?? null, needsReview: !!p.flag && p.status === 'pending' } : null,
    toPay: q?.available ? { amount: naira(q.amount), charges: q.charges ? naira(q.charges) : null, total: naira(q.total) } : null,
  };
}

// ------------------------------------------------------------------ issuing

/**
 * The rule that no result document exists without a payment. Every document is issued through
 * here: it needs a request for this record and document type, whose payment is successful and which
 * staff have confirmed. The request is claimed in one conditional update, so one payment produces
 * one document even if two people press the button together. A request whose document was revoked
 * (e.g. after an amendment) can be issued again.
 *
 * Returns finish() to attach the document, and release() to undo the claim if issuing fails.
 */
export async function claimForIssue(requestId: string, recordId: string, kind: RequestKind, user: { id: string; name: string }) {
  if (!Types.ObjectId.isValid(requestId)) fail('A document can only be issued for a paid request. Open it from Document requests.');
  const before = await DocumentRequest.findOne({ _id: requestId, record: recordId }).lean<DocumentRequestDoc>();
  if (!before) fail('This request does not belong to this record.');
  if (before.kind !== kind) fail(`This request was paid for a ${KIND_LABELS[before.kind as RequestKind].toLowerCase()}, not a ${KIND_LABELS[kind].toLowerCase()}.`);
  if (before.status === 'AWAITING_PAYMENT' || !before.payment) fail('This request has not been paid for, so no document can be issued.');
  if (!(await RequestPayment.exists({ _id: before.payment, request: before._id, status: 'successful' }))) {
    fail('The payment for this request is not successful (it may have been reversed), so no document can be issued.');
  }
  if (before.status === 'PAID') fail('Confirm the payment for this request first.');
  if (before.status === 'DECLINED') fail('This request was declined.');
  if (before.status !== 'CONFIRMED' && !(await canReissue(before))) fail('The document for this request has already been issued. Revoke it first to issue it again.');

  const claimed = await DocumentRequest.updateOne(
    { _id: before._id, status: before.status, document: before.document ?? null, updatedAt: before.updatedAt },
    { $set: { status: 'ISSUED', sentTo: [] }, $unset: { document: 1, sentAt: 1 } },
  );
  if (!claimed.modifiedCount) fail('Someone else has just updated this request. Reload the page.');
  return {
    request: before,
    finish: (documentId: Types.ObjectId, note: string) => DocumentRequest.updateOne({ _id: before._id }, {
      $set: { document: documentId }, $push: { events: { status: 'ISSUED', by: user.id, byName: user.name, note } },
    }),
    release: () => DocumentRequest.updateOne({ _id: before._id, status: 'ISSUED', document: null }, {
      $set: { status: before.status, sentTo: before.sentTo, ...(before.document ? { document: before.document } : {}), ...(before.sentAt ? { sentAt: before.sentAt } : {}) },
    }),
  };
}

/** After issue: the document was revoked, or an interrupted attempt left none (older than 2 minutes). */
export async function canReissue(r: Pick<DocumentRequestDoc, 'status' | 'document' | 'updatedAt'>) {
  if (r.status !== 'ISSUED' && r.status !== 'SENT') return false;
  if (!r.document) return r.status === 'ISSUED' && Date.now() - new Date(r.updatedAt).getTime() > 120_000;
  return !!(await Verification.exists({ _id: r.document, revoked: true }));
}

/** Notes where a request's document was emailed; it counts as sent once every address asked for has it. */
export async function recordSent(documentId: string, emails: string[], user: { id: string; name: string }) {
  if (!emails.length) return;
  const r = await DocumentRequest.findOneAndUpdate({ document: documentId }, { $addToSet: { sentTo: { $each: emails } } }, { returnDocument: 'after' }).lean<DocumentRequestDoc>();
  if (r?.status !== 'ISSUED' || !r.deliverTo.every((e) => r.sentTo.includes(e))) return;
  await DocumentRequest.updateOne({ _id: r._id, status: 'ISSUED' }, {
    $set: { status: 'SENT', sentAt: new Date() }, $push: { events: { status: 'SENT', by: user.id, byName: user.name, note: `Emailed to ${r.deliverTo.join(', ')}` } },
  });
}

// ------------------------------------------------------------------ staff lists

export type ListParams = {
  q?: string; kind?: string; status?: string; faculty?: string; department?: string; gateway?: string;
  from?: string; to?: string; flagged?: string; page?: string;
};

const oid = (v?: string) => (v && Types.ObjectId.isValid(v) ? new Types.ObjectId(v) : undefined);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function common(p: ListParams) {
  const and: Record<string, unknown>[] = [];
  const q = p.q?.trim().slice(0, 60);
  if (q) {
    const no = normaliseRequestNo(q), rx = new RegExp(escapeRegex(q), 'i');
    if (no) and.push({ requestNo: no });
    else if (/^CPGSREQ/i.test(q)) and.push({ reference: q.toUpperCase() });
    else and.push({ $or: [{ matricNo: new RegExp(`^${escapeRegex(normaliseMatricNo(q))}`) }, { surname: rx }, { otherNames: rx }, { email: rx }] });
  }
  if ((REQUEST_KINDS as readonly string[]).includes(p.kind ?? '')) and.push({ kind: p.kind });
  if (oid(p.faculty)) and.push({ faculty: oid(p.faculty) });
  if (oid(p.department)) and.push({ department: oid(p.department) });
  return and;
}

const range = (p: ListParams) => {
  const from = lagosDay(p.from), to = lagosDay(p.to, true);
  return from || to ? { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } : null;
};

/** Requests for the Records Unit. Unpaid ones are never listed: a request is submitted by paying for it. */
export function requestFilter(p: ListParams, statuses: RequestStatus[]) {
  const and = [{ status: { $in: statuses.filter((s) => s !== 'AWAITING_PAYMENT') } } as Record<string, unknown>, ...common(p)];
  const when = range(p);
  if (when) and.push({ paidAt: when });
  return { $and: and };
}
export const SUBMITTED_STATUSES: RequestStatus[] = REQUEST_STATUSES.filter((s) => s !== 'AWAITING_PAYMENT');

/**
 * Payments: only successful ones unless a status (or "all") is chosen. Dates are the day paid, or
 * the day started for attempts never paid.
 */
export function paymentFilter(p: ListParams) {
  const and = common(p);
  const status = p.status || 'successful';
  if ((PAYMENT_STATUSES as readonly string[]).includes(status)) and.push({ status });
  if (p.gateway) and.push({ gateway: String(p.gateway) });
  if (p.flagged === '1') and.push({ flag: { $exists: true } });
  const when = range(p);
  if (when) and.push({ $or: [{ paidAt: when }, { paidAt: null, createdAt: when }] });
  return and.length ? { $and: and } : {};
}
