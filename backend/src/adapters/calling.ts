import twilio from 'twilio';
import { z } from 'zod';
import { AppError, notConfigured } from '../errors';
import { SecretSource } from './secrets';

export type CallingProviderName = 'omnidimension' | 'twilio';
export type CallLanguage = 'hi' | 'mr' | 'en';

/** Everything a provider needs to place one quote call. Prices and buyer limits are never sent. */
export interface CallBrief {
  readonly caseId: string;
  readonly quoteCallId: string;
  readonly toE164: string;
  readonly dealerName: string;
  readonly buyerName: string;
  readonly language: CallLanguage;
  /** Spoken first: an AI is calling on the buyer's behalf, and the call is recorded. */
  readonly disclosure: string;
  readonly itemName: string;
  readonly quantity: string;
  readonly specifications: string;
  /** Where the goods go (buyer's area and city), so the dealer can quote transport. Never the buyer's limits. */
  readonly deliveryLocation: string;
}

export interface DispatchResult {
  readonly provider: CallingProviderName;
  readonly externalCallId: string;
  /** Which OmniDimension account placed the call (round robin); null for Twilio. */
  readonly account: string | null;
}

export interface CallingProvider {
  readonly name: CallingProviderName;
  dispatch(brief: CallBrief): Promise<DispatchResult>;
}

/** Values the provider's own model reports after the call. Shown labelled; never used for comparison without our own grounded extraction. */
export const OMNIDIM_EXTRACTED_VARIABLES = [
  { key: 'is_available', prompt: 'Does the dealer have the requested item available? Answer yes, no or unclear.' },
  { key: 'unit_price', prompt: 'Final price per unit the dealer offered, in rupees, exactly as said: their best price if they gave a lower one when asked. Empty if not quoted.' },
  { key: 'first_price', prompt: 'First price per unit the dealer quoted before being asked for their best price, in rupees. Empty if not quoted.' },
  { key: 'moq', prompt: 'Minimum order quantity the dealer stated, as a number. Empty if not stated.' },
  { key: 'delivery_days', prompt: 'Delivery time the dealer stated, in days. Empty if not stated.' },
  { key: 'gst', prompt: 'What the dealer said about GST: included, extra, or the rate. Empty if not stated.' },
  { key: 'transport', prompt: 'What the dealer said about transport or freight charges. Empty if not stated.' },
  { key: 'dispatch_from', prompt: 'Place the dealer said the goods are dispatched from, or where their shop is. Empty if not stated.' },
  { key: 'payment_terms', prompt: 'Payment terms the dealer stated, e.g. advance percent. Empty if not stated.' },
] as const;

/** Every call can switch to the dealer's preferred language; the first entry is the opening language. */
const LANGUAGES: Record<CallLanguage, string[]> = { hi: ['Hindi', 'Marathi', 'English'], mr: ['Marathi', 'Hindi', 'English'], en: ['English', 'Hindi', 'Marathi'] };

// ---------- OmniDimension ----------

export interface OmniAccount {
  readonly name: string;
  readonly apiKey: SecretSource;
  readonly agentId: number;
  /** Omit to use OmniDimension's default number (prototyping). */
  readonly fromNumberId: number | null;
}

const OmniDispatchReply = z.object({ success: z.boolean().optional(), status: z.string().optional(), requestId: z.union([z.number(), z.string()]) });
/** Messages that mean "this account is out of calls/credit" rather than "this request is wrong". UNVERIFIED: exact OmniDimension wording. */
const LIMIT_PATTERN = /limit|quota|credit|balance|exceed|insufficient|plan/i;
const OMNIDIM_TIMEOUT_MS = 15_000;

/**
 * OmniDimension voice agent: POST https://omnidim.io/api/v1/calls/dispatch (Bearer key).
 * https://docs.omnidim.io/docs/api-reference/calls/dispatchCall
 * Round robin over several accounts: each call starts at the next account; an account that reports a
 * usage limit is skipped and the next one tried. The post-call webhook is set per call.
 */
