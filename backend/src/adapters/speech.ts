import { z } from 'zod';
import { AppError } from '../errors';
import { SecretSource } from './secrets';

export interface Transcription { readonly text: string; readonly languageCode: string | null; readonly provider: string }

/** Speech-to-text port. Provider is chosen by the benchmark in docs/ARCHITECTURE.md. */
export interface SpeechToText {
  transcribe(audio: Uint8Array, mimeType: string, languageCode: string | null): Promise<Transcription>;
  /** True when the provider is configured; lets the app pick browser speech up front instead of after a failed recording. */
  available(): Promise<boolean>;
}

export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

const SarvamResponse = z.object({ transcript: z.string(), language_code: z.string().nullable().optional() });

/**
 * Sarvam Saaras v4 in "codemix" mode: English words stay English, Indic words stay in native script.
 * REST endpoint is for clips under 30 seconds. https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe
 */
export class SarvamSpeechToText implements SpeechToText {
  constructor(private readonly apiKey: SecretSource, private readonly fetchImpl: typeof fetch = fetch) {}

  async available(): Promise<boolean> {
    try { await this.apiKey(); return true; } catch (e) {
      if (e instanceof AppError && e.code === 'NOT_CONFIGURED') return false;
      throw e;
    }
  }

  async transcribe(audio: Uint8Array, mimeType: string, languageCode: string | null): Promise<Transcription> {
    if (audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES) throw new AppError('VALIDATION', 'Audio must be between 1 byte and 5 MB', 'Record a shorter clip');
    const key = await this.apiKey();
    const form = new FormData();
    form.append('file', new Blob([audio as BlobPart], { type: mimeType }), 'audio');
    form.append('model', 'saaras:v4');
    form.append('mode', 'codemix');
    form.append('language_code', languageCode ?? 'unknown');
    let res: Response;
    try {
      res = await this.fetchImpl('https://api.sarvam.ai/speech-to-text', { method: 'POST', headers: { 'api-subscription-key': key }, body: form, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new AppError('EXTERNAL_API', `Speech service unreachable: ${(e as Error).message}`, 'Type your request instead, or try again');
    }
    const body = await res.text();
    if (!res.ok) throw new AppError('EXTERNAL_API', `Speech service returned HTTP ${res.status}`, 'Type your request instead, or try again', { body: body.slice(0, 300) });
    const parsed = SarvamResponse.safeParse(JSON.parse(body));
    if (!parsed.success) throw new AppError('EXTERNAL_API', 'Speech service response had an unexpected shape', 'Report this; the API may have changed');
    if (!parsed.data.transcript.trim()) throw new AppError('VALIDATION', 'No speech was recognised', 'Speak closer to the microphone or type your request');
    return { text: parsed.data.transcript.trim(), languageCode: parsed.data.language_code ?? null, provider: 'sarvam:saaras:v4:codemix' };
  }
}
