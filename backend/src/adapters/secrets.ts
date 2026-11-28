import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { AppError, notConfigured } from '../errors';

/** Reads SecureString parameters on demand, cached for the life of the Lambda container. */
export class SecretReader {
  private readonly cache = new Map<string, Promise<string>>();
  constructor(private readonly ssm: SSMClient) {}

  /** `parameterName` comes from config; undefined means the integration is not set up. */
  get(integration: string, setting: string, parameterName: string | undefined): Promise<string> {
    if (!parameterName) return Promise.reject(notConfigured(integration, setting));
    let p = this.cache.get(parameterName);
    if (!p) {
      p = this.ssm.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }))
        .then((r) => {
          const v = r.Parameter?.Value;
          if (!v) throw notConfigured(integration, `SSM parameter ${parameterName}`);
          return v;
        })
        .catch((e: unknown) => {
          this.cache.delete(parameterName);
          if (e instanceof AppError) throw e;
          if ((e as { name?: string }).name === 'ParameterNotFound') throw notConfigured(integration, `SSM parameter ${parameterName}`);
          throw new AppError('EXTERNAL_API', `Could not read ${integration} credentials`, 'Check SSM permissions', { parameterName });
        });
      this.cache.set(parameterName, p);
    }
    return p;
  }
}

export type SecretSource = () => Promise<string>;
