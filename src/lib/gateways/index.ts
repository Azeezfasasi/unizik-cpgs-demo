import 'server-only';
import { getRequestSettings } from '../request-settings';
import { open } from '../secret-box';
import { GATEWAYS, GATEWAY_NAMES, type GatewayName } from './catalog';
import { PaystackGateway } from './paystack';
import { FlutterwaveGateway } from './flutterwave';
import { CredoGateway } from './credo';
import { RemitaGateway } from './remita';
import { TestGateway } from './test';
import { GatewayError, type PaymentGateway } from './types';

/**
 * Test mode: the built-in test checkout instead of the real gateway, for development and demos
 * without keys. It is refused on Vercel's production deployment whatever the settings say.
 */
export const testMode = () => process.env.PAYMENT_TEST_MODE === '1' && process.env.VERCEL_ENV !== 'production';

export const isGatewayName = (n: string): n is GatewayName => (GATEWAY_NAMES as readonly string[]).includes(n);

/**
 * A gateway's settings: enabled, and each field's value (saved in Settings, else the
 * environment variable), with where it came from.
 */
export async function gatewayConfig(name: GatewayName) {
  const s = (await getRequestSettings()).gateways[name];
  const values: Record<string, string> = {};
  const source: Record<string, 'saved' | 'environment' | 'missing'> = {};
  for (const f of GATEWAYS[name].fields) {
    const saved = s.values[f.key];
    const v = saved ? (f.secret ? open(saved) : saved) : undefined;
    if (v) { values[f.key] = v; source[f.key] = 'saved'; continue; }
    const env = process.env[f.env]?.trim();
    if (env) { values[f.key] = env; source[f.key] = 'environment'; continue; }
    source[f.key] = 'missing';
  }
  if (name === 'remita' && !values.environment) values.environment = 'live';
  const required: Record<GatewayName, string[]> = {
    paystack: ['secretKey'], flutterwave: ['secretKey'], credo: ['publicKey', 'secretKey'], remita: ['merchantId', 'apiKey'],
  };
  const configured = required[name].every((k) => values[k]);
  return { enabled: s.enabled, values, source, configured };
}

/**
 * The gateway client for checking or starting payments. Only needs it to be configured: a gateway
 * switched off in Settings still confirms payments already started through it. Whether NEW
 * payments may start is canStartWith().
 */
export async function getGateway(name: string): Promise<PaymentGateway> {
  if (!isGatewayName(name)) throw new GatewayError(`Payments through ${name} are not available. Please contact the CPGS Records Unit.`);
  if (testMode()) return new TestGateway(name);
  const c = await gatewayConfig(name);
  if (!c.configured) {
    throw new GatewayError(`Online payment through ${GATEWAYS[name].label} is not available yet. Please contact the CPGS Records Unit.`);
  }
  const v = c.values;
  switch (name) {
    case 'paystack': return new PaystackGateway(v.secretKey);
    case 'flutterwave': return new FlutterwaveGateway(v.secretKey, v.webhookHash);
    case 'credo': return new CredoGateway(v.publicKey, v.secretKey);
    case 'remita': return new RemitaGateway(v.merchantId, v.apiKey, v.serviceTypeId ?? '', v.environment);
  }
}

/** Whether new payments may start through this gateway (enabled and configured, or test mode). */
export async function canStartWith(name: string) {
  if (!isGatewayName(name)) return false;
  if (testMode()) return true;
  const c = await gatewayConfig(name);
  return c.enabled && c.configured;
}

export { GatewayError } from './types';
export type { GatewayTxn, PaymentGateway, VerifyResult } from './types';
