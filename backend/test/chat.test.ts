import { FakeSearch, harness } from './helpers';
import { groundMerchants, indianPhoneToE164 } from '../src/interpretation/extractors';
import { chatFacts, MAX_CHAT_REPLIES, nextChatStep } from '../src/planning/chat';
import { CaseState } from '../src/session/caseState';
import { Actor, BuyerProfile } from '../src/session/events';

const buyer: Actor = { kind: 'buyer', userId: 'u1' };
const profile: BuyerProfile = { businessName: 'Jadhav Welding Works', stateCode: '27', city: 'Pune', location: null };
const PHONE = '+919800000002';
const GUIDE = { url: 'https://g.example/h', title: 'Hinges', content: 'Hinges come in sizes of 100 mm. HSN code 8302 applies.' };
const LISTING = { url: 'https://listing.example.in/pune-hinges', title: 'Hinge dealers in Pune', content: 'Shree Ganesh Hardware, Bhosari. Call +91 98220 12345. Deccan Steel Fittings 020-2567 8901.' };

const terms = {
  priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
  freight: { kind: 'charged', amountRupees: 500, quote: 'Transport 500' },
  deliveryDays: { value: 4, quote: 'Delivery 4 days' },
  payment: { advancePercent: 50, balanceDue: 'onDelivery', netDays: null, quote: '50% advance baaki delivery pe' },
  upiId: null, gstin: null, dispatchFrom: null,
};
const quoteAt = (price: number, quote: string) => ({ isQuote: true, lines: [{ lineId: 'L1', unitPriceRupees: price, priceQuote: quote, priceUnit: null, offeredSpecs: [], gstRatePercent: null }], ...terms });
const MSG1 = 'Hinge 100 mm Rs 52 per piece. GST extra. Transport 500. Delivery 4 days. 50% advance baaki delivery pe.';

function scripted(extra: Record<string, unknown[]> = {}) {
  return {
    'request extraction': [{ items: [{ itemName: 'door hinge', searchQuery: 'hinge', quote: 'hinges', usage: null }], unclear: [] }],
    'spec research': [{ specs: [{ key: 'size', label: 'Size', whyItMatters: 'fit', options: ['100 mm'], sourceUrl: GUIDE.url, evidence: 'sizes of 100 mm' }], hsn: { code: '8302', sourceUrl: GUIDE.url, evidence: 'HSN code 8302' } }],
    ...extra,
  };
}

async function readyCase(h: ReturnType<typeof harness>): Promise<{ caseId: string; dealerId: string }> {
  const { svc } = h;
  const caseId = (await svc.open(buyer, profile)).caseId;
  await svc.captureRequest(caseId, buyer, 'Mujhe 300 hinges chahiye', 'hinglish');
  await svc.researchLine(caseId, buyer, 'L1');
  await svc.answerSpec(caseId, buyer, 'L1', 'size', '100 mm');
  await svc.confirmRequirement(caseId, buyer, null);
  const s = await svc.addDealer(caseId, buyer, { name: 'Naroda Metal Fittings', city: 'Pune', stateCode: '27', phoneE164: PHONE, address: null, source: 'buyer', sourceRef: null, location: null });
  await svc.setMandate(caseId, buyer, { lines: { L1: { targetPaise: 4500, walkAwayPaise: 5500 } }, maxDeliveryDays: null, allowCalls: true, freightRatePaisePerKm: null });
  return { caseId, dealerId: Object.keys(s.dealers)[0] };
}
const inbound = (text: string, n: number) => ({ tenantId: 'u1', fromE164: PHONE, waMessageId: `WA${n}`, at: '2025-01-10T09:00:00Z', text, attachment: null });

