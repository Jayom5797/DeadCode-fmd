/**
 * Speech-to-text benchmark on the buyer's own recordings.
 *
 *   SARVAM_API_KEY=... npx projen bench:voice <clips-dir>
 *
 * <clips-dir>/manifest.json: [{ "file": "c01.webm", "language": "hinglish|hindi|marathi|english",
 *   "reference": "exact words spoken", "terms": ["100 mm", "SS 304", "300"] }]
 * Prints per-clip and per-language WER, domain-term recall and latency. Results decide the
 * production provider (docs/ARCHITECTURE.md, "Voice candidates").
 */
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { termRecall, wordErrorRate } from './wer';
import { SarvamSpeechToText, SpeechToText } from '../adapters/speech';

const Manifest = z.array(z.object({
  file: z.string().min(1),
  language: z.enum(['hinglish', 'hindi', 'marathi', 'english']),
  reference: z.string().min(1),
  terms: z.array(z.string()).default([]),
}));

const MIME: Record<string, string> = { '.webm': 'audio/webm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.opus': 'audio/ogg' };
const LANG_CODE: Record<string, string | null> = { hinglish: null, hindi: 'hi-IN', marathi: 'mr-IN', english: 'en-IN' };

async function run(dir: string, providers: Record<string, SpeechToText>): Promise<void> {
  const clips = Manifest.parse(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')));
  const rows: { provider: string; language: string; wer: number; recall: number; ms: number }[] = [];
  for (const [name, stt] of Object.entries(providers)) {
    for (const c of clips) {
      const audio = new Uint8Array(fs.readFileSync(path.join(dir, c.file)));
      const t0 = Date.now();
      try {
        const r = await stt.transcribe(audio, MIME[path.extname(c.file).toLowerCase()] ?? 'application/octet-stream', LANG_CODE[c.language]);
        const row = { provider: name, language: c.language, wer: wordErrorRate(c.reference, r.text), recall: termRecall(c.terms, r.text), ms: Date.now() - t0 };
        rows.push(row);
        console.log(`${name}\t${c.file}\t${c.language}\tWER ${row.wer.toFixed(2)}\tterms ${(row.recall * 100).toFixed(0)}%\t${row.ms} ms\t${r.text}`);
      } catch (e) {
        console.log(`${name}\t${c.file}\t${c.language}\tFAILED\t${(e as Error).message}`);
      }
    }
  }
  console.log('\nSummary (mean):');
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(`${r.provider}\t${r.language}`, [...(groups.get(`${r.provider}\t${r.language}`) ?? []), r]);
  for (const [k, g] of groups) {
    const mean = (f: (x: (typeof g)[number]) => number): number => g.reduce((s, x) => s + f(x), 0) / g.length;
    console.log(`${k}\tclips ${g.length}\tWER ${mean((x) => x.wer).toFixed(3)}\tterms ${(mean((x) => x.recall) * 100).toFixed(0)}%\t${mean((x) => x.ms).toFixed(0)} ms`);
  }
}

const dir = process.argv[2];
if (!dir) { console.error('Usage: npx projen bench:voice <clips-dir>'); process.exit(2); }
const providers: Record<string, SpeechToText> = {};
if (process.env.SARVAM_API_KEY) { const k = process.env.SARVAM_API_KEY; providers.sarvam = new SarvamSpeechToText(async () => k); }
if (!Object.keys(providers).length) { console.error('Set SARVAM_API_KEY (more providers can be added in src/bench/voiceBenchmark.ts).'); process.exit(2); }
run(dir, providers).catch((e) => { console.error(`Benchmark failed: ${(e as Error).message}`); process.exit(1); });
