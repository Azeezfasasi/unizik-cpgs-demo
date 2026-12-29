import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { db } from '@/lib/db';
import { testMode } from '@/lib/gateways';
import { fullName, naira } from '@/lib/format';
import { requestSiteUrl } from '@/lib/request-payments';
import { KIND_LABELS, type RequestKind } from '@/lib/request-status';
import { RequestPayment, TestCharge } from '@/models';
import { Alert, Card, DetailList, PageHeader, PageSkeleton } from '@/components/ui';

export const metadata: Metadata = { title: 'Test checkout' };

/** Test mode only: stands in for the gateway's checkout page so the whole flow can be tried. */
export default function TestCheckoutPage({ searchParams }: PageProps<'/test-checkout'>) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <PageHeader title="Test checkout" description="This page replaces the real payment page in test mode. No money is taken." />
      <Suspense fallback={<PageSkeleton />}>
        <Checkout searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Checkout({ searchParams }: Pick<PageProps<'/test-checkout'>, 'searchParams'>) {
  await connection();
  const reference = String((await searchParams).reference ?? '');
  if (!testMode()) notFound();
  await db();
  const p = await RequestPayment.findOne({ reference }).lean();
  if (!p) notFound();

  async function choose(fd: FormData) {
    'use server';
    if (!testMode()) notFound();
    await db();
    const pay = await RequestPayment.findOne({ reference }).lean();
    if (!pay) notFound();
    const outcome = fd.get('outcome');
    // "Wrong amount" simulates a gateway confirming a different sum, which must be flagged, not accepted.
    const status = outcome === 'success' || outcome === 'wrong-amount' ? 'success' : outcome === 'failed' ? 'failed' : 'abandoned';
    const amount = outcome === 'wrong-amount' ? pay.total - 100_00 : pay.total;
    await TestCharge.updateOne({ reference }, { $set: { status, amount } }, { upsert: true });
    redirect(`${requestSiteUrl()}/payment/callback?ref=${encodeURIComponent(reference)}`);
  }

  return (
    <Card>
      <div className="mb-4"><Alert tone="warning"><b>Test mode.</b> Choose what the payment service should report.</Alert></div>
      <DetailList items={[
        ['Request', <span key="i" className="font-mono">{p.requestNo}</span>],
        ['Amount', <b key="a">{naira(p.total)}</b>],
        ['Paying for', KIND_LABELS[p.kind as RequestKind]],
        ['Student', `${fullName(p)} (${p.matricNo})`],
      ]} />
      <form action={choose} className="mt-6 flex flex-wrap gap-2">
        <button name="outcome" value="success" className="btn-accent">Pay successfully</button>
        <button name="outcome" value="failed" className="btn-danger">Card declined</button>
        <button name="outcome" value="abandoned" className="btn-outline">Cancel</button>
        <button name="outcome" value="wrong-amount" className="btn-outline">Confirm a wrong amount</button>
      </form>
    </Card>
  );
}