describe('AI chat on WhatsApp', () => {
  test('quote request, best price once, counter at target, then thanks and stop; never more after it ends', async () => {
    const h = harness(scripted({
      'quote extraction': [quoteAt(52, 'Rs 52 per piece'), quoteAt(50, '50 kar denge'), quoteAt(45, 'Ok 45 final'), quoteAt(45, 'Ok 45 final')],
      'chat reply': [
        { text: 'Namaste ji, quote ke liye dhanyavaad. Kya is quantity ke liye yeh aapka best price hai?' },
        { text: 'Kya aap 300 hinge ₹45 per piece mein de sakte hain? Aaj hi confirm ho jayega.' },
        { text: 'Dhanyavaad ji, Jadhav Welding Works jaldi hi confirm karenge.' },
      ],
    }), { search: new FakeSearch({ hinge: [GUIDE] }) });
    const { caseId, dealerId } = await readyCase(h);
    let s = (await h.svc.view(caseId, buyer)).state;
    expect(s.dealers[dealerId].onWhatsApp).toBe(true);

    s = await h.svc.startChat(caseId, buyer, dealerId);
    expect(s.chats[dealerId]).toMatchObject({ status: 'active', replies: 0 });
    expect(h.messenger.sent).toHaveLength(1);
    expect(h.messenger.sent[0].text).toMatch(/AI assistant requesting a quotation/);

    await h.svc.ingestWhatsApp(inbound(MSG1, 1));
    expect(h.messenger.sent[1].text).toMatch(/best price/);
    await h.svc.ingestWhatsApp(inbound('Haan 50 kar denge.', 2));
    expect(h.messenger.sent[2].text).toMatch(/₹45/);
    s = (await h.svc.view(caseId, buyer)).state;
    expect(s.counterRounds[dealerId]).toBe(1);

    await h.svc.ingestWhatsApp(inbound('Ok 45 final.', 3));
    s = (await h.svc.view(caseId, buyer)).state;
    expect(s.chats[dealerId]).toMatchObject({ status: 'ended', endedReason: 'quoteComplete', replies: 3, bestPriceAsked: true });
    expect(s.quotes[s.quotes.length - 1].lines[0].unitPricePaise).toBe(4500);
    expect(s.approved).toBeNull();
    expect(h.messenger.sent).toHaveLength(4);

    await h.svc.ingestWhatsApp(inbound('Thank you', 4));
    expect(h.messenger.sent).toHaveLength(4);
    // A gateway retry of an already processed message is ignored.
    expect(await h.svc.ingestWhatsApp(inbound('Ok 45 final.', 3))).toMatchObject({ routed: true, duplicate: true });
    expect(h.messenger.sent).toHaveLength(4);
    const chain = await h.cases.chain(caseId, buyer);
    expect(chain.filter((e) => e.type === 'chat.replied').map((e) => (e.payload as { actor: Actor }).actor)).toEqual(Array(3).fill({ kind: 'system', component: 'ai-chat' }));
  });

  test('a draft with a number not in the facts is replaced by the fixed template', async () => {
    const h = harness(scripted({ 'quote extraction': [quoteAt(52, 'Rs 52 per piece')], 'chat reply': [{ text: 'Best price 49 chalega?' }] }), { search: new FakeSearch({ hinge: [GUIDE] }) });
    const { caseId, dealerId } = await readyCase(h);
    await h.svc.startChat(caseId, buyer, dealerId);
    await h.svc.ingestWhatsApp(inbound(MSG1, 1));
    expect(h.messenger.sent[1].text).toBe('Namaste Naroda Metal Fittings ji, quote ke liye dhanyavaad. Kya is quantity ke liye yeh aapka best price hai? Jadhav Welding Works kuch dealers se compare kar rahe hain.');
    const chain = await h.cases.chain(caseId, buyer);
    expect(chain.find((e) => e.type === 'chat.replied')!.payload).toMatchObject({ event: { wording: 'template', action: 'askBestPrice' } });
  });

  test('buyer can stop the chat; the AI then stays silent', async () => {
    const h = harness(scripted({ 'quote extraction': [quoteAt(52, 'Rs 52 per piece')] }), { search: new FakeSearch({ hinge: [GUIDE] }) });
    const { caseId, dealerId } = await readyCase(h);
    await h.svc.startChat(caseId, buyer, dealerId);
    const s = await h.svc.stopChat(caseId, buyer, dealerId);
    expect(s.chats[dealerId]).toMatchObject({ status: 'ended', endedReason: 'buyerStopped' });
    await h.svc.ingestWhatsApp(inbound(MSG1, 1));
    expect(h.messenger.sent).toHaveLength(1);
    await expect(h.svc.stopChat(caseId, buyer, dealerId)).rejects.toThrow(/No active AI chat/);
  });

  test('a send failure ends the chat with the reason', async () => {
    const h = harness(scripted({ 'quote extraction': [quoteAt(52, 'Rs 52 per piece')], 'chat reply': [{ text: 'Kya yeh best price hai?' }] }), { search: new FakeSearch({ hinge: [GUIDE] }) });
    const { caseId, dealerId } = await readyCase(h);
    await h.svc.startChat(caseId, buyer, dealerId);
    h.messenger.fail = true;
    await h.svc.ingestWhatsApp(inbound(MSG1, 1));
    const s = (await h.svc.view(caseId, buyer)).state;
    expect(s.chats[dealerId]).toMatchObject({ status: 'ended', endedReason: 'failed', endedDetail: expect.stringMatching(/not linked/) });
  });

  test('chat needs WhatsApp, a mandate and the buyer', async () => {
    const h = harness(scripted(), { search: new FakeSearch({ hinge: [GUIDE] }) });
    h.messenger.notOnWhatsApp.add(PHONE);
    const { caseId, dealerId } = await readyCase(h);
    expect((await h.svc.view(caseId, buyer)).state.dealers[dealerId].onWhatsApp).toBe(false);
    await expect(h.svc.startChat(caseId, buyer, dealerId)).rejects.toThrow(/not on WhatsApp/);
    await expect(h.svc.startChat(caseId, { kind: 'buyer', userId: 'u2' }, dealerId)).rejects.toThrow(/not found/i);
  });

  test('WhatsApp check is skipped without a linked number, and can be run later', async () => {
    const h = harness(scripted(), { search: new FakeSearch({ hinge: [GUIDE] }) });
    h.messenger.fail = true;
    const { caseId, dealerId } = await readyCase(h);
    expect((await h.svc.view(caseId, buyer)).state.dealers[dealerId].onWhatsApp).toBeNull();
    await expect(h.svc.checkWhatsApp(caseId, buyer)).rejects.toThrow(/not linked/);
    h.messenger.fail = false;
    expect((await h.svc.checkWhatsApp(caseId, buyer)).dealers[dealerId].onWhatsApp).toBe(true);
  });
});

