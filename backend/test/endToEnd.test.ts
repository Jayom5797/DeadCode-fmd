import { verifyChain } from '@findmydeal/core';
import { FakeMaps, FakeSearch, harness } from './helpers';
import { AppError } from '../src/errors';
import { Actor, BuyerProfile } from '../src/session/events';

const buyer: Actor = { kind: 'buyer', userId: 'u1' };
const stranger: Actor = { kind: 'buyer', userId: 'u2' };
const profile: BuyerProfile = { businessName: 'Jadhav Welding Works', stateCode: '27', city: 'Pune', location: { lat: 18.62, lng: 73.84 } };
const transcript = 'Mujhe 100 safety doors ke liye hinges aur handles bulk mein chahiye. Best rate find karo.';

const HINGE_GUIDE = { url: 'https://hardware-guide.example.in/door-hinges', title: 'Door hinge buying guide', content: 'Butt hinges for steel doors come in sizes of 75 mm, 100 mm and 125 mm. Material options include mild steel, zinc-plated mild steel and stainless steel 304. Choose ball bearing butt hinges for heavy safety doors.' };
const HSN_PAGE = { url: 'https://tax-guide.example.in/hsn-8302', title: 'HSN 8302', content: 'Hinges and door fittings of base metal fall under HSN code 8302.' };
const HANDLE_GUIDE = { url: 'https://hardware-guide.example.in/door-handles', title: 'Door handle guide', content: 'D-pull handles are sold in lengths of 300 mm and 450 mm. Common materials are SS 304 and SS 202. Door handles are classified under HSN code 8302.' };

const A_MSG = 'Namaste. Hinge 100mm ball bearing butt Rs 58 per piece, D handle SS 304 300mm Rs 142. GST extra. Transport 2200. Delivery 3 days. Payment 30% advance, balance on delivery.';
const B_MSG1 = 'Hinge Rs 48, handle Rs 122, GST extra.';
const B_MSG2 = 'Transport 3400. Delivery 5 days. 50% advance, balance before dispatch. UPI: naroda@okaxis. Hinges are 100 mm ball bearing butt, mild steel zinc plated. Handles SS 304 D type 300 mm.';
const B_CALL = 'Agent: Namaste, FindMyDeal AI calling for Jadhav Welding Works, this call is recorded. Dealer: haan ji. Agent: hinge aur handle ka rate? Dealer: 48 aur 122 final hai. Delivery 3 din mein ho jayega. Transport 3400 lagega. Maal Naroda, Ahmedabad se aayega.';
const C_MSG = 'Hinge 90 mm ball bearing butt Rs 45, handle SS 202 D type 300 mm Rs 114. GST extra. Freight 3800. Delivery 7 days. 100% advance.';

const spec = (key: string, value: string, quote: string) => ({ key, value, quote });

