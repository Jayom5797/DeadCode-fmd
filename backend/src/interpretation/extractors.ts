import { z } from 'zod';
import { isGrounded, normalizeForMatch, numberAppearsIn, numbersIn } from './grounding';
import { ContentPart, ExtractResult, StructuredLlm } from './llm';

const COMMON_RULES = [
  'You extract structured data for a procurement assistant used by Indian small businesses.',
  'Input may be Hindi, Marathi, English or mixed (Hinglish), in Devanagari or Latin script.',
  'Never invent, assume or compute values. If something is not stated, use null.',
  'Every "quote" field must be copied verbatim from the input text, in its original script.',
  'Numbers must be exactly as they appear in the quoted text; do not multiply, convert or estimate.',
].join('\n');

// ---------- Buyer request ----------

/** The model names items and their usage only. Numbers are read by countsFor(), deterministically. */
export const RequestExtraction = z.object({
  items: z.array(z.object({
    itemName: z.string().min(1).describe('Short English name of the item to buy, e.g. "door hinge"'),
    searchQuery: z.string().min(1).describe('English web search phrase to research this item\'s specifications'),
    quote: z.string().min(1).describe('The single verbatim word or words from the transcript naming the item, e.g. "hinges"'),
    usage: z.object({
      text: z.string().min(1).describe('What the item is for, in English'),
      quote: z.string().min(1).describe('Verbatim words naming what it is for, including any count, e.g. "100 safety doors"'),
    }).nullable(),
  })).max(10),
  unclear: z.array(z.string()).describe('Parts of the request that could not be understood'),
});
export type RequestExtraction = z.infer<typeof RequestExtraction>;

export function verifyRequest(transcript: string) {
  return (r: RequestExtraction): string[] => {
    const p: string[] = [];
    r.items.forEach((it, i) => {
      if (!isGrounded(it.quote, transcript)) p.push(`items.${i}.quote is not verbatim from the transcript`);
      if (it.usage && !isGrounded(it.usage.quote, transcript)) p.push(`items.${i}.usage.quote is not verbatim`);
    });
    return p;
  };
}

/** Unit words that may sit between a number and the item ("300 pcs hinges"). */
const UNIT_WORDS: Readonly<Record<string, 'pcs' | 'set' | 'kg' | 'm' | 'box'>> = {
  pcs: 'pcs',
  pc: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  nos: 'pcs',
  nag: 'pcs',
  नग: 'pcs',
  पीस: 'pcs',
  set: 'set',
  sets: 'set',
  kg: 'kg',
  kilo: 'kg',
  किलो: 'kg',
  box: 'box',
  boxes: 'box',
  m: 'm',
  meter: 'm',
  metre: 'm',
  मीटर: 'm',
};

const tokens = (text: string): string[] => normalizeForMatch(text.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))).split(' ');

/** Prefix used to match inflections: "hinge"/"hinges", "हिंज"/"हिंजेस". */
const stemOf = (word: string): string => word.slice(0, Math.max(3, word.length - 2));

/**
 * Deterministic counts. Item quantity is read only when a number directly precedes the item word
 * (optionally with a unit word between): "300 hinges", "300 pcs hinges". A number before another
 * noun ("100 safety doors ... hinges") is not the item quantity. Usage count is the single number
 * in the usage words. Anything else is null and the buyer is asked.
 */
