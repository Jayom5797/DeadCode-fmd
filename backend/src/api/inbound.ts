import type { SNSEvent } from 'aws-lambda';
import { MediaFetcher, parseInbound } from '../adapters/whatsapp';
import { ProcurementService } from '../app/procurement';
import { AppError } from '../errors';

export type InboundHandler = (event: SNSEvent) => Promise<void>;

/** Attachment types the quote reader accepts. */
const READABLE_MEDIA = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

/**
 * SNS subscriber for WhatsApp events. Each dealer message (text, or a photo/PDF quotation) is
 * routed to the open case that contacted that number.
 * Transient failures (AI service, conflicts, media download) are rethrown so SNS/Lambda retry and
 * the dead-letter queue keeps what still fails. Permanent problems are logged with the case id.
 */
export function createInboundHandler(svc: ProcurementService, media: MediaFetcher): InboundHandler {
  return async function handle(event: SNSEvent): Promise<void> {
    for (const record of event.Records) {
      for (const m of parseInbound(record.Sns.Message)) {
        const route = await svc.routeInbound(m.fromE164);
        if (!route) {
          console.warn(JSON.stringify({ level: 'warn', msg: 'inbound from unknown number', waMessageId: m.waMessageId }));
          continue;
        }
        try {
          let attachment: { body: Uint8Array; mimeType: string; filename: string } | undefined;
          if (m.media) {
            if (!READABLE_MEDIA.has(m.media.mimeType)) {
              console.warn(JSON.stringify({ level: 'warn', msg: 'unsupported media type', type: m.media.mimeType, caseId: route.caseId }));
            } else {
              const f = await media.fetch(m.media.id);
              attachment = { body: f.body, mimeType: f.mimeType, filename: m.media.filename ?? `whatsapp-${m.waMessageId.slice(-8)}` };
            }
          }
          if (!m.text && !attachment) continue;
          await svc.ingestDealerMessage(route.caseId, { kind: 'system', component: 'whatsapp-inbound' }, route.dealerId, m.text, attachment);
        } catch (e) {
          console.error(JSON.stringify({ level: 'error', msg: 'inbound ingest failed', caseId: route.caseId, code: e instanceof AppError ? e.code : 'UNKNOWN', error: (e as Error).message }));
          if (!(e instanceof AppError) || e.code === 'EXTERNAL_API' || e.code === 'CONFLICT') throw e;
        }
      }
    }
  };
}