function scripted() {
  return {
    'request extraction': [{
      items: [
        { itemName: 'door hinge', searchQuery: 'steel safety door hinge', quote: 'hinges', quantity: null, usage: { text: 'for 100 safety doors', unitsCount: 100, quote: '100 safety doors' } },
        { itemName: 'door handle', searchQuery: 'steel safety door handle', quote: 'handles', quantity: null, usage: { text: 'for 100 safety doors', unitsCount: 100, quote: '100 safety doors' } },
      ],
      unclear: [],
    }],
    'spec research': [
      {
        specs: [
          { key: 'size', label: 'Hinge size', whyItMatters: 'Must fit the door frame', options: ['75 mm', '100 mm', '125 mm'], sourceUrl: HINGE_GUIDE.url, evidence: 'sizes of 75 mm, 100 mm and 125 mm' },
          { key: 'material', label: 'Material', whyItMatters: 'Decides rust resistance', options: ['Mild steel', 'Mild steel, zinc-plated', 'SS 304'], sourceUrl: HINGE_GUIDE.url, evidence: 'Material options include mild steel' },
          { key: 'type', label: 'Hinge type', whyItMatters: 'Heavy doors need bearings', options: ['Butt hinge, ball bearing'], sourceUrl: HINGE_GUIDE.url, evidence: 'Choose ball bearing butt hinges for heavy safety doors' },
          { key: 'finish', label: 'Finish', whyItMatters: 'Invented', options: [], sourceUrl: HINGE_GUIDE.url, evidence: 'Powder coated finish is mandatory' },
        ],
        hsn: { code: '8302', sourceUrl: HSN_PAGE.url, evidence: 'fall under HSN code 8302' },
      },
      {
        specs: [
          { key: 'type', label: 'Handle type', whyItMatters: 'Grip and length', options: ['D-pull, 300 mm', 'D-pull, 450 mm'], sourceUrl: HANDLE_GUIDE.url, evidence: 'D-pull handles are sold in lengths of 300 mm and 450 mm' },
          { key: 'material', label: 'Material', whyItMatters: 'Rust resistance', options: ['SS 304', 'SS 202'], sourceUrl: HANDLE_GUIDE.url, evidence: 'Common materials are SS 304 and SS 202' },
        ],
        hsn: { code: '8302', sourceUrl: HANDLE_GUIDE.url, evidence: 'classified under HSN code 8302' },
      },
    ],
    'photo extraction': [{ lines: [{ lineId: 'L1', values: [{ key: 'size', value: '100 mm', observation: 'estimated from photo' }] }, { lineId: 'L2', values: [{ key: 'material', value: 'SS 304', observation: 'stamp on handle' }] }], notes: [] }],
    'bill extraction': [{ lines: [{ lineId: 'L1', values: [{ key: 'size', value: '4 inch', observation: 'line 1 of bill' }] }], notes: [] }],
    'quote extraction': [
      {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 58, priceQuote: 'Rs 58 per piece', offeredSpecs: [spec('size', '100 mm', '100mm'), spec('type', 'Butt hinge, ball bearing', 'ball bearing butt')] },
          { lineId: 'L2', unitPriceRupees: 142, priceQuote: 'Rs 142', offeredSpecs: [spec('type', 'D-pull, 300 mm', 'D handle SS 304 300mm'), spec('material', 'SS 304', 'SS 304')] },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
        freight: { kind: 'charged', amountRupees: 2200, quote: 'Transport 2200' },
        deliveryDays: { value: 3, quote: 'Delivery 3 days' },
        payment: { advancePercent: 30, balanceDue: 'onDelivery', netDays: null, quote: 'Payment 30% advance, balance on delivery' },
        upiId: null,
        gstin: null,
      },
      {
        isQuote: true,
        lines: [{ lineId: 'L1', unitPriceRupees: 48, priceQuote: 'Hinge Rs 48', offeredSpecs: [] }, { lineId: 'L2', unitPriceRupees: 122, priceQuote: 'handle Rs 122', offeredSpecs: [] }],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
        freight: null,
        deliveryDays: null,
        payment: null,
        upiId: null,
        gstin: null,
      },
      {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 48, priceQuote: 'Hinge Rs 48', offeredSpecs: [spec('size', '100 mm', '100 mm ball bearing butt'), spec('type', 'Butt hinge, ball bearing', 'ball bearing butt'), spec('material', 'Mild steel, zinc-plated', 'mild steel zinc plated')] },
          { lineId: 'L2', unitPriceRupees: 122, priceQuote: 'handle Rs 122', offeredSpecs: [spec('type', 'D-pull, 300 mm', 'D type 300 mm'), spec('material', 'SS 304', 'Handles SS 304')] },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
        freight: { kind: 'charged', amountRupees: 3400, quote: 'Transport 3400' },
        deliveryDays: { value: 5, quote: 'Delivery 5 days' },
        payment: { advancePercent: 50, balanceDue: 'beforeDispatch', netDays: null, quote: '50% advance, balance before dispatch' },
        upiId: { value: 'naroda@okaxis', quote: 'UPI: naroda@okaxis' },
        gstin: null,
      },
      {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 45, priceQuote: 'Rs 45', offeredSpecs: [spec('size', '90 mm', 'Hinge 90 mm'), spec('type', 'Butt hinge, ball bearing', 'ball bearing butt')] },
          { lineId: 'L2', unitPriceRupees: 114, priceQuote: 'Rs 114', offeredSpecs: [spec('material', 'SS 202', 'SS 202'), spec('type', 'D-pull, 300 mm', 'D type 300 mm')] },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
        freight: { kind: 'charged', amountRupees: 3800, quote: 'Freight 3800' },
        deliveryDays: { value: 7, quote: 'Delivery 7 days' },
        payment: { advancePercent: 100, balanceDue: 'notApplicable', netDays: null, quote: '100% advance' },
        upiId: null,
        gstin: null,
      },
    ],
    'call extraction': [{
      isQuote: true,
      lines: [{ lineId: 'L1', unitPriceRupees: 48, priceQuote: '48 aur 122 final hai', offeredSpecs: [] }, { lineId: 'L2', unitPriceRupees: 122, priceQuote: '48 aur 122 final hai', offeredSpecs: [] }],
      priceBasis: null,
      freight: { kind: 'charged', amountRupees: 3400, quote: 'Transport 3400 lagega' },
      deliveryDays: { value: 3, quote: 'Delivery 3 din mein' },
      payment: null,
      upiId: null,
      gstin: null,
      dispatchFrom: { place: 'Naroda, Ahmedabad', quote: 'Maal Naroda, Ahmedabad se aayega' },
    }],
  };
}

