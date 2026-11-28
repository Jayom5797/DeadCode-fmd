import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GoogleMaps } from '../adapters/maps';
import { SecretReader } from '../adapters/secrets';
import { SarvamSpeechToText } from '../adapters/speech';
import { DynamoCaseRepository, S3EvidenceStore } from '../adapters/storage';
import { UnconfiguredTelephony } from '../adapters/telephony';
import { TavilySearch } from '../adapters/webSearch';
import { GatewayMessenger, UnconfiguredMessenger } from '../adapters/whatsapp';
import { ProcurementService } from '../app/procurement';
import { loadConfig } from '../config';
import { notConfigured } from '../errors';
import { BedrockStructuredLlm } from '../interpretation/llm';
import { CaseService } from '../session/caseService';
import { randomIds, systemClock } from '../session/ports';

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
    maps: new GoogleMaps(() => secrets.get('Google Maps', 'SSM_GOOGLE_MAPS_KEY', cfg.SSM_GOOGLE_MAPS_KEY)),
    speech: new SarvamSpeechToText(() => secrets.get('Speech-to-text (Sarvam)', 'SSM_SARVAM_KEY', cfg.SSM_SARVAM_KEY)),
    telephony: new UnconfiguredTelephony(),
    messenger: cfg.GATEWAY_SECRET_ARN ? new GatewayMessenger({ baseUrl: appBaseUrl, secret: readGatewaySecret }) : new UnconfiguredMessenger(),
  }, { llmTokenBudgetPerCase: cfg.LLM_TOKEN_BUDGET_PER_CASE, appBaseUrl });
  return { cfg, cases, svc, repo, gatewaySecret: readGatewaySecret };
}