export function countsFor(transcript: string, itemQuote: string, usageQuote: string | null): {
  quantity: { value: number; unit: 'pcs' | 'set' | 'kg' | 'm' | 'box'; quote: string } | null;
  unitsCount: number | null;
} {
  const t = tokens(transcript);
  const stem = stemOf(tokens(itemQuote)[0] ?? '');
  let quantity: ReturnType<typeof countsFor>['quantity'] = null;
  for (let i = 0; i < t.length && stem; i++) {
    if (!/^\d+$/.test(t[i])) continue;
    const unit = UNIT_WORDS[t[i + 1]];
    const noun = unit ? t[i + 2] : t[i + 1];
    if (noun?.startsWith(stem)) {
      const value = Number(t[i]);
      if (value > 0 && Number.isSafeInteger(value)) quantity = { value, unit: unit ?? 'pcs', quote: [t[i], ...(unit ? [t[i + 1]] : []), noun].join(' ') };
      break;
    }
  }
  const usageNumbers = usageQuote ? numbersIn(usageQuote).filter((n) => /^\d+$/.test(n)) : [];
  return { quantity, unitsCount: usageNumbers.length === 1 && Number(usageNumbers[0]) > 0 ? Number(usageNumbers[0]) : null };
}

export function extractRequest(llm: StructuredLlm, transcript: string): Promise<ExtractResult<RequestExtraction>> {
  return llm.extract({
    purpose: 'request extraction',
    schema: RequestExtraction,
    toolName: 'record_request',
    toolDescription: 'Record the items the buyer wants to purchase',
    system: `${COMMON_RULES}\nList each distinct item to purchase. Do not record quantities; they are read separately. usage is what the items are for, e.g. "100 safety doors".`,
    content: [{ text: `Buyer transcript:\n"""${transcript}"""` }],
    maxTokens: 1500,
    verify: verifyRequest(transcript),
  });
}

// ---------- Spec research ----------

export interface SearchResult { readonly url: string; readonly title: string; readonly content: string }

/** Longest internal spec key; keeps identifiers readable in logs and the ledger. */
const MAX_SPEC_KEY_LENGTH = 40;

/** Suggested values kept per spec; matches ChecklistSpec.options in session/events.ts. Buyers can type any other value. */
const MAX_SPEC_OPTIONS = 12;

/** HSN is handled by its own optional step (enter, look up or skip), so it is not a spec question. */
const HSN_SPEC_KEY = /^hsn/;

/**
 * Internal identifier for a spec, derived deterministically from the model's naming hint (or the label
 * when the hint has no Latin letters or digits): "cable_type" -> "cableType", "Cat 6" -> "cat6",
 * "4-pair count" -> "spec4PairCount". Returns null when neither yields an identifier.
 * The key is never shown to users and decides no outcome; the model's free-form hint used to fail
 * validation (e.g. "cable_type"), so identifiers are our job, not the model's.
 */
export function specKeyFor(hint: string, label: string): string | null {
  const camel = (text: string): string => {
    const words = text.normalize('NFKD').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
  };
  const raw = camel(hint) || camel(label);
  if (!raw) return null;
  const key = /^[a-z]/.test(raw) ? raw : `spec${raw[0].toUpperCase()}${raw.slice(1)}`;
  return key.slice(0, MAX_SPEC_KEY_LENGTH);
}

export const ResearchExtraction = z.object({
  specs: z.array(z.object({
    key: z.string().max(80).describe('Short English name for this spec in camelCase, e.g. "size", "material", "cableCategory"'),
    label: z.string().min(1),
    // No length or count limits: output size is already bounded by maxTokens, and limits on fields that are
    // grounded or merely displayed rejected whole research runs (40+ pipe sizes, a long hsn.code).
    // groundResearch() does the real checking and trims options to MAX_SPEC_OPTIONS.
    whyItMatters: z.string().min(1),
    options: z.array(z.string()).describe('Common values named in the sources'),
    sourceUrl: z.string().describe('URL of the search result that supports this spec'),
    evidence: z.string().min(1).describe('Verbatim sentence or phrase from that result\'s content'),
  })),
  hsn: z.object({ code: z.string().describe('HSN code digits as printed, e.g. "8302" or "8302 10 10"'), sourceUrl: z.string(), evidence: z.string().min(1) }).nullable()
    .describe('HSN code only if a source states it'),
});
export type ResearchExtraction = z.infer<typeof ResearchExtraction>;

