/**
 * Deterministic anti-hallucination checks for LLM output against the text it was given.
 * Matching is on a normalised form so whitespace, case and punctuation differences do not
 * reject a faithful quote, but invented text does.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0964\u0965.,;:!?'"“”‘’()[\]{}\-_/\\|*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when `quote` appears in `source` after normalisation. Empty quotes never match. */
export function isGrounded(quote: string, source: string): boolean {
  const q = normalizeForMatch(quote);
  return q.length > 0 && normalizeForMatch(source).includes(q);
}

/**
 * Speaker labels for the person called. OmniDimension transcripts use "LLM:" (agent) and "User:" (dealer);
 * the Twilio fallback writes "Agent:" and "Dealer:".
 */
const DEALER_LABEL = /^\s*(user|dealer)\s*:\s*/i;
const ANY_LABEL = /^\s*[A-Za-z]{2,10}\s*:\s*/;

/**
 * The dealer's own words from a labelled call transcript, so a quote cannot be grounded in what our
 * agent read out (e.g. the specification). Unlabelled text is returned unchanged.
 */
export function dealerSpeech(transcript: string): string {
  const lines = transcript.split(/\r?\n/);
  if (!lines.some((l) => DEALER_LABEL.test(l)) || !lines.some((l) => ANY_LABEL.test(l) && !DEALER_LABEL.test(l))) return transcript;
  return lines.filter((l) => DEALER_LABEL.test(l)).map((l) => l.replace(DEALER_LABEL, '')).join('\n');
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Digit runs in a text, with Devanagari digits converted and Indian/Western separators removed. */
export function numbersIn(text: string): string[] {
  const western = text.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  return (western.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => String(Number(n.replace(/,/g, ''))));
}

/** The number must literally appear in the quote; models must not compute or convert numbers. */
export function numberAppearsIn(value: number, quote: string): boolean {
  return numbersIn(quote).includes(String(value));
}