describe('end-to-end procurement (100 safety doors)', () => {
  test('voice request to dealer-accepted agreement and UPI advance link', async () => {
    const h = harness(scripted(), {
      search: new FakeSearch({ hinge: [HINGE_GUIDE, HSN_PAGE], handle: [HANDLE_GUIDE] }),
      maps: new FakeMaps([{ placeId: 'node/1', name: 'Shree Ganesh Hardware Traders', address: 'Bhosari MIDC, Pune', phoneE164: '+919800000001', city: 'Pune', stateName: null, location: { lat: 18.63, lng: 73.85 }, mapsUri: 'https://www.openstreetmap.org/node/1', kind: 'hardware', distanceKm: 3.2 }]),
    });
    const { svc } = h;

    // Phase 1: request -> research -> uploads -> clarification
    let s = await svc.open(buyer, profile);
    const id = s.caseId;
    await expect(svc.view(id, stranger)).rejects.toThrow(/not found/i);
    s = await svc.captureRequest(id, buyer, transcript, 'hinglish');
    expect(s.lineOrder).toEqual(['L1', 'L2']);
    expect((await svc.view(id, buyer)).next).toEqual({ kind: 'research', lineId: 'L1', itemName: 'door hinge' });

    const r1 = await svc.researchLine(id, buyer, 'L1');
    expect(r1.dropped).toBe(1);
    expect(r1.state.lines.L1.checklist.map((c) => c.key)).toEqual(['size', 'material', 'type']);
    expect(r1.state.lines.L1.hsnCode).toBe('8302');
    await svc.researchLine(id, buyer, 'L2');

    const photo = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    s = await svc.addUpload(id, buyer, photo, 'image/jpeg', 'photo', 'door.jpg');
    s = await svc.addUpload(id, buyer, new Uint8Array([37, 80, 68, 70]), 'application/pdf', 'bill', 'old-bill.pdf');
    let v = await svc.view(id, buyer);
    expect(v.next.kind).toBe('discrepancy');
    await expect(svc.confirmRequirement(id, buyer, 7)).rejects.toThrow(/conflicting/);

    await svc.answerSpec(id, buyer, 'L1', 'size', '100 mm');
    v = await svc.view(id, buyer);
    expect(v.next).toMatchObject({ kind: 'confirm', lineId: 'L2', key: 'material', value: 'SS 304' });
    if (v.next.kind !== 'confirm') throw new Error('expected confirm');
    await svc.confirmObserved(id, buyer, 'L2', 'material', 'SS 304', v.next.sourceIds[0]);
    expect((await svc.view(id, buyer)).next).toMatchObject({ kind: 'ask', lineId: 'L1', key: 'material' });
    await svc.answerSpec(id, buyer, 'L1', 'material', 'Mild steel, zinc-plated');
    await svc.answerSpec(id, buyer, 'L1', 'type', 'Butt hinge, ball bearing');
    await svc.answerSpec(id, buyer, 'L2', 'type', 'D-pull, 300 mm');
    expect((await svc.view(id, buyer)).next).toMatchObject({ kind: 'quantity', lineId: 'L1', usageUnits: 100 });
    s = await svc.setQuantity(id, buyer, 'L1', { perUsageUnit: 3 }, 'pcs');
    expect(s.lines.L1.quantity).toBe(300);
    await svc.setQuantity(id, buyer, 'L2', { total: 100 }, 'pcs');
    expect((await svc.view(id, buyer)).next).toEqual({ kind: 'ready' });
    s = await svc.confirmRequirement(id, buyer, 7);
    expect(s.status).toBe('sourcing');
    expect(s.requirement!.lines[0].specs.every((x) => x.status === 'confirmed')).toBe(true);

    // Phase 2: dealers
    const { center, places: found } = await svc.searchDealers(id, buyer, 25);
    expect(center.label).toMatch(/Your shop location/);
    s = await svc.addDealer(id, buyer, { ...found[0], city: found[0].city ?? 'Pune', stateCode: null, stateName: found[0].stateName, source: 'openStreetMap', sourceRef: found[0].placeId });
    expect((await svc.searchDealers(id, buyer, 25)).places).toEqual([]);
    const dA = Object.keys(s.dealers)[0];
    expect(s.dealers[dA].stateCode).toBe('27');
    s = await svc.addDealer(id, buyer, { name: 'Naroda Metal Fittings', city: 'Ahmedabad', stateCode: '24', phoneE164: '+919800000002', address: null, source: 'buyer', sourceRef: null, location: { lat: 23.07, lng: 72.66 } });
    s = await svc.addDealer(id, buyer, { name: 'Rajkot Steel Fittings', city: 'Rajkot', stateCode: '24', phoneE164: '+919800000003', address: null, source: 'buyer', sourceRef: null, location: null });
    await expect(svc.addDealer(id, buyer, { name: 'Dup', city: 'Pune', stateCode: '27', phoneE164: '+919800000002', address: null, source: 'buyer', sourceRef: null, location: null })).rejects.toThrow(/already added/);
    const [, dB, dC] = Object.keys(s.dealers);
    expect(s.dealers[dC].location).not.toBeNull();
    expect(s.dealers[dC].locationLabel).toBe('Rajkot, India (approximate, from the city name)');

    // Phase 3: outreach needs a mandate first
    await expect(svc.approveOutreach(id, buyer, [dA])).rejects.toThrow(/walk-away/);
    await svc.setMandate(id, buyer, { lines: { L1: { targetPaise: 4500, walkAwayPaise: 5200 }, L2: { targetPaise: 11500, walkAwayPaise: 13000 } }, maxDeliveryDays: 7, allowCalls: true, freightRatePaisePerKm: null });
    expect((await svc.previewOutreach(id, buyer))[0].text).toMatch(/AI assistant requesting a quotation on behalf of Jadhav Welding Works/);
    s = await svc.approveOutreach(id, buyer, [dA, dB, dC]);
    expect(Object.values(s.outreach).map((o) => o.status)).toEqual(['sent', 'sent', 'sent']);
    expect(h.messenger.sent).toHaveLength(3);
    expect(h.messenger.sent[0]).toMatchObject({ tenantId: 'u1', to: '+919800000001', text: expect.stringMatching(/AI assistant requesting a quotation on behalf of Jadhav Welding Works/) });

    s = await svc.ingestDealerMessage(id, buyer, dA, A_MSG);
    expect(s.quotes).toHaveLength(1);
    s = await svc.ingestDealerMessage(id, buyer, dB, B_MSG1);
    expect(s.followups[dB]).toEqual(['delivery time in days', 'payment terms', 'transport / freight charges']);
    await svc.sendFollowup(id, buyer, dB);

    // Phase 4: call claims, then the written quote
    s = await svc.ingestCallTranscript(id, buyer, dB, B_CALL);
    expect(s.claims.map((c) => c.field)).toEqual(['unitPrice', 'unitPrice', 'deliveryDays', 'freight']);
    expect(s.dealers[dB].locationLabel).toBe('Naroda, Ahmedabad, India (approximate; Naroda Metal Fittings said: "Maal Naroda, Ahmedabad se aayega")');
    s = await svc.ingestDealerMessage(id, buyer, dB, B_MSG2);
    expect(s.payees[dB].upiId).toBe('naroda@okaxis');
    expect(s.followups[dB]).toBeUndefined();
    s = await svc.ingestDealerMessage(id, buyer, dC, C_MSG);

    const plan = await svc.negotiationPlan(id, buyer, dA);
    expect(plan[0].action).toEqual({ kind: 'counter', pricePaise: 4500, round: 1 });

    // Phase 5: compare, commitment check, approve, agreement, acceptance, payment
    v = await svc.view(id, buyer);
    const ev = v.evaluation!;
    const qB = s.quotes.filter((q) => q.dealer.dealerId === dB).pop()!;
    const qC = s.quotes.find((q) => q.dealer.dealerId === dC)!;
    expect(ev.recommendation.recommendedQuoteId).toBe(qB.quoteId);
    expect(ev.recommendation.cheapestQuoteId).toBe(qC.quoteId);
    expect(ev.recommendation.excluded).toEqual([{ quoteId: qC.quoteId, reasons: ['nonConforming'] }]);
    const totals = Object.fromEntries(ev.recommendation.evaluations.map((e) => [e.quoteId, e.cost?.totalPaise]));
    expect(Object.values(totals).sort()).toEqual([3_386_600, 3_540_000, 3_988_400]);
    expect(ev.blockers[qB.quoteId]).toEqual([{ kind: 'unresolvedConflict', claimId: expect.any(String), field: 'deliveryDays' }]);

    await svc.selectOffer(id, buyer, qB.quoteId);
    await expect(svc.approveDeal(id, buyer, qB.quoteId)).rejects.toThrow(/cannot be approved yet/);
    const conflict = ev.claimChecks[qB.quoteId].find((c) => c.status === 'conflict')!;
    await svc.resolveClaim(id, buyer, conflict.claimId);
    s = await svc.approveDeal(id, buyer, qB.quoteId);
    expect(s.approved!.totalPaise).toBe(3_540_000);

    const issued = await svc.issueAgreement(id, buyer, true);
    expect(issued.sent).toBe(true);
    const token = issued.link.split('/agreement/')[1];
    const pub = await svc.publicAgreement(token);
    expect(pub.text).toMatch(/Total payable: ₹35,400\.00/);
    expect(pub.text).toMatch(/IGST ₹5,400\.00/);
    expect(pub.text).toMatch(/written quotation terms above apply/);
    await expect(svc.acceptAgreement(token, '123456', { ip: '1.2.3.4', userAgent: 'test' })).rejects.toThrow(/Request an OTP first/);
    await svc.requestAcceptanceOtp(token);
    const otp = /is (\d{6})/.exec(h.messenger.sent[h.messenger.sent.length - 1].text!)![1];
    const wrong = otp === '000000' ? '111111' : '000000';
    await expect(svc.acceptAgreement(token, wrong, { ip: '1.2.3.4', userAgent: 'test' })).rejects.toThrow(/Wrong OTP/);
    await expect(svc.createAdvancePaymentLink(id, buyer)).rejects.toThrow(/after the supplier accepts/);
    await svc.acceptAgreement(token, otp, { ip: '1.2.3.4', userAgent: 'test' });
    expect((await svc.publicAgreement(token)).status).toBe('accepted');

    s = await svc.createAdvancePaymentLink(id, buyer);
    expect(s.status).toBe('closed');
    expect(s.payment!.amountPaise).toBe(1_770_000);
    expect(s.payment!.upiLink).toBe('upi://pay?pa=naroda%40okaxis&pn=Naroda%20Metal%20Fittings&am=17700.00&cu=INR&tn=Advance%20agr_' + s.agreement!.agreementId.slice(4) + '&tr=' + s.agreement!.agreementId);

    // Ledger: verifiable, and tampering is detected on load
    const chain = await h.cases.chain(id, buyer);
    expect(await verifyChain(chain)).toEqual({ valid: true, length: chain.length });
    expect(chain.length).toBeGreaterThan(40);
    const stored = h.repo.chains.get(id)!;
    stored[5] = { ...stored[5], at: '2020-01-01T00:00:00.000Z' };
    await expect(h.cases.get(id, buyer)).rejects.toThrow(AppError);
  });

  test('HSN: find online and accept, or skip so the dealer states HSN and GST rate', async () => {
    const sc = scripted() as Record<string, unknown[]>;
    (sc['spec research'] as { hsn: unknown }[]).forEach((r) => { r.hsn = null; });
    sc['hsn lookup'] = [{ candidates: [{ code: '8302', description: 'hinges', gstRatePercent: null, sourceUrl: HSN_PAGE.url, evidence: 'fall under HSN code 8302' }] }];
    const quoteLines = (gst: unknown) => [
      { lineId: 'L1', unitPriceRupees: 48, priceQuote: 'Hinge Rs 48', offeredSpecs: [], gstRatePercent: null },
      { lineId: 'L2', unitPriceRupees: 122, priceQuote: 'handle Rs 122', offeredSpecs: [], gstRatePercent: gst },
    ];
    const terms = {
      isQuote: true,
      priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
      freight: { kind: 'charged', amountRupees: 3400, quote: 'Transport 3400' },
      deliveryDays: { value: 5, quote: 'Delivery 5 days' },
      payment: { advancePercent: 50, balanceDue: 'beforeDispatch', netDays: null, quote: '50% advance, balance before dispatch' },
      upiId: null,
      gstin: null,
    };
    sc['quote extraction'] = [{ ...terms, lines: quoteLines(null) }, { ...terms, lines: quoteLines({ value: 18, quote: 'Handle GST 18%' }) }];
    const h = harness(sc, { search: new FakeSearch({ hinge: [HINGE_GUIDE, HSN_PAGE], handle: [HANDLE_GUIDE] }) });
    const { svc } = h;
    const id = (await svc.open(buyer, profile)).caseId;
    await svc.captureRequest(id, buyer, transcript, 'hinglish');
    await svc.researchLine(id, buyer, 'L1');
    await svc.researchLine(id, buyer, 'L2');
    const answers = [['L1', 'size', '100 mm'], ['L1', 'material', 'Mild steel, zinc-plated'], ['L1', 'type', 'Butt hinge, ball bearing'], ['L2', 'type', 'D-pull, 300 mm'], ['L2', 'material', 'SS 304']];
    for (const [l, k, val] of answers) await svc.answerSpec(id, buyer, l, k, val);
    await svc.setQuantity(id, buyer, 'L1', { total: 300 }, 'pcs');
    await svc.setQuantity(id, buyer, 'L2', { total: 100 }, 'pcs');
    expect((await svc.view(id, buyer)).next).toEqual({ kind: 'hsn', lineId: 'L1', itemName: 'door hinge', suggestion: null });
    await expect(svc.acceptHsnSuggestion(id, buyer, 'L1')).rejects.toThrow(/No HSN suggestion/);

    let s = await svc.findHsn(id, buyer, 'L1');
    expect(s.lines.L1.hsnSuggestion).toMatchObject({ code: '8302', gstRateBp: null, sourceIds: [expect.any(String)] });
    s = await svc.acceptHsnSuggestion(id, buyer, 'L1');
    expect(s.lines.L1.hsnCode).toBe('8302');
    expect((await svc.view(id, buyer)).next).toMatchObject({ kind: 'hsn', lineId: 'L2' });
    await expect(svc.confirmRequirement(id, buyer, null)).rejects.toThrow(/not complete/);
    await svc.skipHsn(id, buyer, 'L2');
    expect((await svc.view(id, buyer)).next).toEqual({ kind: 'ready' });
    s = await svc.confirmRequirement(id, buyer, null);
    expect(s.requirement!.lines[1]).toMatchObject({ hsnCode: null, gstRateBp: null });

    s = await svc.addDealer(id, buyer, { name: 'Naroda Metal Fittings', city: 'Ahmedabad', stateCode: '24', phoneE164: '+919800000002', address: null, source: 'buyer', sourceRef: null, location: null });
    const dealerId = Object.keys(s.dealers)[0];
    expect((await svc.previewOutreach(id, buyer))[0].text).toMatch(/the HSN code and GST rate/);
    s = await svc.ingestDealerMessage(id, buyer, dealerId, 'Hinge Rs 48, handle Rs 122, GST extra. Transport 3400. Delivery 5 days. 50% advance, balance before dispatch.');
    expect(s.followups[dealerId]).toEqual(['HSN code and GST rate for door handle']);
    let v = await svc.view(id, buyer);
    expect(v.evaluation!.recommendation.evaluations[0].notComparableReason?.code).toBe('GST_RATE_UNKNOWN');
    await svc.ingestDealerMessage(id, buyer, dealerId, 'Handle GST 18%');
    v = await svc.view(id, buyer);
    const e = v.evaluation!.recommendation.evaluations.find((x) => x.comparable)!;
    expect(e.cost!.lines.find((l) => l.lineId === 'L2')!.rateBp).toBe(1800);
    expect(e.cost!.totalPaise).toBe(3_540_000);
  });

  test('outreach failures are recorded, not hidden', async () => {
    const h = harness(scripted(), { search: new FakeSearch({ hinge: [HINGE_GUIDE, HSN_PAGE], handle: [HANDLE_GUIDE] }) });
    const id = await readyCase(h);
    let s = await h.svc.addDealer(id, buyer, { name: 'X', city: 'Pune', stateCode: '27', phoneE164: '+919800000009', address: null, source: 'buyer', sourceRef: null, location: null });
    const lines = { L1: { targetPaise: 4500, walkAwayPaise: 5200 }, L2: { targetPaise: 11500, walkAwayPaise: 13000 } };
    await h.svc.setMandate(id, buyer, { lines, maxDeliveryDays: null, allowCalls: false, freightRatePaisePerKm: null });
    h.messenger.fail = true;
    s = await h.svc.approveOutreach(id, buyer, Object.keys(s.dealers));
    expect(Object.values(s.outreach)[0]).toMatchObject({ status: 'failed', lastError: expect.stringMatching(/not linked/) });
  });

  test('token budget stops further AI calls', async () => {
    const h = harness(scripted(), { limits: { llmTokenBudgetPerCase: 100 } });
    const s = await h.svc.open(buyer, profile);
    await h.svc.captureRequest(s.caseId, buyer, transcript, 'hinglish');
    await expect(h.svc.researchLine(s.caseId, buyer, 'L1')).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  test('request with no item records the transcript and asks again', async () => {
    const h = harness({ 'request extraction': [{ items: [], unclear: ['no item named'] }] });
    const s = await h.svc.open(buyer, profile);
    await expect(h.svc.captureRequest(s.caseId, buyer, 'Best rate find karo', 'hinglish')).rejects.toThrow(/could not find an item/);
    expect((await h.svc.view(s.caseId, buyer)).state.request?.transcript).toBe('Best rate find karo');
  });

  test('quantities come from the transcript, not the model (live Bedrock gave hinges = 100 doors)', async () => {
    const h = harness({
      'request extraction': [{ items: [{ itemName: 'door hinge', searchQuery: 'hinge', quote: 'hinges', quantity: { value: 100, unit: 'pcs', quote: '100 safety doors' }, usage: { text: 'safety doors', unitsCount: 7, quote: '100 safety doors' } }], unclear: [] }],
    });
    const s = await h.svc.open(buyer, profile);
    const r = await h.svc.captureRequest(s.caseId, buyer, transcript, 'hinglish');
    expect(r.lines.L1.quantity).toBeNull();
    expect(r.lines.L1.item.usage?.unitsCount).toBe(100);
  });

  test('invented item words are rejected', async () => {
    const h = harness({ 'request extraction': [{ items: [{ itemName: 'door lock', searchQuery: 'lock', quote: 'locks', usage: null }], unclear: [] }] });
    const s = await h.svc.open(buyer, profile);
    await expect(h.svc.captureRequest(s.caseId, buyer, transcript, 'hinglish')).rejects.toMatchObject({ code: 'LLM_INVALID_OUTPUT' });
  });
});

async function readyCase(h: ReturnType<typeof harness>): Promise<string> {
  const { svc } = h;
  const s = await svc.open(buyer, profile);
  const id = s.caseId;
  await svc.captureRequest(id, buyer, transcript, 'hinglish');
  await svc.researchLine(id, buyer, 'L1');
  await svc.researchLine(id, buyer, 'L2');
  const answers = [['L1', 'size', '100 mm'], ['L1', 'material', 'Mild steel, zinc-plated'], ['L1', 'type', 'Butt hinge, ball bearing'], ['L2', 'type', 'D-pull, 300 mm'], ['L2', 'material', 'SS 304']];
  for (const [l, k, val] of answers) {
    await svc.answerSpec(id, buyer, l, k, val);
  }
  await svc.setQuantity(id, buyer, 'L1', { total: 300 }, 'pcs');
  await svc.setQuantity(id, buyer, 'L2', { total: 100 }, 'pcs');
  await svc.confirmRequirement(id, buyer, null);
  return id;
}

describe('shop location checks', () => {
  const mumbai: BuyerProfile = { businessName: 'Utsav', stateCode: '27', city: 'Mumbai', location: { lat: 12.92, lng: 77.67 } };
  test('rejects a device location in another state', async () => {
    const maps = new FakeMaps(); maps.state = 'Karnataka';
    await expect(harness({}, { maps }).svc.open(buyer, mumbai)).rejects.toThrow('The shop location is in Karnataka, not in the state you chose');
  });
  test('rejects a device location far from the typed city', async () => {
    await expect(harness({}).svc.open(buyer, mumbai)).rejects.toThrow(/The shop location is \d+ km from Mumbai/);
  });
  test('accepts a location in the city, and a case without one', async () => {
    const h = harness({});
    await expect(h.svc.open(buyer, { ...mumbai, location: { lat: 19.1, lng: 72.9 }, locationLabel: 'Andheri, Mumbai' })).resolves.toMatchObject({ buyer: { locationLabel: 'Andheri, Mumbai' } });
    await expect(h.svc.open(buyer, { ...mumbai, location: null })).resolves.toBeTruthy();
  });
  test('finds a typed address on the map, or says it was not found', async () => {
    const h = harness({});
    await expect(h.svc.findPlace('Navghar, Vasai East')).resolves.toMatchObject({ label: 'Navghar, Vasai East' });
    await expect(h.svc.findPlace('Atlantis')).rejects.toThrow(/Could not find "Atlantis"/);
    await expect(h.svc.findPlace('Atlantis Lane, Pune')).resolves.toMatchObject({ label: 'Pune' });
  });
});