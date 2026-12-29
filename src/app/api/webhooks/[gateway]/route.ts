import { db } from '@/lib/db';
import { getGateway, GatewayError, isGatewayName, testMode } from '@/lib/gateways';
import { settle } from '@/lib/request-payments';
import { WebhookEvent } from '@/models';

/**
 * Gateway webhooks: POST /api/webhooks/paystack | flutterwave | credo | remita. The signature is
 * checked against the raw body (Remita's notifications are unsigned and only prompt a check);
 * each event is stored once by its id so a repeated delivery is ignored; the payment is then
 * confirmed by asking the gateway (the webhook body alone is never trusted).
 */
export async function POST(req: Request, ctx: RouteContext<'/api/webhooks/[gateway]'>) {
  const { gateway: name } = await ctx.params;
  if (!isGatewayName(name) || testMode()) return new Response('Not found', { status: 404 });
  let gateway;
  try {
    gateway = await getGateway(name);
  } catch (e) {
    if (e instanceof GatewayError) return new Response('Not configured', { status: 503 });
    throw e;
  }
  const raw = await req.text();
  if (raw.length > 100_000) return new Response('Too large', { status: 413 });
  const evt = await gateway.verifyWebhook(raw, req.headers);
  if (!evt) return new Response('Invalid signature', { status: 401 });

  await db();
  try {
    await WebhookEvent.create({ gateway: name, eventId: evt.id, event: evt.event, reference: evt.reference, payload: JSON.parse(raw) });
  } catch (e) {
    // Remita (and some retries) say "OK" back; every gateway accepts a 200 with a short body.
    if ((e as { code?: number }).code === 11000) return new Response('OK');
    throw e;
  }
  if (evt.reference && evt.relevant) {
    try {
      // recheckPaid: a refund notice is about a payment already recorded as successful.
      await settle(evt.reference, 'webhook', true);
    } catch (e) {
      // Let the gateway retry later; forget this delivery so the retry is not treated as a duplicate.
      await WebhookEvent.deleteOne({ eventId: evt.id });
      console.error('[webhook] settle failed', name, evt.reference, e);
      return new Response('Temporary failure', { status: 500 });
    }
  }
  return new Response('OK');
}
