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
