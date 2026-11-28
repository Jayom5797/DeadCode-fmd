import { ApiHandler, buildRuntime, createRouter } from '@findmydeal/backend';

const runtime = buildRuntime();

/** HTTP API entry point (API Gateway v2, JWT authorizer on all non-public routes). */
export const handler: ApiHandler = createRouter(runtime.svc, runtime.cases);
