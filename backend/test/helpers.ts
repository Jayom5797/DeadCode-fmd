import { Maps, PlaceCandidate } from '../src/adapters/maps';
import { SpeechToText } from '../src/adapters/speech';
import { MemoryCaseRepository, MemoryEvidenceStore } from '../src/adapters/storage';
import { CallRequest } from '../src/adapters/telephony';
import { WebSearch } from '../src/adapters/webSearch';
import { Messenger } from '../src/adapters/whatsapp';
import { Limits, ProcurementService } from '../src/app/procurement';
import { AppError } from '../src/errors';
import { SearchResult } from '../src/interpretation/extractors';
import { ExtractRequest, ExtractResult, StructuredLlm } from '../src/interpretation/llm';
import { CaseService } from '../src/session/caseService';
import { Clock, IdGenerator } from '../src/session/ports';

/** Returns scripted outputs per purpose but enforces the real schema and grounding checks. */
export class ScriptedLlm implements StructuredLlm {
  readonly calls: string[] = [];
  constructor(private readonly outputs: Record<string, unknown[]>) {}
  async extract<T>(req: ExtractRequest<T>): Promise<ExtractResult<T>> {
    this.calls.push(req.purpose);
    const queue = this.outputs[req.purpose];
    if (!queue?.length) throw new Error(`No scripted output for ${req.purpose}`);
    const value = req.schema.parse(queue.shift());
    const problems = req.verify?.(value) ?? [];
    if (problems.length) throw new AppError('LLM_INVALID_OUTPUT', `AI output for ${req.purpose} failed validation`, 'retry', { problems });
    return { value, usage: { inputTokens: 100, outputTokens: 50 } };
  }
}

export class RecordingMessenger implements Messenger {
  readonly sent: { to: string; text?: string; params?: readonly string[] }[] = [];
  fail = false;
  async sendTemplate(to: string, params: readonly string[]): Promise<string> {
    if (this.fail) throw new AppError('NOT_CONFIGURED', 'WhatsApp is not configured', 'Set it up');
    this.sent.push({ to, params });
    return `wamid.${this.sent.length}`;
  }
  async sendText(to: string, text: string): Promise<string> {
    if (this.fail) throw new AppError('NOT_CONFIGURED', 'WhatsApp is not configured', 'Set it up');
    this.sent.push({ to, text });
    return `wamid.${this.sent.length}`;
  }
}

export class FakeSearch implements WebSearch {
  constructor(private readonly byKeyword: Record<string, SearchResult[]>) {}
  async search(query: string): Promise<SearchResult[]> {
    const k = Object.keys(this.byKeyword).find((key) => query.toLowerCase().includes(key));
    return k ? this.byKeyword[k] : [];
  }
}

export class FakeMaps implements Maps {
  constructor(public places: PlaceCandidate[] = [], public distance = 150_000) {}
  async searchDealers(): Promise<PlaceCandidate[]> { return this.places; }
  async roadDistanceMeters(): Promise<number> { return this.distance; }
}

export const noSpeech: SpeechToText = { transcribe: async () => { throw new AppError('NOT_CONFIGURED', 'Speech not configured', 'Set key'); } };

export class StepClock implements Clock {
  private t = Date.parse('2025-01-10T08:00:00Z');
  now(): string { this.t += 1000; return new Date(this.t).toISOString(); }
}

export class SeqIds implements IdGenerator {
  private n = 0;
  id(prefix: string): string { this.n += 1; return `${prefix}_${String(this.n).padStart(4, '0')}`; }
}

export function harness(outputs: Record<string, unknown[]>, opts: { search?: WebSearch; maps?: FakeMaps; limits?: Partial<Limits> } = {}) {
  const repo = new MemoryCaseRepository();
  const store = new MemoryEvidenceStore();
  const clock = new StepClock();
  const cases = new CaseService(repo, store, clock, new SeqIds());
  const llm = new ScriptedLlm(outputs);
  const messenger = new RecordingMessenger();
  const maps = opts.maps ?? new FakeMaps();
  const telephony = { startCall: jest.fn<Promise<{ callId: string }>, [CallRequest]>().mockRejectedValue(new AppError('NOT_CONFIGURED', 'Calling agent telephony is not configured', 'Choose a provider')) };
  const svc = new ProcurementService(cases, repo, { llm, search: opts.search ?? new FakeSearch({}), maps, messenger, speech: noSpeech, telephony }, {
    llmTokenBudgetPerCase: 100_000, appBaseUrl: async () => 'https://app.example.in', ...opts.limits,
  });
  return { repo, store, cases, llm, messenger, maps, svc, clock, telephony };
}