describe('chat planner', () => {
  const base = (patch: Partial<CaseState>): CaseState => ({
    chats: { d1: { status: 'active', startedAt: '', replies: 0, bestPriceAsked: false, endedReason: null, endedDetail: null } },
    followups: {}, counterRounds: {}, quotes: [], mandate: { lines: { L1: { targetPaise: 4500, walkAwayPaise: 5500 } }, maxDeliveryDays: null, allowCalls: false, freightRatePaisePerKm: null },
    ...patch,
  }) as unknown as CaseState;
  const quote = (paise: number) => ({ dealer: { dealerId: 'd1' }, lines: [{ lineId: 'L1', unitPricePaise: paise }] });
  const chat = (p: object) => ({ d1: { status: 'active' as const, startedAt: '', replies: 1, bestPriceAsked: true, endedReason: null, endedDetail: null, ...p } });
  test('asks for terms first, then best price, then counters, then stops', () => {
    expect(nextChatStep(base({}), 'd1')).toMatchObject({ kind: 'askMissing', missing: expect.arrayContaining(['payment terms']) });
    expect(nextChatStep(base({ quotes: [quote(5200)] as never, followups: { d1: ['delivery time in days'] } }), 'd1')).toEqual({ kind: 'askMissing', missing: ['delivery time in days'] });
    expect(nextChatStep(base({ quotes: [quote(5200)] as never }), 'd1')).toEqual({ kind: 'askBestPrice' });
    expect(nextChatStep(base({ quotes: [quote(5200)] as never, chats: chat({}) }), 'd1')).toEqual({ kind: 'counter', prices: { L1: 4500 }, round: 1 });
    expect(nextChatStep(base({ quotes: [quote(5200)] as never, chats: chat({}), counterRounds: { d1: 1 } }), 'd1')).toEqual({ kind: 'counter', prices: { L1: 4800 }, round: 2 });
    expect(nextChatStep(base({ quotes: [quote(5200)] as never, chats: chat({}), counterRounds: { d1: 2 } }), 'd1')).toEqual({ kind: 'end', reason: 'quoteComplete' });
    expect(nextChatStep(base({ quotes: [quote(6000)] as never, chats: chat({}), counterRounds: { d1: 2 } }), 'd1')).toEqual({ kind: 'end', reason: 'roundsExhausted' });
    expect(nextChatStep(base({ quotes: [quote(4400)] as never, chats: chat({}) }), 'd1')).toEqual({ kind: 'end', reason: 'quoteComplete' });
    expect(nextChatStep(base({ chats: chat({ replies: MAX_CHAT_REPLIES }) }), 'd1')).toEqual({ kind: 'end', reason: 'replyLimit' });
  });
  test('facts never carry the walk-away price', () => {
    const s = { buyer: { businessName: 'Jadhav', city: 'Pune' } } as unknown as CaseState;
    const req = { lines: [{ lineId: 'L1', quantity: 300, unit: 'pcs', itemName: 'door hinge' }] } as never;
    const f = chatFacts(s, req, 'Naroda', { kind: 'counter', prices: { L1: 4500 }, round: 1 });
    expect(f).toMatch(/₹45\.00 per pcs/);
    expect(f).not.toMatch(/55/);
  });
});

