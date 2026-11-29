import { formatInr, Paise, Requirement } from '@findmydeal/core';
import { nextNegotiationAction } from './negotiation';
import { CaseState, currentQuotes } from '../session/caseState';
import { ChatAction, ChatEndReason } from '../session/events';

/** Replies the AI sends in one dealer chat before it stops and hands over to the buyer (loop guard). */
export const MAX_CHAT_REPLIES = 6;

export type ChatStep =
  | { readonly kind: 'askMissing'; readonly missing: readonly string[] }
  | { readonly kind: 'askBestPrice' }
  | { readonly kind: 'counter'; readonly prices: Readonly<Record<string, Paise>>; readonly round: number }
  | { readonly kind: 'end'; readonly reason: Extract<ChatEndReason, 'quoteComplete' | 'roundsExhausted' | 'replyLimit'> };

/** What a quote must state before the AI negotiates price (same fields the call agent asks for). */
const BASIC_TERMS = ['price per unit for each item', 'whether GST is extra or included', 'transport charges to us', 'delivery time in days', 'payment terms'];

/**
 * Next move of the AI WhatsApp chat with one dealer, decided by code (layer 5), not by a model.
 * Order: get every term, ask once for the best price, counter-offer by the negotiation policy
 * (max rounds there), then stop. It never accepts a deal; the buyer approves in the app.
 */
export function nextChatStep(s: CaseState, dealerId: string): ChatStep {
  const chat = s.chats[dealerId];
  if (!chat || chat.status !== 'active') throw new Error('No active chat');
  if (chat.replies >= MAX_CHAT_REPLIES) return { kind: 'end', reason: 'replyLimit' };
  const quote = currentQuotes(s).find((q) => q.dealer.dealerId === dealerId) ?? null;
  const missing = s.followups[dealerId] ?? [];
  if (!quote) return { kind: 'askMissing', missing: missing.length ? missing : BASIC_TERMS };
  if (missing.length) return { kind: 'askMissing', missing };
  if (!chat.bestPriceAsked) return { kind: 'askBestPrice' };
  const rounds = s.counterRounds[dealerId] ?? 0;
  const actions = quote.lines.map((l) => ({ lineId: l.lineId, a: nextNegotiationAction(l.unitPricePaise, s.mandate!.lines[l.lineId], rounds) }));
  const counters = actions.filter((x) => x.a.kind === 'counter');
  if (counters.length) {
    return { kind: 'counter', prices: Object.fromEntries(counters.map((x) => [x.lineId, (x.a as { pricePaise: Paise }).pricePaise])), round: rounds + 1 };
  }
  return { kind: 'end', reason: actions.every((x) => x.a.kind === 'accept') ? 'quoteComplete' : 'roundsExhausted' };
}

/**
 * Facts the AI may use to word a message. Only FindMyDeal's own values: never the buyer's walk-away
 * price, never the dealer's text (so the model cannot "agree" to a dealer number).
 */
export function chatFacts(s: CaseState, req: Requirement, dealerName: string, step: ChatStep | { kind: 'thanks' }): string {
  const items = req.lines.map((l) => `${l.quantity} ${l.unit} ${l.itemName}`).join('; ');
  const base = [`Dealer: ${dealerName}`, `Buyer: ${s.buyer.businessName}, ${s.buyer.address ? `${s.buyer.address}, ` : ''}${s.buyer.city}`, `Items: ${items}`];
  switch (step.kind) {
    case 'askMissing': return [...base, `Goal: politely ask the dealer to tell us: ${step.missing.join('; ')}.`].join('\n');
    case 'askBestPrice': return [...base, 'Goal: thank them for the quote and ask once, politely, if this is their best price for this quantity, because the buyer is comparing a few dealers. Do not mention any price.'].join('\n');
    case 'counter': {
      const offers = req.lines.filter((l) => step.prices[l.lineId] !== undefined).map((l) => `${l.itemName}: ${formatInr(step.prices[l.lineId])} per ${l.unit}`);
      return [...base, `Goal: offer these prices and ask if they can do it today: ${offers.join('; ')}. Other terms as per their quote. Do not offer anything else.`].join('\n');
    }
    case 'end': case 'thanks':
      return [...base, 'Goal: thank them for the quote and say the buyer will confirm soon on WhatsApp. Do not agree to any order or price.'].join('\n');
  }
}

/** Fixed wording used when the model's draft fails its checks; the ledger records which one was sent. */
export function chatTemplate(s: CaseState, req: Requirement, dealerName: string, step: ChatStep | { kind: 'thanks' }): string {
  const hi = `Namaste ${dealerName} ji,`;
  switch (step.kind) {
    case 'askMissing': return `${hi} quote ke liye dhanyavaad. Kripya yeh bhi bata dijiye: ${step.missing.join('; ')}.`;
    case 'askBestPrice': return `${hi} quote ke liye dhanyavaad. Kya is quantity ke liye yeh aapka best price hai? ${s.buyer.businessName} kuch dealers se compare kar rahe hain.`;
    case 'counter': {
      const offers = req.lines.filter((l) => step.prices[l.lineId] !== undefined).map((l) => `${l.itemName} ${formatInr(step.prices[l.lineId])} per ${l.unit}`);
      return `${hi} ${s.buyer.businessName} aaj hi confirm kar sakte hain agar aap yeh rate de sakein: ${offers.join('; ')}. Baaki terms aapke quote ke hisaab se. Kya yeh chalega?`;
    }
    case 'end': case 'thanks': return `${hi} details ke liye dhanyavaad. ${s.buyer.businessName} jaldi hi WhatsApp par confirm karenge.`;
  }
}

/** Ledger action for a step. */
export function chatActionOf(step: ChatStep | { kind: 'thanks' }): ChatAction {
  return step.kind === 'end' ? 'thanks' : step.kind;
}