export class OmniDimensionProvider implements CallingProvider {
  readonly name = 'omnidimension' as const;
  private next = 0;

  /** accounts: a fixed list, or a loader (e.g. from SSM) so accounts can be added without a deploy. */
  constructor(
    private readonly accountSource: readonly OmniAccount[] | (() => Promise<readonly OmniAccount[]>),
    private readonly webhookUrl: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async dispatch(b: CallBrief): Promise<DispatchResult> {
    const accounts = typeof this.accountSource === 'function' ? await this.accountSource() : this.accountSource;
    if (!accounts.length) throw notConfigured('Calling agent (OmniDimension)', 'SSM /findmydeal/dev/omnidim-accounts (docs/CALLING_SETUP.md)');
    const start = this.next % accounts.length;
    this.next = (start + 1) % accounts.length;
    const limited: string[] = [];
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[(start + i) % accounts.length];
      const r = await this.tryAccount(acc, b);
      if (r.kind === 'ok') return { provider: 'omnidimension', externalCallId: r.id, account: acc.name };
      limited.push(`${acc.name}: ${r.message}`);
    }
    throw new AppError('LIMIT_EXCEEDED', 'All calling accounts have reached their limit', 'Try later, add another OmniDimension account, or call the dealer yourself and save the call notes', { accounts: limited });
  }

