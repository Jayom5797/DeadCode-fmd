import { z } from 'zod';

/**
 * Runtime configuration from environment variables, validated once.
 * Integration secrets are SSM SecureString parameter NAMES, not values; values are read at call time.
 * Anything optional and absent makes its adapter throw NOT_CONFIGURED when used.
 */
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
  SSM_GOOGLE_MAPS_KEY: z.string().optional(),
  SSM_SARVAM_KEY: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_META_API_VERSION: z.string().regex(/^v\d+\.\d+$/).optional(),
  WHATSAPP_RFQ_TEMPLATE: z.string().optional(),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().optional(),
}).refine((e) => !!e.APP_BASE_URL !== !!e.SSM_APP_BASE_URL, { message: 'Set exactly one of APP_BASE_URL or SSM_APP_BASE_URL', path: ['APP_BASE_URL'] });

export type AppConfig = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const r = Env.safeParse(env);
  if (!r.success) {
    throw new Error(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return r.data;
}
