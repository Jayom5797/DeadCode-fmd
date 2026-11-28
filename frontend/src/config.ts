/** Runtime configuration written by the deployment to /config.json (no build-time secrets). */
export interface AppConfig {
  readonly region: string;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
}

let cached: Promise<AppConfig> | null = null;

export function loadConfig(): Promise<AppConfig> {
  cached ??= fetch('/config.json', { cache: 'no-store' }).then(async (r) => {
    if (!r.ok) throw new Error(`Configuration missing (HTTP ${r.status}). The app is not deployed correctly.`);
    const c = (await r.json()) as Partial<AppConfig>;
    if (!c.region || !c.userPoolId || !c.userPoolClientId) throw new Error('Configuration is incomplete. Redeploy the app.');
    return c as AppConfig;
  });
  return cached;
}