/**
 * Keeps only specs whose evidence is verbatim in the cited result. Returns the grounded subset
 * and the number dropped; never trusts an uncited spec.
 */
export function groundResearch(r: ResearchExtraction, results: readonly SearchResult[]): { research: ResearchExtraction; dropped: number } {
  const byUrl = new Map(results.map((x) => [x.url, x]));
  const ok = (url: string, ev: string): boolean => { const src = byUrl.get(url); return !!src && isGrounded(ev, `${src.title} ${src.content}`); };
  const specs = r.specs.flatMap((s) => {
    const key = specKeyFor(s.key, s.label);
    return key && ok(s.sourceUrl, s.evidence) ? [{ ...s, key, options: [...new Set(s.options.map((o) => o.trim()).filter(Boolean))].slice(0, MAX_SPEC_OPTIONS) }] : [];
  }).filter((s) => !HSN_SPEC_KEY.test(s.key));
  const unique = specs.filter((s, i) => specs.findIndex((x) => x.key === s.key) === i);
  // Codes are often printed with spaces ("8302 10 10"): keep the digits and require them in the evidence.
  const hsnCode = r.hsn ? r.hsn.code.replace(/\D/g, '') : '';
  const hsn = r.hsn && /^\d{4,8}$/.test(hsnCode) && ok(r.hsn.sourceUrl, r.hsn.evidence) && r.hsn.evidence.replace(/(\d)\s(?=\d)/g, '$1').includes(hsnCode)
    ? { ...r.hsn, code: hsnCode } : null;
  const hsnSpecs = r.specs.filter((s) => HSN_SPEC_KEY.test(specKeyFor(s.key, s.label) ?? '')).length;
  return { research: { specs: unique, hsn }, dropped: r.specs.length - hsnSpecs - unique.length };
}

export function extractResearch(llm: StructuredLlm, itemName: string, usage: string | null, results: readonly SearchResult[]): Promise<ExtractResult<ResearchExtraction>> {
  const sources = results.map((r, i) => `[${i + 1}] ${r.url}\nTitle: ${r.title}\n${r.content}`).join('\n\n');
  return llm.extract({
    purpose: 'spec research',
    schema: ResearchExtraction,
    toolName: 'record_spec_checklist',
    toolDescription: 'Record the specifications a buyer must decide before requesting quotes',
    system: `${COMMON_RULES}\nFrom the web sources only, list the specifications that define this item when buying it from a dealer (size, material, finish, grade, type, standard). Each spec must cite one source URL and copy evidence verbatim from it. Skip anything the sources do not support.`,
    content: [{ text: `Item: ${itemName}\nUsage: ${usage ?? 'not stated'}\n\nSources:\n${sources}` }],
    // Long option lists (pipe sizes) exceeded 2500 tokens and truncated the tool call.
    maxTokens: 4000,
    verify: (r) => (groundResearch(r, results).research.specs.length ? [] : ['No spec is supported by verbatim evidence from the sources']),
  });
}

// ---------- HSN and GST rate lookup ----------

/** Candidate codes with citations; the model lists, deterministic code checks and picks. */
export const HsnExtraction = z.object({
  candidates: z.array(z.object({
    code: z.string().describe('HSN code digits as printed, e.g. "83021010" or "8302 10 10"'),
    description: z.string().describe('Item description next to the code in the source'),
    gstRatePercent: z.number().min(0).max(100).nullable().describe('GST % printed with this code, or null'),
    sourceUrl: z.string(),
    evidence: z.string().min(1).describe('Verbatim phrase from the source containing the code (and the rate if given)'),
  })).max(8),
});
export type HsnExtraction = z.infer<typeof HsnExtraction>;

export interface HsnPick { readonly code: string; readonly gstRatePercent: number | null; readonly sourceUrl: string; readonly evidence: string }

/**
 * Keeps candidates whose code (digits only) and rate appear verbatim in the cited page, then picks the
 * candidate most supported by sources. Rates are kept only when every supporting source agrees.
 */
