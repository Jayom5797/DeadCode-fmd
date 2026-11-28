import { buildRuntime, createInboundHandler, InboundHandler } from '@findmydeal/backend';

const runtime = buildRuntime();

/** SNS subscriber for WhatsApp events from AWS End User Messaging Social. */
export const handler: InboundHandler = createInboundHandler(runtime.svc, runtime.media);
