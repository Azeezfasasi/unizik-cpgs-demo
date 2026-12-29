import { Badge, type Tone } from './ui';
import { REQUEST_STATUS_LABELS, type RequestStatus } from '@/lib/request-status';

const REQUEST_TONE: Record<RequestStatus, Tone> = {
  AWAITING_PAYMENT: 'neutral', PAID: 'warning', CONFIRMED: 'brand', ISSUED: 'warning', SENT: 'success', DECLINED: 'danger',
};
export const RequestBadge = ({ status }: { status: string }) =>
  <Badge tone={REQUEST_TONE[status as RequestStatus]}>{REQUEST_STATUS_LABELS[status as RequestStatus] ?? status}</Badge>;

const PAYMENT_TONE: Record<string, Tone> = { pending: 'warning', successful: 'success', failed: 'danger', abandoned: 'neutral', reversed: 'danger' };
export const PaymentBadge = ({ status }: { status: string }) =>
  <Badge tone={PAYMENT_TONE[status]}>{status.replace(/^./, (c) => c.toUpperCase())}</Badge>;
