import type { SNSEvent } from 'aws-lambda';
import { parseInbound } from '../adapters/whatsapp';
import { ProcurementService } from '../app/procurement';
import { AppError } from '../errors';

/**
 * SNS subscriber for WhatsApp events. Each dealer text message is routed to the open case
 * that contacted that number. Media download (GetWhatsAppMessageMedia) is not implemented yet;
 * media messages are logged and the dealer's caption, if any, is ingested (docs/PENDING.md).
 * Failures are logged and rethrown so SNS retries and the DLQ captures them.
 */
export type InboundHandler = (event: SNSEvent) => Promise<void>;

export function createInboundHandler(svc: ProcurementService): InboundHandler {
  return async function handle(event: SNSEvent): Promise<void> {
    for (const record of event.Records) {
      const messages = parseInbound(record.Sns.Message);
      for (const m of messages) {
        const route = await svc.routeInbound(m.fromE164);
        if (!route) {
          console.warn(JSON.stringify({ level: 'warn', msg: 'inbound from unknown number', waMessageId: m.waMessageId }));
          continue;
        }
        if (m.media) console.warn(JSON.stringify({ level: 'warn', msg: 'media not ingested', type: m.type, caseId: route.caseId, waMessageId: m.waMessageId }));
        if (!m.text) continue;
        try {
          await svc.ingestDealerMessage(route.caseId, { kind: 'system', component: 'whatsapp-inbound' }, route.dealerId, m.text);
        } catch (e) {
          console.error(JSON.stringify({ level: 'error', msg: 'inbound ingest failed', caseId: route.caseId, code: e instanceof AppError ? e.code : 'UNKNOWN', error: (e as Error).message }));
          if (!(e instanceof AppError) || e.code === 'EXTERNAL_API' || e.code === 'CONFLICT') throw e;
        }
      }
    }
  };
}
