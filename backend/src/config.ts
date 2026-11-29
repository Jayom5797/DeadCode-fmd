import { z } from 'zod';

/**
 * Runtime configuration from environment variables, validated once.
 * Integration secrets are SSM SecureString parameter NAMES, not values; values are read at call time.
 * Anything optional and absent makes its adapter throw NOT_CONFIGURED when used.
 */
/**
 * Merchant directory shown with every dealer search (SSM String parameter, JSON), e.g.
 * [{"name":"Shree Ganesh Traders","phoneE164":"+9198xxxxxxxx","channel":"whatsapp","area":"Vasai West"}]
 */
export const DirectoryMerchants = z.array(z.object({
  name: z.string().min(1).max(120),
  phoneE164: z.string().regex(/^\+[1-9]\d{7,14}$/),
  channel: z.enum(['whatsapp', 'call']),
  area: z.string().max(200).nullable().default(null),
})).max(20);
export function parseDirectory(json: string): z.infer<typeof DirectoryMerchants> {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error('Merchant directory is not valid JSON'); }
  const r = DirectoryMerchants.safeParse(raw);
  if (!r.success) throw new Error(`Merchant directory is invalid: ${r.error.issues.map((i) => `[${i.path.join('.')}] ${i.message}`).join('; ')}`);
  return r.data;
}

export const OmniAccounts = z.array(z.object({
  name: z.string().regex(/^[\w-]{1,32}$/),
  /** SSM SecureString parameter holding this account's API key. */
  keyParam: z.string().startsWith('/'),
  agentId: z.number().int().positive(),
  fromNumberId: z.number().int().positive().nullable().default(null),
})).max(10);

/**
 * [{"name":"acc1","keyParam":"/findmydeal/dev/omnidim-key-1","agentId":123,"fromNumberId":null}, ...]
 * Throws a readable error for a malformed list.
 */
export function parseOmniAccounts(json: string): z.infer<typeof OmniAccounts> {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error('OmniDimension accounts list is not valid JSON'); }
  const r = OmniAccounts.safeParse(raw);
  if (!r.success) throw new Error(`OmniDimension accounts list is invalid: ${r.error.issues.map((i) => `[${i.path.join('.')}] ${i.message}`).join('; ')}`);
  return r.data;
}

const Env = z.object({
  AWS_REGION: z.string().min(1),
  TABLE_NAME: z.string().min(1),
  EVIDENCE_BUCKET: z.string().min(1),
  UPLOADS_BUCKET: z.string().min(1),
  /** Public base URL of the web app for dealer agreement links: a URL, or an SSM parameter holding one. */
  APP_BASE_URL: z.url().optional(),
  SSM_APP_BASE_URL: z.string().optional(),
  BEDROCK_MODEL_ID: z.string().min(1),
  BEDROCK_VISION_MODEL_ID: z.string().min(1),
  /** Per-case cap on LLM tokens (input + output). */
  LLM_TOKEN_BUDGET_PER_CASE: z.coerce.number().int().positive(),
  SSM_TAVILY_KEY: z.string().optional(),
  SSM_SARVAM_KEY: z.string().optional(),
  /** Calling provider for AI quote calls (docs/CALLING_SETUP.md). */
  CALLING_PROVIDER: z.enum(['omnidimension', 'twilio']).default('omnidimension'),
  /** SSM parameter (String) holding the JSON list of OmniDimension accounts; see parseOmniAccounts. */
  /** SSM parameter (String) with the merchant directory JSON; see parseDirectory. Absent = no directory. */
  SSM_DEMO_MERCHANTS: z.string().optional(),
  SSM_OMNIDIM_ACCOUNTS: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().regex(/^AC[0-9a-f]{32}$/).optional(),
  SSM_TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),
  /** Secrets Manager secret shared with the WhatsApp gateway; absent = WhatsApp not configured. */
  GATEWAY_SECRET_ARN: z.string().optional(),
}).refine((e) => !!e.APP_BASE_URL !== !!e.SSM_APP_BASE_URL, { message: 'Set exactly one of APP_BASE_URL or SSM_APP_BASE_URL', path: ['APP_BASE_URL'] });

export type AppConfig = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const r = Env.safeParse(env);
  if (!r.success) {
    throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return r.data;
}
