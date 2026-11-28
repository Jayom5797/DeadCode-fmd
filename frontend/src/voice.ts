import { api, ApiError, toBase64 } from './api';

/** Longest clip sent to the speech service (its REST endpoint accepts under 30 s). */
export const MAX_RECORD_MS = 28_000;

export interface Recording { stop(): Promise<Blob> }

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record audio. Type your request instead.');
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
    throw new Error('Microphone access was blocked. Allow the microphone in your browser settings, or type your request.');
  }
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start();
  const timer = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, MAX_RECORD_MS);
  return {
    stop: () => new Promise<Blob>((resolve) => {
      const done = (): void => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' })); };
      if (rec.state === 'inactive') done(); else { rec.onstop = done; rec.stop(); }
    }),
  };
}

export interface Transcript { text: string; provider: string }

/** Server speech-to-text (Indian-language model). Throws ApiError NOT_CONFIGURED when not set up. */
export async function transcribe(blob: Blob, languageCode: string | null): Promise<Transcript> {
  const r = await api.post<{ text: string; provider: string }>('/speech', { audioBase64: toBase64(await blob.arrayBuffer()), mimeType: blob.type.split(';')[0] || 'audio/webm', languageCode });
  return { text: r.text, provider: r.provider };
}

type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

/** Browser speech recognition, used only when the server speech service is not configured. Quality varies by browser. */
export function browserRecognizer(lang: string): { start(onText: (t: string) => void): Promise<string>; stop(): void } | null {
  const Ctor = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
  if (!Ctor) return null;
  const r = new Ctor();
  r.lang = lang; r.interimResults = true; r.continuous = true;
  return {
    start: (onText) => new Promise((resolve, reject) => {
      let text = '';
      r.onresult = (e) => { text = Array.from(e.results).map((x) => x[0].transcript).join(' ').trim(); onText(text); };
      r.onerror = (e) => reject(new Error(e.error === 'not-allowed' ? 'Microphone access was blocked.' : `Speech recognition error: ${e.error}`));
      r.onend = () => resolve(text);
      r.start();
    }),
    stop: () => r.stop(),
  };
}

export const isNotConfigured = (e: unknown): boolean => e instanceof ApiError && e.code === 'NOT_CONFIGURED';

// ---------- Spoken replies (browser text-to-speech; text is always shown too) ----------

const SPEAK_KEY = 'fmd.speak';
export const speakEnabled = (): boolean => localStorage.getItem(SPEAK_KEY) === '1';
export const setSpeakEnabled = (on: boolean): void => { localStorage.setItem(SPEAK_KEY, on ? '1' : '0'); if (!on && 'speechSynthesis' in window) speechSynthesis.cancel(); };

/** Speaks a short prompt if the buyer turned it on. Uses a Hindi voice for Devanagari text when the device has one. */
export function speak(text: string): void {
  if (!speakEnabled() || !('speechSynthesis' in window) || !text.trim()) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 300));
  u.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN';
  speechSynthesis.speak(u);
}
