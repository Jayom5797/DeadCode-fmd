import { CallBrief, CallingProvider, DispatchResult } from '../src/adapters/calling';
import { Maps, PlaceCandidate } from '../src/adapters/maps';
import { SpeechToText } from '../src/adapters/speech';
import { MemoryCaseRepository, MemoryEvidenceStore } from '../src/adapters/storage';
import { WebSearch } from '../src/adapters/webSearch';
import { Messenger } from '../src/adapters/whatsapp';
import { QuoteCallService } from '../src/app/calls';
import { DirectoryMerchant, Limits, ProcurementService } from '../src/app/procurement';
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
  readonly sent: { tenantId: string; to: string; text: string }[] = [];
  fail = false;
  async sendText(tenantId: string, to: string, text: string): Promise<string> {
    if (this.fail) throw new AppError('NOT_CONFIGURED', 'Your WhatsApp is not linked', 'Open WhatsApp settings and link your number');
    this.sent.push({ tenantId, to, text });
    return `wamid.${this.sent.length}`;
  }
  /** Numbers listed here are reported as not on WhatsApp; checks fail while \ail\ is set. */
  notOnWhatsApp = new Set<string>();
  checked: string[] = [];
  async checkNumbers(_tenantId: string, numbers: readonly string[]): Promise<Record<string, boolean>> {
    if (this.fail) throw new AppError('NOT_CONFIGURED', 'Your WhatsApp is not linked', 'Open WhatsApp settings and link your number');
    this.checked.push(...numbers);
    return Object.fromEntries(numbers.map((n) => [n, !this.notOnWhatsApp.has(n)]));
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
  /** Known city centres for tests; anything else (except "Atlantis") resolves to Vasai. */
  static readonly CITIES: Record<string, { lat: number; lng: number }> = { pune: { lat: 18.52, lng: 73.86 }, bengaluru: { lat: 12.97, lng: 77.59 }, mumbai: { lat: 19.08, lng: 72.88 } };
  geocodeQueries: string[] = [];
  async geocode(q: string): Promise<{ lat: number; lng: number; label: string } | null> {
    this.geocodeQueries.push(q);
    if (/atlantis/i.test(q)) return null;
    const city = Object.keys(FakeMaps.CITIES).find((c) => q.toLowerCase().includes(c));
    return { ...(city ? FakeMaps.CITIES[city] : { lat: 19.34, lng: 72.8 }), label: q };
  }
  async stateAt(): Promise<string | null> { return this.state; }
  state: string | null = 'Maharashtra';
}

export const noSpeech: SpeechToText = {
  transcribe: async () => { throw new AppError('NOT_CONFIGURED', 'Speech not configured', 'Set key'); },
  available: async () => false,
};

export class StepClock implements Clock {
  private t = Date.parse('2025-01-10T08:00:00Z');
  now(): string { this.t += 1000; return new Date(this.t).toISOString(); }
}

export class SeqIds implements IdGenerator {
  private n = 0;
  id(prefix: string): string { this.n += 1; return `${prefix}_${String(this.n).padStart(4, '0')}`; }
}

export function harness(outputs: Record<string, unknown[]>, opts: { search?: WebSearch; maps?: FakeMaps; limits?: Partial<Limits>; directory?: DirectoryMerchant[] | null } = {}) {
  const repo = new MemoryCaseRepository();
  const store = new MemoryEvidenceStore();
  const clock = new StepClock();
  const cases = new CaseService(repo, store, clock, new SeqIds());
  const llm = new ScriptedLlm(outputs);
  const messenger = new RecordingMessenger();
  const maps = opts.maps ?? new FakeMaps();
  const provider = { name: 'omnidimension' as const, dispatch: jest.fn<Promise<DispatchResult>, [CallBrief]>().mockRejectedValue(new AppError('NOT_CONFIGURED', 'Calling agent is not configured', 'Set CALLING_PROVIDER')) } satisfies CallingProvider;
  const svc = new ProcurementService(cases, repo, { llm, search: opts.search ?? new FakeSearch({}), maps, messenger, speech: noSpeech, ...(opts.directory !== undefined ? { directory: async () => opts.directory ?? null } : {}) }, {
    llmTokenBudgetPerCase: 100_000, appBaseUrl: async () => 'https://app.example.in', ...opts.limits,
  });
  const calls = new QuoteCallService(cases, repo, svc, provider, { baseUrl: async () => 'https://app.example.in', secret: async () => 'gw-secret', sleep: async () => undefined });
  return { repo, store, cases, llm, messenger, maps, svc, clock, provider, calls };
}
