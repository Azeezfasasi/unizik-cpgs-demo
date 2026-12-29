import 'server-only';
import { TestCharge } from '@/models';
import type { GatewayTxn, InitInput, PaymentGateway, VerifyResult } from './types';

/**
 * Stand-in for any gateway while developing or demonstrating without keys: "checkout" is a page on
 * this site where you choose the outcome. Only used when PAYMENT_TEST_MODE=1 and never on the
 * production deployment (see getGateway).
 */
export class TestGateway implements PaymentGateway {
  constructor(readonly name: string = 'paystack') {}

  async initialize(p: InitInput) {
    const q = new URLSearchParams({ reference: p.reference });
    // Absolute: the student comes from the request site, at a different address.
    return { authorizationUrl: `${process.env.APP_URL ?? 'http://localhost:3000'}/test-checkout?${q}`, reference: p.reference };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const c = await TestCharge.findOne({ reference }).lean();
    if (!c) return { status: 'pending', raw: { test: true, note: 'No outcome chosen yet' } };
    return { status: c.status, amount: c.amount, currency: 'NGN', paidAt: c.status === 'success' ? new Date() : undefined, raw: { test: true, ...c } };
  }

  async verifyWebhook() {
    return null;
  }

  /** The outcomes chosen on the test checkout in the period. */
  async listTransactions(from: Date, to: Date): Promise<GatewayTxn[]> {
    const rows = await TestCharge.find({ createdAt: { $gte: from, $lte: to } }).lean<{ reference: string; status: GatewayTxn['status']; amount: number; createdAt: Date }[]>();
    return rows.map((c) => ({ reference: c.reference, status: c.status, amount: c.amount, currency: 'NGN', createdAt: c.createdAt, paidAt: c.status === 'success' ? c.createdAt : undefined }));
  }
}