export function groundHsn(x: HsnExtraction, results: readonly SearchResult[]): HsnPick | null {
  const byUrl = new Map(results.map((r) => [r.url, r]));
  const digits = (s: string): string => s.replace(/\D/g, '');
  const grounded = x.candidates.flatMap((c) => {
    const src = byUrl.get(c.sourceUrl);
    const code = digits(c.code);
    if (!src || !/^\d{4,8}$/.test(code) || !isGrounded(c.evidence, `${src.title} ${src.content}`)) return [];
    // Codes are often printed with spaces ("8302 10 10"): compare digit runs joined across single spaces.
    if (!c.evidence.replace(/(\d)\s(?=\d)/g, '$1').includes(code)) return [];
    const rate = c.gstRatePercent !== null && numberAppearsIn(c.gstRatePercent, c.evidence) ? c.gstRatePercent : null;
    return [{ code, gstRatePercent: rate, sourceUrl: c.sourceUrl, evidence: c.evidence }];
  });
  if (!grounded.length) return null;
  const support = (code: string): number => new Set(grounded.filter((g) => g.code === code || g.code.startsWith(code) || code.startsWith(g.code)).map((g) => g.sourceUrl)).size;
  const best = [...grounded].sort((a, b) => support(b.code) - support(a.code) || b.code.length - a.code.length)[0];
  const rates = new Set(grounded.filter((g) => g.code === best.code && g.gstRatePercent !== null).map((g) => g.gstRatePercent));
  return { ...best, gstRatePercent: rates.size === 1 ? [...rates][0] : null };
}

export function extractHsn(llm: StructuredLlm, itemName: string, specs: string, results: readonly SearchResult[]): Promise<ExtractResult<HsnExtraction>> {
  const sources = results.map((r, i) => `[${i + 1}] ${r.url}\nTitle: ${r.title}\n${r.content}`).join('\n\n');
  return llm.extract({
    purpose: 'hsn lookup',
    schema: HsnExtraction,
    toolName: 'record_hsn_candidates',
    toolDescription: 'List the HSN codes the sources give for this item',
    system: `${COMMON_RULES}\nList every Indian HSN code the sources give for this item or its material (up to 8), with the GST % printed next to it. HSN codes look like 8302, 830210 or 8302 10 10. For each, copy the shortest phrase containing the code verbatim from that source as evidence. Return an empty list only if no source gives a code for this kind of item.`,
    content: [{ text: `Item: ${itemName}\nSpecification: ${specs || 'not stated'}\n\nSources:\n${sources}` }],
    maxTokens: 1200,
  });
}
// ---------- Bill / photo ----------

export const DocumentExtraction = z.object({
  lines: z.array(z.object({
    lineId: z.string(),
    values: z.array(z.object({
      key: z.string(),
      value: z.string().min(1),
      observation: z.string().min(1).describe('Where in the document/photo this was seen'),
    })),
  })),
  notes: z.array(z.string()),
});
export type DocumentExtraction = z.infer<typeof DocumentExtraction>;

export interface ChecklistForExtraction { readonly lineId: string; readonly itemName: string; readonly specs: readonly { key: string; label: string; options: readonly string[] }[] }

export function verifyDocument(checklists: readonly ChecklistForExtraction[]) {
  return (d: DocumentExtraction): string[] => {
    const p: string[] = [];
    for (const l of d.lines) {
      const c = checklists.find((x) => x.lineId === l.lineId);
      if (!c) { p.push(`unknown lineId ${l.lineId}`); continue; }
      for (const v of l.values) if (!c.specs.some((s) => s.key === v.key)) p.push(`unknown key ${l.lineId}.${v.key}`);
    }
    return p;
  };
}

