import { Paise } from '@findmydeal/core';

/** At most this many counter-offers per item before the agent stops negotiating. */
export const MAX_COUNTER_ROUNDS = 2;
/** Counter-offers are whole rupees; dealers do not quote paise. */
const RUPEE = 100;

export type NegotiationAction =
  | { readonly kind: 'accept'; readonly pricePaise: Paise }
  | { readonly kind: 'counter'; readonly pricePaise: Paise; readonly round: number }
  | { readonly kind: 'walkAway'; readonly reason: 'roundsExhausted' };

/**
 * Deterministic counter-offer policy for one item, from the buyer's mandate.
 * Round 1 counters at target. Round 2 counters at the midpoint between target and the dealer's
 * latest price, rounded down to a whole rupee and never above walk-away.
 * After the last round, a price above walk-away ends the negotiation; at or below it is accepted.
 */
export function nextNegotiationAction(dealerPrice: Paise, mandate: { targetPaise: Paise; walkAwayPaise: Paise }, roundsDone: number): NegotiationAction {
  if (dealerPrice <= mandate.targetPaise) return { kind: 'accept', pricePaise: dealerPrice };
  if (roundsDone >= MAX_COUNTER_ROUNDS) {
    return dealerPrice <= mandate.walkAwayPaise ? { kind: 'accept', pricePaise: dealerPrice } : { kind: 'walkAway', reason: 'roundsExhausted' };
  }
  if (roundsDone === 0) return { kind: 'counter', pricePaise: mandate.targetPaise, round: 1 };
  const mid = Math.floor((mandate.targetPaise + dealerPrice) / 2 / RUPEE) * RUPEE;
  // target < dealerPrice here and target <= walkAway, so the counter is always below the dealer's price.
  const price = Math.min(Math.max(mid, mandate.targetPaise), mandate.walkAwayPaise);
  return { kind: 'counter', pricePaise: price, round: roundsDone + 1 };
}
