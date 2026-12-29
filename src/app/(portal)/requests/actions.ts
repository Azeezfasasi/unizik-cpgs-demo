'use server';

import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { run } from '@/lib/action';
import { requirePermission, type CurrentUser } from '@/lib/auth';
import { audit } from '@/lib/audit';
import { fail, missing } from '@/lib/errors';
import { esc } from '@/lib/format';
import { GatewayError } from '@/lib/gateways';
import { sendMail } from '@/lib/mail';
import { parseRecipients } from '@/lib/recipients';
import { settle, trackUrl } from '@/lib/request-payments';
import type { ActionState } from '@/lib/action-state';
import { DocumentRequest, RequestPayment } from '@/models';
import type { DocumentRequestDoc } from '@/models/DocumentRequest';
import { sendDocument } from '../transcripts/actions';

async function load(id: string) {
  const user = await requirePermission('request:process');
  await db();
  const r = Types.ObjectId.isValid(id) ? await DocumentRequest.findById(id).lean<DocumentRequestDoc>() : null;
  if (!r) missing('Request not found');
  return { user, r };
}

const by = (user: CurrentUser) => ({ by: user.id, byName: user.name });

/** Confirms the payment by asking the gateway once more, so staff never rely on a stale or refunded payment. */
export async function confirmPayment(id: string): Promise<ActionState> {
  return run(async () => {
    const { user, r } = await load(id);
    if (r.status !== 'PAID') fail('This request is not waiting for its payment to be confirmed. Reload the page.');
    const p = await RequestPayment.findById(r.payment).select('reference').lean();
    if (!p) fail('The payment for this request was not found.');
    let checked;
    try {
      checked = await settle(p.reference, 'staff', true);
    } catch (e) {
      if (e instanceof GatewayError) fail(`${e.message} The payment has not been confirmed.`);
      throw e;
    }
    if (checked?.payment.status !== 'successful') fail('The gateway reports that this payment was reversed. The request is unpaid again.');
    const done = await DocumentRequest.updateOne({ _id: r._id, status: 'PAID', payment: r.payment }, {
      $set: { status: 'CONFIRMED', confirmedAt: new Date(), confirmedBy: user.id },
      $push: { events: { status: 'CONFIRMED', ...by(user), note: 'Payment checked with the gateway' } },
    });
    if (!done.modifiedCount) fail('Someone else has just updated this request. Reload the page.');
    await audit(user, 'request.confirm', 'DocumentRequest', id, { status: 'PAID' }, { status: 'CONFIRMED', requestNo: r.requestNo, reference: p.reference });
    return { ok: true, message: 'Payment confirmed. The document can now be issued.' };
  });
}

/** Declines a paid request. The student is told why; any refund is made from the gateway's dashboard. */
export async function declineRequest(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const { user, r } = await load(id);
    const reason = String(fd.get('reason') ?? '').trim().slice(0, 500);
    if (reason.length < 5) fail('Give a reason; the student sees it');
    if (r.status !== 'PAID' && r.status !== 'CONFIRMED') fail('Only a request that has not been issued can be declined');
    const done = await DocumentRequest.updateOne({ _id: r._id, status: r.status }, {
      $set: { status: 'DECLINED', declinedReason: reason }, $push: { events: { status: 'DECLINED', ...by(user), note: reason } },
    });
    if (!done.modifiedCount) fail('Someone else has just updated this request. Reload the page.');
    await audit(user, 'request.decline', 'DocumentRequest', id, { status: r.status }, { status: 'DECLINED', requestNo: r.requestNo, reason });
    const mail = await sendMail({
      to: [{ email: r.email }], subject: `Your request ${r.requestNo} could not be completed`,
      html: `<p>Dear ${esc(r.otherNames)} ${esc(r.surname)},</p><p>The Records Unit could not complete your request <b>${esc(r.requestNo)}</b>:</p><p>${esc(reason)}</p>
<p>Please contact the CPGS Records Unit about your payment. Details: <a href="${trackUrl(r.requestNo)}">${trackUrl(r.requestNo)}</a></p>`,
    });
    return { ok: true, message: `Request declined.${mail.sent ? ' The student has been emailed.' : ` The student was not emailed: ${mail.reason}.`}` };
  });
}

/** Emails the issued document to the addresses given, which become the request's delivery addresses. */
export async function sendRequestDocument(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const { r } = await load(id);
    if (!r.document || (r.status !== 'ISSUED' && r.status !== 'SENT')) fail('Issue the document first');
    const deliverTo = parseRecipients(String(fd.get('recipients') ?? ''));
    if (!deliverTo.length) fail('Enter at least one email address');
    await DocumentRequest.updateOne({ _id: r._id }, { $set: { deliverTo } });
    return sendDocument(r.document.toString(), {}, fd);
  });
}

/** For documents delivered by courier, collected in person, or uploaded to a portal. */
export async function markSent(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const { user, r } = await load(id);
    const note = String(fd.get('note') ?? '').trim().slice(0, 300);
    if (note.length < 5) fail('Say how it was sent, e.g. courier and waybill number');
    if (!r.document || r.status !== 'ISSUED') fail('Only an issued document can be marked as sent');
    const done = await DocumentRequest.updateOne({ _id: r._id, status: 'ISSUED', document: r.document }, {
      $set: { status: 'SENT', sentAt: new Date() }, $push: { events: { status: 'SENT', ...by(user), note } },
    });
    if (!done.modifiedCount) fail('Someone else has just updated this request. Reload the page.');
    await audit(user, 'request.mark_sent', 'DocumentRequest', id, { status: 'ISSUED' }, { status: 'SENT', requestNo: r.requestNo, note });
    return { ok: true, message: 'Marked as sent.' };
  });
}
