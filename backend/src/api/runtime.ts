import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CallsWiring } from './router';
import { CallingProvider, OmniDimensionProvider, TwilioProvider } from '../adapters/calling';
import { OpenStreetMap } from '../adapters/maps';
import { SecretReader } from '../adapters/secrets';
import { SarvamSpeechToText } from '../adapters/speech';
import { DynamoCaseRepository, S3EvidenceStore } from '../adapters/storage';
import { TavilySearch } from '../adapters/webSearch';
import { GatewayMessenger, UnconfiguredMessenger } from '../adapters/whatsapp';
import { QuoteCallService } from '../app/calls';
import { ProcurementService } from '../app/procurement';
import { loadConfig, parseDirectory, parseOmniAccounts } from '../config';
import { AppError, notConfigured } from '../errors';
import { BedrockStructuredLlm } from '../interpretation/llm';
import { CaseService } from '../session/caseService';
import { randomIds, systemClock } from '../session/ports';

/** Identifies FindMyDeal to OpenStreetMap's public services, as their usage policies require. */
export const OSM_USER_AGENT = 'FindMyDeal/0.1 (procurement assistant for Indian small businesses)';

/** Wires real adapters from validated configuration. Created once per Lambda container. */
export function buildRuntime(env: NodeJS.ProcessEnv = process.env) {
  const cfg = loadConfig(env);
  const region = cfg.AWS_REGION;
  const secrets = new SecretReader(new SSMClient({ region }));
  const s3 = new S3Client({ region });
  const repo = new DynamoCaseRepository(DynamoDBDocumentClient.from(new DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } }), cfg.TABLE_NAME);
  const cases = new CaseService(repo, new S3EvidenceStore(s3, cfg.EVIDENCE_BUCKET), systemClock, randomIds);
  const appBaseUrl = cfg.APP_BASE_URL ? async () => cfg.APP_BASE_URL! : () => secrets.get('App base URL', 'SSM_APP_BASE_URL', cfg.SSM_APP_BASE_URL);

  let gatewaySecret: Promise<string> | null = null;
  const readGatewaySecret = (): Promise<string> => {
    const arn = cfg.GATEWAY_SECRET_ARN;
    if (!arn) return Promise.reject(notConfigured('WhatsApp gateway', 'GATEWAY_SECRET_ARN'));
    if (!gatewaySecret) {
      gatewaySecret = new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: arn }))
        .then((r) => { if (!r.SecretString) throw notConfigured('WhatsApp gateway', 'gateway secret value'); return r.SecretString; })
        .catch((e: unknown) => { gatewaySecret = null; throw e; });
    }
    return gatewaySecret;
  };

  const svc = new ProcurementService(cases, repo, {
    llm: new BedrockStructuredLlm(new BedrockRuntimeClient({ region }), cfg.BEDROCK_MODEL_ID, cfg.BEDROCK_VISION_MODEL_ID),
    search: new TavilySearch(() => secrets.get('Web search (Tavily)', 'SSM_TAVILY_KEY', cfg.SSM_TAVILY_KEY)),
    // OpenStreetMap services (no key). Nominatim requires an identifying User-Agent.
    maps: new OpenStreetMap(OSM_USER_AGENT),
    speech: new SarvamSpeechToText(() => secrets.get('Speech-to-text (Sarvam)', 'SSM_SARVAM_KEY', cfg.SSM_SARVAM_KEY)),
    messenger: cfg.GATEWAY_SECRET_ARN ? new GatewayMessenger({ baseUrl: appBaseUrl, secret: readGatewaySecret }) : new UnconfiguredMessenger(),
    directory: () => readDirectory(secrets, cfg.SSM_DEMO_MERCHANTS),
  }, { llmTokenBudgetPerCase: cfg.LLM_TOKEN_BUDGET_PER_CASE, appBaseUrl });
  const twilioProvider = cfg.TWILIO_ACCOUNT_SID ? new TwilioProvider({
    accountSid: cfg.TWILIO_ACCOUNT_SID,
    fromNumber: cfg.TWILIO_PHONE_NUMBER,
    baseUrl: appBaseUrl,
    authToken: () => secrets.get('Twilio', 'SSM_TWILIO_AUTH_TOKEN', cfg.SSM_TWILIO_AUTH_TOKEN),
  }) : null;
  // The webhook URL needs the service (token), and the service needs the provider: resolve lazily.
  let callService: QuoteCallService | null = null;
  const omni = new OmniDimensionProvider(
    async () => {
      if (!cfg.SSM_OMNIDIM_ACCOUNTS) return [];
      const list = await secrets.get('OmniDimension accounts', 'SSM_OMNIDIM_ACCOUNTS', cfg.SSM_OMNIDIM_ACCOUNTS).catch((e: unknown) => {
        if (e instanceof AppError && e.code === 'NOT_CONFIGURED') return '[]';
        throw e;
      });
      let accounts;
      try { accounts = parseOmniAccounts(list); } catch (e) { throw new AppError('NOT_CONFIGURED', (e as Error).message, 'Fix the SSM parameter (docs/CALLING_SETUP.md)'); }
      return accounts.map((a) => ({ name: a.name, agentId: a.agentId, fromNumberId: a.fromNumberId, apiKey: () => secrets.get(`OmniDimension (${a.name})`, a.keyParam, a.keyParam) }));
    },
    () => callService!.omniWebhookUrl(),
  );
  const provider: CallingProvider = cfg.CALLING_PROVIDER === 'twilio' && twilioProvider ? twilioProvider : omni;
  callService = new QuoteCallService(cases, repo, svc, provider, { baseUrl: appBaseUrl, secret: readGatewaySecret });
  const calls: CallsWiring = { service: callService, twilio: twilioProvider, baseUrl: appBaseUrl };
  return { cfg, cases, svc, repo, gatewaySecret: readGatewaySecret, calls };
}

/** Merchant directory from SSM; null when the parameter is not set (the dealer search says so). */
async function readDirectory(secrets: SecretReader, param: string | undefined): Promise<ReturnType<typeof parseDirectory> | null> {
  if (!param) return null;
  let json: string;
  try { json = await secrets.get('Merchant directory', 'SSM_DEMO_MERCHANTS', param); } catch (e) {
    if (e instanceof AppError && e.code === 'NOT_CONFIGURED') return null;
    throw e;
  }
  try { return parseDirectory(json); } catch (e) { throw new AppError('NOT_CONFIGURED', (e as Error).message, 'Fix the SSM parameter /findmydeal/<stage>/demo-merchants'); }
}
