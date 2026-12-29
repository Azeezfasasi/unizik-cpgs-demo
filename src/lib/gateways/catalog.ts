/**
 * The payment gateways the portal can use, and what each needs. Values can be saved under
 * Settings (secret ones encrypted) or come from environment variables; a saved value wins.
 */
export const GATEWAY_NAMES = ['paystack', 'flutterwave', 'credo', 'remita'] as const;
export type GatewayName = (typeof GATEWAY_NAMES)[number];

export type GatewayField = {
  key: string;
  label: string;
  /** Encrypted when saved, never shown again. */
  secret?: boolean;
  env: string;
  placeholder?: string;
  hint?: string;
  options?: [string, string][];
};

export type GatewayInfo = {
  label: string;
  fields: GatewayField[];
  /** Has an API listing transactions, used by Reconciliation → Compare. */
  listing: boolean;
  /** What to set in the gateway's dashboard. */
  webhookNote: string;
};

export const GATEWAYS: Record<GatewayName, GatewayInfo> = {
  paystack: {
    label: 'Paystack',
    fields: [{ key: 'secretKey', label: 'Secret key', secret: true, env: 'PAYSTACK_SECRET_KEY', placeholder: 'sk_live_…' }],
    listing: true,
    webhookNote: 'Paystack dashboard → Settings → API Keys & Webhooks: Webhook URL',
  },
  flutterwave: {
    label: 'Flutterwave',
    fields: [
      { key: 'secretKey', label: 'Secret key', secret: true, env: 'FLUTTERWAVE_SECRET_KEY', placeholder: 'FLWSECK-…', hint: 'Test keys contain _TEST.' },
      { key: 'webhookHash', label: 'Webhook secret hash', secret: true, env: 'FLUTTERWAVE_WEBHOOK_HASH', hint: 'Any long random text; enter the same under Settings → Webhooks in Flutterwave.' },
    ],
    listing: true,
    webhookNote: 'Flutterwave dashboard → Settings → Webhooks: URL and the same secret hash',
  },
  credo: {
    label: 'Credo',
    fields: [
      { key: 'publicKey', label: 'Public key', env: 'CREDO_PUBLIC_KEY', placeholder: '1PUB…', hint: 'Keys starting 0PUB/0PRI are demo keys and use Credo’s demo environment.' },
      { key: 'secretKey', label: 'Secret key', secret: true, env: 'CREDO_SECRET_KEY', placeholder: '1PRI…' },
    ],
    listing: false,
    webhookNote: 'Credo dashboard → Settings → Webhooks: URL',
  },
  remita: {
    label: 'Remita',
    fields: [
      { key: 'merchantId', label: 'Merchant ID', env: 'REMITA_MERCHANT_ID' },
      { key: 'apiKey', label: 'API key', secret: true, env: 'REMITA_API_KEY' },
      { key: 'serviceTypeId', label: 'Default service type ID', env: 'REMITA_SERVICE_TYPE_ID', hint: 'Each document can use its own service type (revenue head).' },
      { key: 'environment', label: 'Environment', env: 'REMITA_ENV', options: [['live', 'Live (login.remita.net)'], ['demo', 'Demo (demo.remita.net)']] },
    ],
    listing: false,
    webhookNote: 'Remita profile → payment notification URL',
  },
};

export const gatewayLabel = (name: string) => GATEWAYS[name as GatewayName]?.label ?? name;
