import { DomainError } from './errors';
import { RequirementLine } from './schemas';

export type SpecResult = 'match' | 'mismatch' | 'unstated';

export interface SpecComparison {
  readonly key: string;
  readonly label: string;
  readonly required: string;
  readonly offered: string | null;
  readonly result: SpecResult;
}

export interface LineSpecComparison {
  readonly lineId: string;
  readonly results: readonly SpecComparison[];
  readonly matched: number;
  readonly mismatched: number;
  readonly unstated: number;
}

/**
 * Deterministic normalisation only: Unicode NFKC, lower case, collapsed whitespace,
 * and no space between a number and its unit ("100 mm" == "100mm").
 * Deciding that differently-worded values mean the same thing is NOT done here;
 * that needs an extraction step plus buyer confirmation.
 */
export function normalizeSpecValue(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/(\d)\s+([a-z"])/g, '$1$2');
}

/** Compares a dealer's stated specs with the buyer's confirmed specs. Unconfirmed buyer specs are an error. */
export function compareLineSpecs(line: RequirementLine, offered: Readonly<Record<string, string | null>>): LineSpecComparison {
  const unconfirmed = line.specs.filter((s) => s.status !== 'confirmed').map((s) => s.key);
  if (unconfirmed.length) {
    throw new DomainError('SPEC_NOT_CONFIRMED', `Specs not confirmed for ${line.itemName}: ${unconfirmed.join(', ')}`, { lineId: line.lineId, unconfirmed });
  }
  const results = line.specs.map((s): SpecComparison => {
    const required = s.value as string;
    const o = offered[s.key] ?? null;
    const result: SpecResult = o === null ? 'unstated' : normalizeSpecValue(o) === normalizeSpecValue(required) ? 'match' : 'mismatch';
    return { key: s.key, label: s.label, required, offered: o, result };
  });
  const count = (r: SpecResult): number => results.filter((x) => x.result === r).length;
  return { lineId: line.lineId, results, matched: count('match'), mismatched: count('mismatch'), unstated: count('unstated') };
}
