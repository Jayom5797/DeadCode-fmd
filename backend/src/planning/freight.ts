import { FreightTerms, Paise } from '@findmydeal/core';

/**
 * Freight estimate from road distance and the BUYER's own transporter rate.
 * There is no built-in default rate: without a buyer rate, no estimate is made and the dealer
 * is asked instead. The result is always kind "estimated" so it is never shown as a dealer figure.
 */
export function estimateFreight(distanceMeters: number, ratePaisePerKm: Paise): FreightTerms {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) throw new Error('Distance must be positive');
  const km = Math.ceil(distanceMeters / 1000);
  return { kind: 'estimated', amountPaise: km * ratePaisePerKm, basis: `${km} km road distance x buyer rate ${(ratePaisePerKm / 100).toFixed(2)} rupees/km` };
}