  private async tryAccount(acc: OmniAccount, b: CallBrief): Promise<{ kind: 'ok'; id: string } | { kind: 'limited'; message: string }> {
    const body = {
      agent_id: acc.agentId,
      to_number: b.toE164,
      ...(acc.fromNumberId !== null ? { from_number_id: acc.fromNumberId } : {}),
      call_context: {
        dealer_name: b.dealerName,
        buyer_name: b.buyerName,
        item_name: b.itemName,
        quantity: b.quantity,
        specifications: b.specifications,
        disclosure: b.disclosure,
        language: b.language,
        delivery_location: b.deliveryLocation,
      },
      metadata: { case_id: b.caseId, quote_call_id: b.quoteCallId, account: acc.name },
      __languages: LANGUAGES[b.language],
      __post_call_actions: {
        webhook: {
          enabled: true,
          url: await this.webhookUrl(),
          include: ['summary', 'extracted_variables', 'fullConversation'],
          extracted_variables: OMNIDIM_EXTRACTED_VARIABLES,
          trigger_call_statuses: ['completed', 'voicemail_detected', 'failed', 'no-answer', 'busy', 'canceled'],
        },
      },
    };
    let res: Response;
    try {
      res = await this.fetchImpl('https://omnidim.io/api/v1/calls/dispatch', {
        method: 'POST', headers: { 'authorization': `Bearer ${await acc.apiKey()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(OMNIDIM_TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('EXTERNAL_API', `Calling service unreachable: ${(e as Error).message}`, 'Try again in a minute');
    }
    const text = await res.text();
    if (res.ok) {
      const parsed = OmniDispatchReply.safeParse(safeJson(text));
      if (!parsed.success) throw new AppError('EXTERNAL_API', 'Calling service reply had an unexpected shape', 'Report this; the API may have changed', { body: text.slice(0, 300) });
      return { kind: 'ok', id: String(parsed.data.requestId) };
    }
    if (res.status === 429 || res.status === 402 || (res.status >= 400 && res.status < 500 && LIMIT_PATTERN.test(text))) {
      return { kind: 'limited', message: `HTTP ${res.status} ${text.slice(0, 160)}` };
    }
    if (res.status === 401 || res.status === 403) throw new AppError('NOT_CONFIGURED', `Calling account ${acc.name} rejected its API key`, 'Check the OmniDimension API key in SSM', { status: res.status });
    if (res.status === 400 || res.status === 422) throw new AppError('VALIDATION', `Calling service refused the call: ${text.slice(0, 200)}`, 'Check the dealer\'s phone number (with country code) and the agent id');
    throw new AppError('EXTERNAL_API', `Calling service returned HTTP ${res.status}`, 'Try again in a minute', { body: text.slice(0, 300) });
  }
}

/** Post-call webhook body (https://docs.omnidim.io/docs/api-reference/webhook-payload). Unknown fields are kept in the raw payload. */
export const OmniWebhook = z.object({
  call_id: z.union([z.number(), z.string()]),
  call_request_id: z.union([z.number(), z.string()]).nullable().optional(),
  call_status: z.string(),
  to_number: z.string().optional(),
  // Absent values arrive as false or null.
  recording_url: z.union([z.string(), z.literal(false), z.null()]).optional(),
  hangup_reason: z.union([z.string(), z.literal(false), z.null()]).optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  call_report: z.object({
    summary: z.string().optional(),
    full_conversation: z.string().optional(),
    extracted_variables: z.record(z.string(), z.unknown()).optional(),
    recording_url: z.union([z.string(), z.literal(false), z.null()]).optional(),
    interactions: z.array(z.object({ user_query: z.string().nullable().optional(), bot_response: z.string().nullable().optional() })).optional(),
  }).optional(),
});
export type OmniWebhook = z.infer<typeof OmniWebhook>;

// ---------- Twilio ----------

export interface TwilioSettings {
  readonly accountSid: string | undefined;
  readonly authToken: SecretSource;
  readonly fromNumber: string | undefined;
  /** Public base URL; webhooks are <base>/api/webhooks/twilio/*. */
  readonly baseUrl: () => Promise<string>;
}

/** Twilio error codes with a buyer-facing meaning. https://www.twilio.com/docs/api/errors */
const TWILIO_ERRORS: Record<number, { message: string; action: string }> = {
  21219: { message: 'Twilio trial accounts can only call verified numbers', action: 'Verify the dealer\'s number in the Twilio console, or upgrade the Twilio account' },
  21211: { message: 'The dealer\'s phone number is not valid for Twilio', action: 'Check the number and its country code' },
  21214: { message: 'The dealer\'s phone number cannot be reached', action: 'Check the number, or contact the dealer another way' },
  21215: { message: 'Twilio is not allowed to call this country', action: 'Enable India in Twilio voice geographic permissions' },
};

/**
 * Twilio fallback: a basic call that speaks the request and captures one spoken answer
 * (<Gather input="speech">). For trial testing; the AI conversation is OmniDimension's job.
 */
export class TwilioProvider implements CallingProvider {
  readonly name = 'twilio' as const;
  constructor(private readonly s: TwilioSettings, private readonly clientFactory: (sid: string, token: string) => ReturnType<typeof twilio> = (sid, token) => twilio(sid, token)) {}

  async dispatch(b: CallBrief): Promise<DispatchResult> {
    if (!this.s.accountSid || !this.s.fromNumber) throw notConfigured('Calling (Twilio)', 'TWILIO_ACCOUNT_SID and TWILIO_PHONE_NUMBER');
    const client = this.clientFactory(this.s.accountSid, await this.s.authToken());
    const base = (await this.s.baseUrl()).replace(/\/$/, '');
    const ref = encodeURIComponent(`${b.caseId}.${b.quoteCallId}.${b.language}`);
    try {
      const call = await client.calls.create({
        to: b.toE164,
        from: this.s.fromNumber,
        url: `${base}/api/webhooks/twilio/twiml?ref=${ref}`,
        method: 'POST',
        statusCallback: `${base}/api/webhooks/twilio/status?ref=${ref}`,
        statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
        statusCallbackMethod: 'POST',
        record: true,
        recordingStatusCallback: `${base}/api/webhooks/twilio/status?ref=${ref}`,
        timeout: 30,
      });
      return { provider: 'twilio', externalCallId: call.sid, account: null };
    } catch (e) {
      const code = (e as { code?: number }).code;
      const known = code ? TWILIO_ERRORS[code] : undefined;
      if (known) throw new AppError('VALIDATION', known.message, known.action, { twilioCode: code });
      if ((e as { status?: number }).status === 401) throw new AppError('NOT_CONFIGURED', 'Twilio rejected the account credentials', 'Check TWILIO_ACCOUNT_SID and the auth token in SSM');
      throw new AppError('EXTERNAL_API', `Twilio call failed: ${(e as Error).message}`, 'Try again in a minute', { twilioCode: code });
    }
  }

  /** Verifies X-Twilio-Signature over the exact public URL and form fields. */
  async verify(signature: string | undefined, url: string, params: Record<string, string>): Promise<boolean> {
    if (!signature) return false;
    return twilio.validateRequest(await this.s.authToken(), signature, url, params);
  }
}

/** Twilio <Say> voices and speech recognition per language. UNVERIFIED: Polly.Aditi and mr-IN speech availability on the account. */
const TWILIO_VOICE: Record<CallLanguage, { voice: 'Polly.Aditi'; say: 'hi-IN' | 'en-IN'; gather: 'hi-IN' | 'mr-IN' | 'en-IN' }> = {
  hi: { voice: 'Polly.Aditi', say: 'hi-IN', gather: 'hi-IN' },
  mr: { voice: 'Polly.Aditi', say: 'hi-IN', gather: 'mr-IN' },
  en: { voice: 'Polly.Aditi', say: 'en-IN', gather: 'en-IN' },
};

/** The question spoken on a Twilio call. Fixed text; never generated by a model. */
export function twilioQuestion(b: Pick<CallBrief, 'itemName' | 'quantity' | 'specifications' | 'language'>): string {
  if (b.language === 'en') return `We need ${b.quantity} of ${b.itemName}, ${b.specifications}. Please tell us after the beep: is it available, the price per piece, minimum order quantity, and delivery time in days.`;
  return `हमें ${b.quantity} ${b.itemName} चाहिए, ${b.specifications}. कृपया बताइए: माल उपलब्ध है या नहीं, एक पीस का रेट, कम से कम कितना ऑर्डर, और डिलीवरी कितने दिन में।`;
}

export function twilioCallTwiml(disclosure: string, question: string, language: CallLanguage, gatherUrl: string): string {
  const v = TWILIO_VOICE[language];
  const r = new twilio.twiml.VoiceResponse();
  r.say({ voice: v.voice, language: v.say }, disclosure);
  const g = r.gather({ input: ['speech'], language: v.gather, speechTimeout: 'auto', timeout: 8, action: gatherUrl, method: 'POST' });
  g.say({ voice: v.voice, language: v.say }, question);
  r.say({ voice: v.voice, language: v.say }, language === 'en' ? 'We did not hear an answer. We will send the details on WhatsApp. Thank you.' : 'जवाब नहीं मिला। हम WhatsApp पर जानकारी भेजेंगे। धन्यवाद।');
  r.hangup();
  return r.toString();
}

export function twilioThanksTwiml(language: CallLanguage): string {
  const v = TWILIO_VOICE[language];
  const r = new twilio.twiml.VoiceResponse();
  r.say({ voice: v.voice, language: v.say }, language === 'en' ? 'Thank you. We will confirm the details on WhatsApp.' : 'धन्यवाद। हम WhatsApp पर पुष्टि करेंगे।');
  r.hangup();
  return r.toString();
}

// ---------- shared ----------

/** Unconfigured placeholder when CALLING_PROVIDER has no credentials. */
export class UnconfiguredCalling implements CallingProvider {
  readonly name = 'omnidimension' as const;
  dispatch(): Promise<DispatchResult> { return Promise.reject(notConfigured('Calling agent', 'CALLING_PROVIDER credentials (docs/CALLING_SETUP.md)')); }
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}
