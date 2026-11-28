import { z } from 'zod';

/** Gateway settings from the environment (written by the EC2 user data). Validated once at start. */
const Env = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  AWS_REGION: z.string().min(1),
  TABLE_NAME: z.string().min(1),
  USER_POOL_ID: z.string().min(1),
  USER_POOL_CLIENT_ID: z.string().min(1),
  /** Secrets Manager secret shared with the backend Lambda for internal calls. */
  GATEWAY_SECRET_ARN: z.string().min(1),
  /** SSM parameter holding the public app URL; the backend's inbound endpoint lives under it. */
  SSM_APP_BASE_URL: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type GatewayConfig = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const r = Env.safeParse(env);
  if (!r.success) throw new Error(`Invalid gateway configuration: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

/** Path prefix behind CloudFront; the same distribution serves the web app and the API. */
export const BASE_PATH = '/wa';
export const SOCKET_PATH = `${BASE_PATH}/socket.io`;
