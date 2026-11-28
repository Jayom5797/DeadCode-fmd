import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import pino from 'pino';
import { DynamoKeyValueStore } from './authState.js';
import { loadConfig } from './config.js';
import { createForwarder } from './forwarder.js';
import { createGatewayServer } from './server.js';
import { SessionManager } from './sessions.js';

const cfg = loadConfig();
const logger = pino({ level: cfg.LOG_LEVEL });
// Baileys is chatty at info level; keep its own logs to warnings.
const baileysLogger = logger.child({ component: 'baileys' }, { level: 'warn' });

const once = <T>(fn: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= fn().catch((e) => { p = null; throw e; }));
};

const secret = once(async () => {
  const r = await new SecretsManagerClient({ region: cfg.AWS_REGION }).send(new GetSecretValueCommand({ SecretId: cfg.GATEWAY_SECRET_ARN }));
  if (!r.SecretString) throw new Error('Gateway secret is empty');
  return r.SecretString;
});
const backendBaseUrl = once(async () => {
  const r = await new SSMClient({ region: cfg.AWS_REGION }).send(new GetParameterCommand({ Name: cfg.SSM_APP_BASE_URL }));
  if (!r.Parameter?.Value) throw new Error('App base URL parameter is empty');
  return r.Parameter.Value;
});

const verifier = CognitoJwtVerifier.create({ userPoolId: cfg.USER_POOL_ID, clientId: cfg.USER_POOL_CLIENT_ID, tokenUse: 'id' });
const store = new DynamoKeyValueStore(DynamoDBDocumentClient.from(new DynamoDBClient({ region: cfg.AWS_REGION })), cfg.TABLE_NAME);
const manager = new SessionManager(store, baileysLogger);
const forward = createForwarder({ backendBaseUrl, secret, logger });
manager.on('message', (m) => { void forward(m); });

const { http } = createGatewayServer({ manager, verify: async (t) => String((await verifier.verify(t)).sub), internalSecret: secret, logger });
http.listen(cfg.PORT, () => logger.info({ port: cfg.PORT }, 'whatsapp gateway listening'));

manager.restoreAll().then((n) => logger.info({ sessions: n }, 'restored sessions')).catch((e) => logger.error({ err: e }, 'session restore failed'));

const shutdown = (signal: string): void => {
  logger.info({ signal }, 'shutting down');
  http.close();
  manager.shutdown().finally(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