describe('dealer discovery', () => {
  test('merchant directory is listed with every search, once per number', async () => {
    const h = harness(scripted(), { search: new FakeSearch({ hinge: [GUIDE] }), directory: [
      { name: 'Shree Ganesh Traders', phoneE164: '+919800000011', channel: 'whatsapp', area: 'Bhosari' },
      { name: 'Metro Industrial Supplies', phoneE164: PHONE, channel: 'call', area: null },
    ] });
    const { caseId } = await readyCase(h);
    const r = await h.svc.searchDealers(caseId, buyer, 10);
    expect(r.directoryConfigured).toBe(true);
    expect(r.places.filter((p) => p.source === 'directory').map((p) => [p.name, p.channel])).toEqual([['Shree Ganesh Traders', 'whatsapp']]);
    const none = harness(scripted(), { search: new FakeSearch({ hinge: [GUIDE] }), directory: null });
    expect((await none.svc.searchDealers((await readyCase(none)).caseId, buyer, 10)).directoryConfigured).toBe(false);
  });

  test('web search keeps only numbers printed on the cited page', async () => {
    const h = harness(scripted({ 'merchant search': [{ merchants: [
      { name: 'Shree Ganesh Hardware', phone: '+91 98220 12345', address: 'Bhosari', sourceUrl: LISTING.url, evidence: 'Shree Ganesh Hardware, Bhosari. Call +91 98220 12345' },
      { name: 'Deccan Steel Fittings', phone: '020-2567 8901', address: null, sourceUrl: LISTING.url, evidence: 'Deccan Steel Fittings 020-2567 8901' },
      { name: 'Invented Traders', phone: '+91 99999 00000', address: null, sourceUrl: LISTING.url, evidence: 'Shree Ganesh Hardware, Bhosari' },
      { name: 'Elsewhere', phone: '+91 98220 12345', address: null, sourceUrl: 'https://other.example', evidence: 'x' },
    ] }] }), { search: new FakeSearch({ dealers: [LISTING], hinge: [GUIDE] }) });
    const { caseId } = await readyCase(h);
    const r = await h.svc.searchDealersWeb(caseId, buyer);
    expect(r.places.map((p) => [p.name, p.phoneE164, p.source, p.mapsUri])).toEqual([
      ['Shree Ganesh Hardware', '+919822012345', 'webSearch', LISTING.url],
      ['Deccan Steel Fittings', '+912025678901', 'webSearch', LISTING.url],
    ]);
  });

  test('Indian phone formats', () => {
    expect(indianPhoneToE164('+91 86684 89637')).toBe('+918668489637');
    expect(indianPhoneToE164('08047643189')).toBe('+918047643189');
    expect(indianPhoneToE164('022-2345 6789')).toBe('+912223456789');
    expect(indianPhoneToE164('12345')).toBeNull();
    expect(groundMerchants({ merchants: [] }, [])).toEqual([]);
  });
});
