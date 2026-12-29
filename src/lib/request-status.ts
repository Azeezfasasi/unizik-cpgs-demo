/** Labels and stages of student document requests. Safe to import anywhere (no server code). */
export const REQUEST_KINDS = ['STATEMENT_OF_RESULT', 'TRANSCRIPT'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const KIND_LABELS: Record<RequestKind, string> = {
  STATEMENT_OF_RESULT: 'Statement of result',
  TRANSCRIPT: 'Academic transcript',
};

/**
 * AWAITING_PAYMENT → PAID (gateway confirmed) → CONFIRMED (staff checked) → ISSUED (document
 * generated) → SENT. Staff may also decline a paid request, with a reason.
 */
export const REQUEST_STATUSES = ['AWAITING_PAYMENT', 'PAID', 'CONFIRMED', 'ISSUED', 'SENT', 'DECLINED'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  AWAITING_PAYMENT: 'Awaiting payment',
  PAID: 'Paid, to confirm',
  CONFIRMED: 'Confirmed, to issue',
  ISSUED: 'Issued, not sent',
  SENT: 'Sent',
  DECLINED: 'Declined',
};
/** Requests that need someone in the Records Unit to act. */
export const OPEN_STATUSES: RequestStatus[] = ['PAID', 'CONFIRMED', 'ISSUED'];

export const PAYMENT_STATUSES = ['pending', 'successful', 'failed', 'abandoned', 'reversed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