export function extractDocument(llm: StructuredLlm, part: ContentPart, kind: 'bill' | 'photo', checklists: readonly ChecklistForExtraction[]): Promise<ExtractResult<DocumentExtraction>> {
  const list = checklists.map((c) => `lineId ${c.lineId} (${c.itemName}): ${c.specs.map((s) => `${s.key}="${s.label}"`).join(', ')}`).join('\n');
  return llm.extract({
    purpose: `${kind} extraction`,
    schema: DocumentExtraction,
    toolName: 'record_observed_specs',
    toolDescription: 'Record specification values visible in the document or photo',
    system: `${COMMON_RULES}\nOnly report values you can actually read or clearly see. Sizes from photos are estimates; say so in the observation. Use only the listed keys.`,
    content: [part, { text: `This is a ${kind === 'bill' ? 'previous bill/invoice' : 'photo of where the item is used'}.\nSpecifications to look for:\n${list}` }],
    maxTokens: 2000,
    vision: true,
    verify: verifyDocument(checklists),
  });
}

// ---------- Dealer quote (message, document or call transcript) ----------

const Q = z.string().min(1).describe('Verbatim supporting words from the dealer text');

export const QuoteExtraction = z.object({
  isQuote: z.boolean().describe('True if the text gives at least one price'),
  lines: z.array(z.object({
    lineId: z.string(),
    unitPriceRupees: z.number().positive().nullable(),
    priceQuote: Q.nullable(),
    offeredSpecs: z.array(z.object({ key: z.string(), value: z.string().min(1), quote: Q })),
    gstRatePercent: z.object({ value: z.number().min(0).max(100), quote: Q }).nullable().default(null).describe('GST rate the dealer stated for this item, e.g. 18 for "18% GST"'),
  })),
  priceBasis: z.object({ value: z.enum(['exclusiveOfGst', 'inclusiveOfGst']), quote: Q }).nullable(),
  freight: z.object({ kind: z.enum(['included', 'charged']), amountRupees: z.number().nonnegative().nullable(), quote: Q }).nullable(),
  deliveryDays: z.object({ value: z.number().int().positive(), quote: Q }).nullable(),
  payment: z.object({
    advancePercent: z.number().int().min(0).max(100),
    balanceDue: z.enum(['onDelivery', 'beforeDispatch', 'netDays', 'notApplicable']),
    netDays: z.number().int().positive().nullable(),
    quote: Q,
  }).nullable(),
  upiId: z.object({ value: z.string().regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/), quote: Q }).nullable(),
  gstin: z.object({ value: z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/), quote: Q }).nullable(),
});
export type QuoteExtraction = z.infer<typeof QuoteExtraction>;

export function verifyQuote(text: string, lineIds: readonly string[]) {
  return (q: QuoteExtraction): string[] => {
    const p: string[] = [];
    const g = (quote: string | null | undefined, path: string): void => { if (quote && !isGrounded(quote, text)) p.push(`${path}.quote is not verbatim from the dealer text`); };
    const n = (value: number | null | undefined, quote: string | null | undefined, path: string): void => {
      if (value !== null && value !== undefined && (!quote || !numberAppearsIn(value, quote))) p.push(`${path} value ${value} does not appear in its quote`);
    };
    q.lines.forEach((l, i) => {
      if (!lineIds.includes(l.lineId)) p.push(`lines.${i}.lineId ${l.lineId} is unknown`);
      if ((l.unitPriceRupees === null) !== (l.priceQuote === null)) p.push(`lines.${i}: price and priceQuote must both be set or both null`);
      g(l.priceQuote, `lines.${i}.price`);
      n(l.unitPriceRupees, l.priceQuote, `lines.${i}.unitPriceRupees`);
      l.offeredSpecs.forEach((s, j) => g(s.quote, `lines.${i}.offeredSpecs.${j}`));
      g(l.gstRatePercent?.quote, `lines.${i}.gstRatePercent`);
      n(l.gstRatePercent?.value, l.gstRatePercent?.quote, `lines.${i}.gstRatePercent.value`);
    });
    g(q.priceBasis?.quote, 'priceBasis');
    g(q.freight?.quote, 'freight');
    if (q.freight?.kind === 'charged' && q.freight.amountRupees === null) p.push('freight charged needs amountRupees');
    if (q.freight?.kind === 'charged') n(q.freight.amountRupees, q.freight.quote, 'freight.amountRupees');
    g(q.deliveryDays?.quote, 'deliveryDays');
    n(q.deliveryDays?.value, q.deliveryDays?.quote, 'deliveryDays.value');
    g(q.payment?.quote, 'payment');
    if (q.payment && q.payment.advancePercent > 0) n(q.payment.advancePercent, q.payment.quote, 'payment.advancePercent');
    g(q.upiId?.quote, 'upiId');
    if (q.upiId && !isGrounded(q.upiId.value, q.upiId.quote)) p.push('upiId.value must appear in its quote');
    g(q.gstin?.quote, 'gstin');
    return p;
  };
}

