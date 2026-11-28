import { normalizeForMatch } from '../interpretation/grounding';

/** Words after the same normalisation the grounding checks use, with Devanagari digits converted. */
export function words(text: string): string[] {
  const n = normalizeForMatch(text.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d))));
  return n ? n.split(' ') : [];
}

/**
 * Word error rate = (substitutions + deletions + insertions) / reference words, by Levenshtein
 * distance over words. 0 is perfect; can exceed 1 when the hypothesis has many extra words.
 */
export function wordErrorRate(reference: string, hypothesis: string): number {
  const r = words(reference);
  const h = words(hypothesis);
  if (!r.length) throw new Error('Reference transcript is empty');
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[h.length] / r.length;
}

/** Share of domain terms (sizes, materials, quantities) that appear in the hypothesis. Missing terms are what break sourcing. */
export function termRecall(terms: readonly string[], hypothesis: string): number {
  if (!terms.length) return 1;
  const h = ` ${words(hypothesis).join(' ')} `;
  return terms.filter((t) => h.includes(` ${words(t).join(' ')} `)).length / terms.length;
}
