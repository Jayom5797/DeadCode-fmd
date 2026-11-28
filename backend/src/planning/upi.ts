import { applyBasisPoints, Paise } from '@findmydeal/core';

/** UPI ID (VPA) format: handle@psp. */
export const UPI_ID = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;

/**
 * UPI intent link, opened by any UPI app (Paytm, PhonePe, GPay, BHIM). Money goes from the
 * buyer straight to the dealer; FindMyDeal never holds funds.
 * Parameters per NPCI UPI Linking Specification: pa (payee VPA), pn (payee name),
 * am (amount, 2 decimals), cu (INR), tn (note), tr (reference).
 */
export function upiPaymentLink(p: { payeeUpiId: string; payeeName: string; amountPaise: Paise; note: string; reference: string }): string {
  if (!UPI_ID.test(p.payeeUpiId)) throw new Error('Invalid UPI ID');
  if (!Number.isSafeInteger(p.amountPaise) || p.amountPaise <= 0) throw new Error('Amount must be positive paise');
  const q = new URLSearchParams({
    pa: p.payeeUpiId,
    pn: p.payeeName.slice(0, 50),
    am: (p.amountPaise / 100).toFixed(2),
    cu: 'INR',
    tn: p.note.slice(0, 50),
    tr: p.reference.slice(0, 35),
  });
  return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
}

/** Advance due on the total, rounded half-up to the paisa. */
export function advanceAmount(totalPaise: Paise, advancePercent: number): Paise {
  return applyBasisPoints(totalPaise, advancePercent * 100);
}
