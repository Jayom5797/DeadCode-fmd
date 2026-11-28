import { z } from 'zod';
import { Claim, Quote, Requirement, SpecAttribute } from '../src';

const spec = (key: string, label: string, value: string): SpecAttribute => ({ key, label, value, status: 'confirmed', sourceIds: ['S1'] });

/** Prototype scenario: hinges and handles for 100 safety doors, buyer in Maharashtra (27). */
export const requirement: Requirement = Requirement.parse({
  requirementId: 'R1',
  buyer: { businessName: 'Demo Welding Works', stateCode: '27' },
  requiredWithinDays: 7,
  lines: [
    {
      lineId: 'hinge',
      itemName: 'Butt hinge',
      hsnCode: '8302',
      quantity: 300,
      unit: 'pcs',
      specs: [spec('type', 'Hinge type', 'Butt hinge, ball bearing'), spec('size', 'Size', '100 mm'), spec('material', 'Material', 'Mild steel, zinc-plated')],
    },
    {
      lineId: 'handle',
      itemName: 'D-pull handle',
      hsnCode: '8302',
      quantity: 100,
      unit: 'pcs',
      specs: [spec('type', 'Handle type', 'D-pull, 300 mm'), spec('material', 'Material', 'SS 304')],
    },
  ],
});

const pay = { advancePercent: 50, balanceDue: 'beforeDispatch' } as const;

export function quote(id: 'A' | 'B' | 'C', overrides: Partial<z.input<typeof Quote>> = {}): Quote {
  const base = {
    A: {
      dealer: { dealerId: 'dA', name: 'Shree Ganesh Hardware Traders', city: 'Pune', stateCode: '27' },
      hinge: 5800,
      handle: 14200,
      freight: 220000,
      days: 3,
      hingeSpecs: { type: 'butt hinge, ball bearing', size: '100mm', material: null },
      handleSpecs: { type: 'D-pull, 300 mm', material: 'SS 304' },
    },
    B: {
      dealer: { dealerId: 'dB', name: 'Naroda Metal Fittings', city: 'Ahmedabad', stateCode: '24' },
      hinge: 4800,
      handle: 12200,
      freight: 340000,
      days: 5,
      hingeSpecs: { type: 'Butt hinge, ball bearing', size: '100 mm', material: 'Mild steel, zinc-plated' },
      handleSpecs: { type: 'D-pull, 300 mm', material: 'SS 304' },
    },
    C: {
      dealer: { dealerId: 'dC', name: 'Rajkot Steel Fittings', city: 'Rajkot', stateCode: '24' },
      hinge: 4500,
      handle: 11400,
      freight: 380000,
      days: 7,
      hingeSpecs: { type: 'Butt hinge, ball bearing', size: '90 mm', material: 'Mild steel, zinc-plated' },
      handleSpecs: { type: 'D-pull, 300 mm', material: 'SS 202' },
    },
  }[id];
  return Quote.parse({
    quoteId: id,
    dealer: base.dealer,
    lines: [
      { lineId: 'hinge', unitPricePaise: base.hinge, offeredSpecs: base.hingeSpecs },
      { lineId: 'handle', unitPricePaise: base.handle, offeredSpecs: base.handleSpecs },
    ],
    priceBasis: 'exclusiveOfGst',
    freight: { kind: 'charged', amountPaise: base.freight },
    deliveryDays: base.days,
    payment: pay,
    source: 'whatsappText',
    confirmation: 'dealerConfirmedInWriting',
    evidenceIds: [`${id}-Q2`],
    ...overrides,
  });
}

/** Dealer B said 3 days on the call; the written quote says 5. */
export const callClaimB: Claim = Claim.parse({
  claimId: 'B-c1',
  quoteId: 'B',
  field: 'deliveryDays',
  days: 3,
  source: { kind: 'call', evidenceId: 'B-CALL', at: '2025-01-10T08:35:00Z' },
});
