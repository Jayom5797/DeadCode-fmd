// Type-only imports: erased at build time, so the frontend bundle contains no backend code.
export type { CaseView, EvaluationView, NextStep, CaseState, LineState, CaseDealer, Mandate, Evidence, BuyerProfile, PlaceCandidate, QuoteCall } from '@findmydeal/backend';
export type { Quote, SpecAttribute, LedgerEntry, Claim } from '@findmydeal/core';

export interface LedgerView {
  readonly entries: import('@findmydeal/core').LedgerEntry[];
  readonly verification: { valid: true; length: number } | { valid: false; brokenAtSeq: number; reason: string };
}
