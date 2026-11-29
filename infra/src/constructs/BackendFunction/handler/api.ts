import { ApiHandler, buildRuntime, createRouter } from '@findmydeal/backend';

const runtime = buildRuntime();

/** HTTP API entry point (API Gateway v2; JWT on buyer routes, token on public routes, shared secret on internal routes). */
export const handler: ApiHandler = createRouter(runtime.svc, runtime.cases, runtime.gatewaySecret, runtime.calls);
