import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetWhatsAppMessageMediaCommand, SendWhatsAppMessageCommand, SocialMessagingClient } from '@aws-sdk/client-socialmessaging';
import { z } from 'zod';
import { AppError, notConfigured } from '../errors';

export interface WhatsAppSettings {
  readonly phoneNumberId: string | undefined;
  readonly metaApiVersion: string | undefined;
  readonly rfqTemplate: string | undefined;
  readonly templateLanguage: string | undefined;
}

/** Messaging port. Template messages start conversations; free text only inside the 24-hour window Meta allows. */
export interface Messenger {
  sendTemplate(toE164: string, bodyParams: readonly string[]): Promise<string>;
  sendText(toE164: string, text: string): Promise<string>;
}

/**
 * AWS End User Messaging Social (WhatsApp). The message blob is a Meta Cloud API message object.
 * https://docs.aws.amazon.com/social-messaging/latest/APIReference/API_SendWhatsAppMessage.html
 */
export class EndUserMessagingWhatsApp implements Messenger {
  constructor(private readonly client: SocialMessagingClient, private readonly s: WhatsAppSettings) {}

  sendTemplate(toE164: string, bodyParams: readonly string[]): Promise<string> {
    if (!this.s.rfqTemplate || !this.s.templateLanguage) throw notConfigured('WhatsApp RFQ template', 'WHATSAPP_RFQ_TEMPLATE and WHATSAPP_TEMPLATE_LANGUAGE');
    return this.send({
      messaging_product: 'whatsapp',
      to: toE164.replace('+', ''),
      type: 'template',
      template: { name: this.s.rfqTemplate, language: { code: this.s.templateLanguage }, components: [{ type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text })) }] },
    });
  }

  sendText(toE164: string, text: string): Promise<string> {
    return this.send({ messaging_product: 'whatsapp', to: toE164.replace('+', ''), type: 'text', text: { preview_url: true, body: text } });
  }

  private async send(message: object): Promise<string> {
    if (!this.s.phoneNumberId || !this.s.metaApiVersion) throw notConfigured('WhatsApp', 'WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_META_API_VERSION');
    try {
      const r = await this.client.send(new SendWhatsAppMessageCommand({
        originationPhoneNumberId: this.s.phoneNumberId,
        metaApiVersion: this.s.metaApiVersion,
        message: new TextEncoder().encode(JSON.stringify(message)),
      }));
      if (!r.messageId) throw new Error('no messageId returned');
      return r.messageId;
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('EXTERNAL_API', `WhatsApp send failed: ${(e as Error).message}`, 'Check the WhatsApp number setup and try again');
    }
  }
}

// ---------- Inbound media ----------

/** Largest dealer attachment read as a quotation (Bedrock document/image limits are higher; this bounds cost). */
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

export interface MediaFetcher { fetch(mediaId: string): Promise<{ body: Uint8Array; mimeType: string }> }

/**
 * Downloads WhatsApp media from Meta into the uploads bucket, then reads it back.
 * https://docs.aws.amazon.com/social-messaging/latest/APIReference/API_GetWhatsAppMessageMedia.html
 */
export class WhatsAppMediaFetcher implements MediaFetcher {
  constructor(
    private readonly client: SocialMessagingClient,
    private readonly s3: S3Client,
    private readonly bucket: string,
    private readonly phoneNumberId: string | undefined,
  ) {}

  async fetch(mediaId: string): Promise<{ body: Uint8Array; mimeType: string }> {
    if (!this.phoneNumberId) throw notConfigured('WhatsApp', 'WHATSAPP_PHONE_NUMBER_ID');
    if (!/^[A-Za-z0-9]{1,100}$/.test(mediaId)) throw new AppError('VALIDATION', 'Invalid WhatsApp media id', 'Ignore this message');
    const key = `whatsapp-media/${mediaId}`;
    let mimeType: string;
    try {
      const r = await this.client.send(new GetWhatsAppMessageMediaCommand({ mediaId, originationPhoneNumberId: this.phoneNumberId, destinationS3File: { bucketName: this.bucket, key } }));
      mimeType = r.mimeType ?? 'application/octet-stream';
      if ((r.fileSize ?? 0) * 1024 > MAX_MEDIA_BYTES) throw new AppError('VALIDATION', 'Attachment is larger than 4 MB', 'Ask the dealer to send a smaller photo or a one-page PDF');
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('EXTERNAL_API', `WhatsApp media download failed: ${(e as Error).message}`, 'Ask the dealer to resend, or forward it into the case');
    }
    const obj = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!obj.Body) throw new AppError('EXTERNAL_API', 'Downloaded media is empty', 'Ask the dealer to resend');
    return { body: await obj.Body.transformToByteArray(), mimeType: mimeType.split(';')[0] };
  }
}

// ---------- Inbound (SNS event destination) ----------

const SnsEnvelope = z.object({ whatsAppWebhookEntry: z.string(), messageId: z.string(), message_timestamp: z.string() });

const WebhookEntry = z.object({
  changes: z.array(z.object({
    value: z.object({
      messages: z.array(z.object({
        from: z.string(),
        id: z.string(),
        timestamp: z.string(),
        type: z.string(),
        text: z.object({ body: z.string() }).optional(),
        image: z.object({ id: z.string(), mime_type: z.string(), caption: z.string().optional() }).optional(),
        document: z.object({ id: z.string(), mime_type: z.string(), filename: z.string().optional(), caption: z.string().optional() }).optional(),
      })).optional(),
    }),
  })),
});

export interface InboundMessage {
  readonly fromE164: string;
  readonly waMessageId: string;
  readonly at: string;
  readonly text: string | null;
  readonly media: { readonly id: string; readonly mimeType: string; readonly filename: string | null } | null;
  readonly type: string;
}

/**
 * Parses one SNS message body from End User Messaging Social.
 * Format: https://docs.aws.amazon.com/social-messaging/latest/userguide/managing-event-destination-dlrs.html
 * Status updates (sent/delivered/read) carry no messages and return [].
 */
export function parseInbound(snsMessage: string): InboundMessage[] {
  const env = SnsEnvelope.parse(JSON.parse(snsMessage));
  const entry = WebhookEntry.parse(JSON.parse(env.whatsAppWebhookEntry));
  return entry.changes.flatMap((c) => (c.value.messages ?? []).map((m): InboundMessage => {
    const media = m.image ? { id: m.image.id, mimeType: m.image.mime_type, filename: null } : m.document ? { id: m.document.id, mimeType: m.document.mime_type, filename: m.document.filename ?? null } : null;
    return {
      fromE164: `+${m.from.replace(/^\+/, '')}`,
      waMessageId: m.id,
      at: new Date(Number(m.timestamp) * 1000).toISOString(),
      text: m.text?.body ?? m.image?.caption ?? m.document?.caption ?? null,
      media,
      type: m.type,
    };
  }));
}
