import { notConfigured } from '../errors';

/**
 * Outbound calling port for the calling agent. Provider not chosen yet (Exotel / Plivo /
 * Amazon Connect; needs Indian KYC and a legal view on automated B2B calls). See docs/PENDING.md.
 */
export interface CallRequest {
  readonly toE164: string;
  /** Spoken first: who is calling, on whose behalf, that it is an AI, and that the call is recorded. */
  readonly disclosure: string;
  readonly script: CallScript;
  readonly callbackRef: string;
}

export interface CallScript {
  readonly language: string;
  readonly items: readonly { readonly lineId: string; readonly description: string; readonly quantity: number; readonly targetPaise: number; readonly walkAwayPaise: number }[];
  readonly askFor: readonly string[];
}

export interface Telephony { startCall(req: CallRequest): Promise<{ callId: string }> }

export class UnconfiguredTelephony implements Telephony {
  startCall(): Promise<{ callId: string }> {
    return Promise.reject(notConfigured('Calling agent telephony', 'a telephony provider (pending owner decision)'));
  }
}