export interface LineForQuote { readonly lineId: string; readonly itemName: string; readonly quantity: number; readonly specs: readonly { key: string; label: string; value: string }[] }

export function extractQuote(
  llm: StructuredLlm, text: string, lines: readonly LineForQuote[], source: 'whatsappText' | 'writtenDocument' | 'callTranscript', attachment?: ContentPart,
): Promise<ExtractResult<QuoteExtraction>> {
  const req = lines.map((l) => `lineId ${l.lineId}: ${l.quantity} x ${l.itemName}; specs ${l.specs.map((s) => `${s.key}=${s.value}`).join(', ')}`).join('\n');
  const label = source === 'callTranscript' ? 'Phone call transcript (dealer and agent)' : source === 'writtenDocument' ? 'Text of the dealer\'s written quotation' : 'Dealer WhatsApp message';
  return llm.extract({
    purpose: source === 'callTranscript' ? 'call extraction' : 'quote extraction',
    schema: QuoteExtraction,
    toolName: 'record_dealer_quote',
    toolDescription: 'Record exactly what the dealer offered',
    system: `${COMMON_RULES}\nRecord only what the DEALER stated or agreed to. For a call, ignore prices the agent proposed unless the dealer accepted them in their own words. If the dealer gave more than one price for an item (for example a first price, then a best price when asked), record the last price the dealer offered and quote those words. offeredSpecs: only spec values the dealer stated, using the given keys. GST: "extra", "+GST" means exclusiveOfGst; "incl. GST" means inclusiveOfGst.`,
    content: [...(attachment ? [attachment] : []), { text: `Our requirement:\n${req}\n\n${label}:\n"""${text}"""` }],
    maxTokens: 2000,
    vision: !!attachment,
    verify: verifyQuote(text, lines.map((l) => l.lineId)),
  });
}

// ---------- Short spoken/written replies (explanation layer helper) ----------

export const DraftMessage = z.object({ text: z.string().min(1).max(1000) });

/** Drafts wording only; every fact in it comes from `facts` and the buyer reviews it before sending. */
export function draftMessage(llm: StructuredLlm, purpose: string, language: string, facts: string): Promise<ExtractResult<z.infer<typeof DraftMessage>>> {
  return llm.extract({
    purpose,
    schema: DraftMessage,
    toolName: 'record_draft',
    toolDescription: 'Record the drafted message',
    system: `${COMMON_RULES}\nWrite a short, polite business message in ${language} using ONLY the facts given. Do not add prices, dates or promises that are not in the facts.`,
    content: [{ text: facts }],
    maxTokens: 600,
    verify: (d) => numbersNotInFacts(d.text, facts),
  });
}

export function numbersNotInFacts(text: string, facts: string): string[] {
  const allowed = new Set(numbersIn(facts));
  return numbersIn(text).filter((n) => !allowed.has(n)).map((n) => `number ${n} is not in the facts`);
}
