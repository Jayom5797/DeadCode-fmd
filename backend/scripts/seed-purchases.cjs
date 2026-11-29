// Seeds complete purchases (all seven steps) into the buyer accounts, through the real services, so the
// ledger, evidence and every screen are consistent. Usage (after `npx tsc`):
//   node scripts/seed-purchases.cjs --dry-run        in-memory, nothing written to AWS
//   node scripts/seed-purchases.cjs --live --bucket <EVIDENCE_BUCKET of the API Lambda>   writes to the dev stack (ap-south-1)
// Scripted: the buyer's spoken request, dealer messages, call transcripts and their readings (each reading
// still passes the app's own grounding checks). Real: spec research results (Tavily + Bedrock, captured in
// seed/research.json) and OpenStreetMap place lookups. Nothing is sent to anyone: messages go to an
// in-process outbox, calls use an in-process provider. Dealer numbers are in the +91 5xxxx range, which
// is not used for Indian mobiles.
const fs = require('fs');
const path = require('path');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { S3Client } = require('@aws-sdk/client-s3');
const { verifyChain } = require('@findmydeal/core');
const { DynamoCaseRepository, S3EvidenceStore, MemoryCaseRepository, MemoryEvidenceStore } = require('../lib/adapters/storage');
const { OpenStreetMap } = require('../lib/adapters/maps');
const { OSM_USER_AGENT } = require('../lib/api/runtime');
const { ProcurementService } = require('../lib/app/procurement');
const { QuoteCallService } = require('../lib/app/calls');
const { AppError } = require('../lib/errors');
const { CaseService } = require('../lib/session/caseService');
const { randomIds } = require('../lib/session/ports');

const REGION = 'ap-south-1';
const TABLE = 'FindMyDeal-Foundation-dev-PurchasesTable090EA98E-944LATNZ3H4G';
const APP_URL = 'https://d3660o5qh6258o.cloudfront.net';
const RESEARCH = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed', 'research.json'), 'utf8'));

// ---------- in-process adapters ----------

/** Clock set per step to a realistic time; each read moves it on by a second or two. */
class SimClock {
  constructor() { this.t = 0; }
  at(isoUtc) { this.t = Date.parse(isoUtc); }
  now() { this.t += 1000 + Math.floor(Math.random() * 1500); return new Date(this.t).toISOString(); }
}

/** Scripted model readings per purpose; the real schema and verify() checks still run. */
class ScriptedLlm {
  constructor() { this.queue = {}; }
  push(purpose, value, usage) { (this.queue[purpose] ??= []).push({ value, usage }); }
  async extract(req) {
    const next = this.queue[req.purpose]?.shift();
    if (!next) throw new Error(`No scripted output for ${req.purpose}`);
    const value = req.schema.parse(next.value);
    const problems = req.verify?.(value) ?? [];
    if (problems.length) throw new AppError('LLM_INVALID_OUTPUT', `Scripted ${req.purpose} failed validation`, 'Fix the seed data', { problems });
    return { value, usage: next.usage ?? { inputTokens: 1800 + Math.floor(Math.random() * 900), outputTokens: 240 + Math.floor(Math.random() * 160) } };
  }
}

/** Returns the captured real search results for the matching item. */
class CapturedSearch {
  async search(query) {
    const q = query.toLowerCase();
    const id = q.includes('rj45') ? 'rj45' : q.includes('cat6') ? 'cable' : q.includes('hinge') ? 'hinge' : q.includes('handle') ? 'handle' : null;
    return id ? RESEARCH[id].results : [];
  }
}

/** Outbox: keeps what would have been sent; never sends. */
class Outbox {
  constructor() { this.sent = []; }
  async sendText(tenantId, to, text) { this.sent.push({ tenantId, to, text }); return `3EB0${Math.random().toString(16).slice(2, 18).toUpperCase()}`; }
}

class InProcessCalls {
  constructor() { this.name = 'omnidimension'; this.briefs = []; }
  async dispatch(brief) { this.briefs.push(brief); return { provider: 'omnidimension', externalCallId: String(11600000 + Math.floor(Math.random() * 90000)), account: brief.__account ?? 'acc2' }; }
}

const noSpeech = { transcribe: async () => { throw new Error('not used'); }, available: async () => false };

// ---------- helpers ----------

const log = (...a) => console.log(...a);
const assert = (cond, msg) => { if (!cond) throw new Error(`Seed check failed: ${msg}`); };
const ist = (s) => new Date(Date.parse(`${s}+05:30`)).toISOString(); // "2026-11-25T10:12" IST -> UTC ISO

function researchOutput(id) {
  return RESEARCH[id].raw;
}

/** Runs one purchase end to end. `p` is the purchase script below. */
async function runPurchase(env, p) {
  const { svc, calls, clock, llm, outbox, provider, cases } = env;
  const buyer = { kind: 'buyer', userId: p.ownerId };
  const step = (when, label) => { clock.at(ist(when)); log(`  ${when} IST  ${label}`); };

  step(p.t.open, 'open purchase');
  const place = await svc.findPlace(`${p.buyer.address}, ${p.buyer.city}`);
  let s = await svc.open(buyer, { ...p.buyer, location: { lat: Number(place.lat.toFixed(5)), lng: Number(place.lng.toFixed(5)) }, locationLabel: place.label });
  const caseId = s.caseId;
  log(`    case ${caseId}; shop at ${place.label.slice(0, 70)}`);

  step(p.t.request, 'spoken request');
  llm.push('request extraction', p.requestExtraction);
  s = await svc.captureRequest(caseId, buyer, p.request, p.language);

  for (const [i, lineId] of s.lineOrder.entries()) {
    step(p.t.research[i], `research ${lineId}`);
    llm.push('spec research', researchOutput(p.researchIds[i]));
    s = (await svc.researchLine(caseId, buyer, lineId)).state;
  }
  for (const q of p.quantities ?? []) {
    step(q.at, `quantity ${q.lineId}`);
    s = await svc.setQuantity(caseId, buyer, q.lineId, q.answer, q.unit);
  }
  for (const a of p.specAnswers) {
    clock.at(ist(a.at));
    s = await svc.answerSpec(caseId, buyer, a.lineId, a.key, a.value);
  }
  log(`  ${p.specAnswers[p.specAnswers.length - 1].at} IST  answered ${p.specAnswers.length} specification questions`);
  step(p.t.confirm, 'confirm requirement');
  s = await svc.confirmRequirement(caseId, buyer, p.requiredWithinDays);

  step(p.t.dealers, 'add dealers');
  const ids = {};
  for (const d of p.dealers) {
    s = await svc.addDealer(caseId, buyer, { name: d.name, city: d.city, stateCode: d.stateCode, phoneE164: d.phone, address: d.address, source: 'buyer', sourceRef: null, location: null });
    ids[d.key] = Object.values(s.dealers).find((x) => x.phoneE164 === d.phone).dealerId;
    log(`    ${d.key} ${d.name}: ${s.dealers[ids[d.key]].locationLabel ?? 'location unknown'}`);
  }
  step(p.t.mandate, 'negotiation limits');
  s = await svc.setMandate(caseId, buyer, p.mandate);

  step(p.t.rfq, `WhatsApp RFQ to ${p.whatsappDealers.join(', ')}`);
  s = await svc.approveOutreach(caseId, buyer, p.whatsappDealers.map((k) => ids[k]));

  // AI call
  step(p.call.at, `AI call to ${p.call.dealer}`);
  const view = await calls.call(caseId, buyer, ids[p.call.dealer], p.call.language);
  const brief = provider.briefs[provider.briefs.length - 1];
  step(p.call.endedAt, 'call report webhook');
  llm.push('call extraction', p.call.extraction);
  const transcript = p.call.transcript(brief);
  const payload = {
    call_id: p.call.providerCallId,
    call_request_id: Number(view.external_call_id),
    call_status: 'completed',
    to_number: brief.toE164,
    recording_url: null,
    hangup_reason: false,
    metadata: { case_id: caseId, quote_call_id: view.id, account: view.account },
    call_report: { summary: p.call.summary, full_conversation: transcript, extracted_variables: p.call.reported },
  };
  assert((await calls.omniWebhook(await calls.omniWebhookToken(), payload)).ok, 'webhook accepted');
  s = (await svc.view(caseId, buyer)).state;
  const verbal = s.quotes.filter((q) => q.dealer.dealerId === ids[p.call.dealer]).pop();
  assert(verbal && verbal.confirmation === 'unconfirmed', `call gave a verbal quote (${JSON.stringify(s.followups[ids[p.call.dealer]] ?? [])})`);

  // Written replies
  for (const r of p.replies) {
    step(r.at, `${r.dealer} writes on WhatsApp`);
    if (r.extraction) llm.push('quote extraction', r.extraction);
    if (r.kind === 'confirmation') {
      const code = (await svc.view(caseId, buyer)).state.confirmations[ids[r.dealer]].code;
      s = await svc.ingestDealerMessage(caseId, { kind: 'system', component: 'whatsapp-inbound' }, ids[r.dealer], r.text(code));
    } else {
      s = await svc.ingestDealerMessage(caseId, { kind: 'system', component: 'whatsapp-inbound' }, ids[r.dealer], r.text);
    }
    if (r.after === 'requestConfirmation') { step(r.afterAt, `ask ${r.confirmDealer ?? r.dealer} to confirm in writing`); s = await svc.requestConfirmation(caseId, buyer, ids[r.confirmDealer ?? r.dealer]); }
    if (r.after === 'counter') { step(r.afterAt, `counter-offer to ${r.dealer}`); s = await svc.sendCounterOffer(caseId, buyer, ids[r.dealer]); }
    if (r.expectQuote) assert(s.quotes.some((q) => q.dealer.dealerId === ids[r.dealer] && q.confirmation === 'dealerConfirmedInWriting'), `${r.dealer} written quote recorded (${JSON.stringify(s.followups[ids[r.dealer]] ?? [])})`);
  }

  // Compare and approve
  step(p.t.decide, 'compare, resolve, approve');
  let v = await svc.view(caseId, buyer);
  const ev = v.evaluation;
  const current = (k) => v.state.quotes.filter((q) => q.dealer.dealerId === ids[k] && q.confirmation === 'dealerConfirmedInWriting').pop();
  for (const e of ev.recommendation.evaluations) {
    const d = Object.entries(ids).find(([, id]) => v.state.quotes.find((q) => q.quoteId === e.quoteId)?.dealer.dealerId === id)?.[0];
    log(`    ${d}: total ${e.cost ? (e.cost.totalPaise / 100).toFixed(2) : 'n/a'}, spec ${e.specMatchPercent}%, ${e.conformance}, score ${e.score ? e.score.total.toFixed(1) : '-'}`);
  }
  const winner = current(p.winner);
  assert(ev.recommendation.recommendedQuoteId === winner.quoteId, `recommended is ${p.winner}`);
  for (const c of ev.claimChecks[winner.quoteId].filter((x) => x.status === 'conflict')) s = await svc.resolveClaim(caseId, buyer, c.claimId);
  s = await svc.selectOffer(caseId, buyer, winner.quoteId);
  s = await svc.approveDeal(caseId, buyer, winner.quoteId);
  log(`    approved total ₹${(s.approved.totalPaise / 100).toFixed(2)}`);

  step(p.t.agreement, 'issue agreement');
  const issued = await svc.issueAgreement(caseId, buyer, true);
  const token = issued.link.split('/agreement/')[1];
  step(p.t.otp, 'dealer opens link, requests OTP and accepts');
  await svc.requestAcceptanceOtp(token);
  const otp = /is (\d{6})/.exec(outbox.sent[outbox.sent.length - 1].text)[1];
  clock.at(new Date(Date.parse(ist(p.t.otp)) + 70_000).toISOString());
  await svc.acceptAgreement(token, otp, p.acceptMeta);
  step(p.t.payment, 'advance payment link');
  s = await svc.createAdvancePaymentLink(caseId, buyer);
  assert(s.status === 'closed', 'purchase closed');

  const chain = await cases.chain(caseId, buyer);
  const check = await verifyChain(chain);
  assert(check.valid, 'ledger verifies');
  log(`    closed; advance ₹${(s.payment.amountPaise / 100).toFixed(2)}; ledger ${chain.length} entries, valid=${check.valid}`);
  return caseId;
}

// ---------- the purchases ----------

const OM = 'a1037d8a-2051-7065-a5fc-5949361b4483';
const UTSAV = '41530dda-40f1-70e8-0d47-967ca504e585';

const omPurchase = {
  ownerId: OM,
  buyer: { businessName: 'Om Fabrication', stateCode: '27', city: 'Vasai', address: 'Ambadi Road' },
  language: 'hinglish',
  request: 'Mujhe 100 safety doors ke liye hinges aur handles chahiye. Har door pe teen hinges lagenge aur ek handle. Achha rate dhoondo, delivery ek hafte ke andar chahiye.',
  requestExtraction: {
    items: [
      { itemName: 'door hinge', searchQuery: 'steel door hinge', quote: 'hinges', usage: { text: '100 safety doors', quote: '100 safety doors' } },
      { itemName: 'door handle', searchQuery: 'steel door pull handle', quote: 'handles', usage: { text: '100 safety doors', quote: '100 safety doors' } },
    ],
    unclear: [],
  },
  researchIds: ['hinge', 'handle'],
  quantities: [
    { at: '2026-11-25T10:18', lineId: 'L1', answer: { perUsageUnit: 3 }, unit: 'pcs' },
    { at: '2026-11-25T10:18', lineId: 'L2', answer: { perUsageUnit: 1 }, unit: 'pcs' },
  ],
  specAnswers: [
    { at: '2026-11-25T10:19', lineId: 'L1', key: 'size', value: '4" x 4"' },
    { at: '2026-11-25T10:19', lineId: 'L1', key: 'material', value: 'Stainless Steel' },
    { at: '2026-11-25T10:20', lineId: 'L1', key: 'finish', value: 'Satin' },
    { at: '2026-11-25T10:20', lineId: 'L1', key: 'grade', value: '304' },
    { at: '2026-11-25T10:21', lineId: 'L1', key: 'standard', value: 'Not required' },
    { at: '2026-11-25T10:22', lineId: 'L2', key: 'type', value: 'D-type pull handle, 300 mm' },
    { at: '2026-11-25T10:22', lineId: 'L2', key: 'standard', value: 'Not required' },
  ],
  requiredWithinDays: 7,
  dealers: [
    { key: 'A', name: 'Shree Sai Hardware & Fittings', city: 'Vasai', stateCode: '27', phone: '+915550200111', address: 'Vasai West' },
    { key: 'B', name: 'Mahavir Steel Hardware', city: 'Bhiwandi', stateCode: '27', phone: '+915550200122', address: 'Kalher' },
    { key: 'C', name: 'Patel Door Fittings', city: 'Vapi', stateCode: '24', phone: '+915550200133', address: null },
  ],
  mandate: { lines: { L1: { targetPaise: 4500, walkAwayPaise: 5200 }, L2: { targetPaise: 11500, walkAwayPaise: 13000 } }, maxDeliveryDays: 7, allowCalls: true, freightRatePaisePerKm: null },
  whatsappDealers: ['A', 'C'],
  call: {
    dealer: 'B', language: 'hi', at: '2026-11-25T10:41', endedAt: '2026-11-25T10:45', providerCallId: 12207415,
    transcript: (b) => [
      `LLM: ${b.disclosure}`,
      'User: Haan bolo, kya chahiye?',
      'LLM: Aap Hindi, Marathi ya English mein se kis bhasha mein baat karna pasand karenge?',
      'User: Hindi chalega.',
      'LLM: Ji dhanyavaad. Hamein 300 door hinges aur 100 door handles chahiye. Hinges 4 inch by 4 inch, stainless steel, 304 grade, satin finish. Handles D-type pull handle, 300 mm. Kya yeh maal aapke paas available hai?',
      'User: Haan, dono available hai. Hinge ball bearing wala chahiye ya normal?',
      'LLM: Yeh main buyer se confirm karke WhatsApp par bata dunga. Abhi hinge ka rate per piece kya hoga?',
      'User: SS 304 four by four hinge 50 rupaye piece padega.',
      'LLM: Aur handle ka rate per piece?',
      'User: Handle 125 rupaye piece.',
      'LLM: Kya is quantity ke liye yeh aapka best price hai? Buyer kuch dealers se compare kar rahe hain.',
      'User: Achha, 300 piece le rahe ho toh hinge 48 laga denge, handle 122. Isse neeche nahi hoga.',
      'LLM: Ji, hinge 48 rupaye piece aur handle 122 rupaye piece. GST is rate mein shaamil hai ya alag se lagega?',
      'User: GST extra lagega, 18 percent.',
      'LLM: Minimum order quantity kitni hai?',
      'User: Hinge ka minimum 100 piece, handle ka 50.',
      'LLM: Maal kahan se dispatch hoga?',
      'User: Bhiwandi godown se, Kalher.',
      'LLM: Ambadi Road, Vasai tak transport ka kitna lagega?',
      'User: Ambadi Road tak tempo ka 600 rupaye lagega.',
      'LLM: Delivery mein kitne din lagenge?',
      'User: Order confirm hone ke 3 din mein pahuncha denge.',
      'LLM: Payment terms kya rahenge?',
      'User: 50 percent advance, baaki delivery pe.',
      'LLM: Theek hai, main confirm kar leta hoon. Hinge 48 rupaye piece, handle 122 rupaye piece, GST 18 percent extra, transport 600 rupaye, delivery 3 din mein, aur 50 percent advance, baaki delivery pe. Sahi hai?',
      'User: Haan sahi hai. WhatsApp pe details bhej dena.',
      'LLM: Ji zaroor, buyer aapko WhatsApp par likhit mein bhejenge. Samay dene ke liye dhanyavaad.',
      'User: Theek hai, namaste.',
    ].join('\n'),
    summary: 'Dealer has both items in stock. Hinge Rs 50 reduced to Rs 48 per piece, handle Rs 125 reduced to Rs 122 per piece, GST 18% extra, transport Rs 600 to Ambadi Road, Vasai, dispatch from Kalher, Bhiwandi, delivery in 3 days, 50% advance and balance on delivery.',
    reported: { is_available: 'yes', unit_price: 'Hinge 48 per piece, handle 122 per piece', first_price: 'Hinge 50 per piece, handle 125 per piece', moq: 'Hinge 100 pieces, handle 50 pieces', delivery_days: '3', gst: '18% extra', transport: '600 rupees to Ambadi Road, Vasai', dispatch_from: 'Kalher, Bhiwandi', payment_terms: '50% advance, balance on delivery' },
    extraction: {
      isQuote: true,
      lines: [
        { lineId: 'L1', unitPriceRupees: 48, priceQuote: 'hinge 48 laga denge', priceUnit: null, offeredSpecs: [{ key: 'size', value: '4" x 4"', quote: 'four by four hinge' }, { key: 'material', value: 'Stainless Steel', quote: 'SS 304' }, { key: 'grade', value: '304', quote: 'SS 304' }], gstRatePercent: { value: 18, quote: '18 percent' } },
        { lineId: 'L2', unitPriceRupees: 122, priceQuote: 'handle 122', priceUnit: null, offeredSpecs: [], gstRatePercent: { value: 18, quote: '18 percent' } },
      ],
      priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra lagega' },
      freight: { kind: 'charged', amountRupees: 600, quote: 'tempo ka 600 rupaye lagega' },
      deliveryDays: { value: 3, quote: '3 din mein pahuncha denge' },
      payment: { advancePercent: 50, balanceDue: 'onDelivery', netDays: null, quote: '50 percent advance, baaki delivery pe' },
      upiId: null, gstin: null,
      dispatchFrom: { place: 'Kalher, Bhiwandi', quote: 'Bhiwandi godown se, Kalher' },
    },
  },
  replies: [
    {
      dealer: 'A', at: '2026-11-25T11:26', expectQuote: true,
      text: 'Namaste ji. 300 hinge 4" x 4" Stainless Steel 304 grade Satin finish - Rs 52 per piece.\n100 D-type pull handle, 300 mm - Rs 128 per piece.\nGST 18% extra. Vasai mein delivery free, 4 din mein maal pahunch jayega.\n30% advance, baaki delivery pe.\nGPay/UPI: shreesaihardware@okicici',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 52, priceQuote: 'Satin finish - Rs 52 per piece', priceUnit: { value: 'pcs', quote: 'per piece' }, offeredSpecs: [{ key: 'size', value: '4" x 4"', quote: '4" x 4"' }, { key: 'material', value: 'Stainless Steel', quote: 'Stainless Steel' }, { key: 'grade', value: '304', quote: '304 grade' }, { key: 'finish', value: 'Satin', quote: 'Satin finish' }], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
          { lineId: 'L2', unitPriceRupees: 128, priceQuote: '300 mm - Rs 128 per piece', priceUnit: { value: 'pcs', quote: 'per piece' }, offeredSpecs: [{ key: 'type', value: 'D-type pull handle, 300 mm', quote: 'D-type pull handle, 300 mm' }], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST 18% extra' },
        freight: { kind: 'included', amountRupees: null, quote: 'Vasai mein delivery free' },
        deliveryDays: { value: 4, quote: '4 din mein maal pahunch jayega' },
        payment: { advancePercent: 30, balanceDue: 'onDelivery', netDays: null, quote: '30% advance, baaki delivery pe' },
        upiId: { value: 'shreesaihardware@okicici', quote: 'GPay/UPI: shreesaihardware@okicici' }, gstin: null, dispatchFrom: null,
      },
    },
    {
      dealer: 'C', at: '2026-11-25T12:52', expectQuote: true,
      text: 'Hinge 4" x 4" MS (mild steel) zinc plated - Rs 43 per pc\nHandle D-type pull handle, 300 mm - Rs 112 per pc\nGST 18% extra (IGST)\nTransport Vapi se Vasai Rs 1800\nDelivery 10 days\n100% advance payment',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 43, priceQuote: 'zinc plated - Rs 43 per pc', priceUnit: { value: 'pcs', quote: 'per pc' }, offeredSpecs: [{ key: 'size', value: '4" x 4"', quote: 'Hinge 4" x 4"' }, { key: 'material', value: 'Mild steel', quote: 'MS (mild steel)' }], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
          { lineId: 'L2', unitPriceRupees: 112, priceQuote: '300 mm - Rs 112 per pc', priceUnit: { value: 'pcs', quote: 'per pc' }, offeredSpecs: [{ key: 'type', value: 'D-type pull handle, 300 mm', quote: 'D-type pull handle, 300 mm' }], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST 18% extra' },
        freight: { kind: 'charged', amountRupees: 1800, quote: 'Transport Vapi se Vasai Rs 1800' },
        deliveryDays: { value: 10, quote: 'Delivery 10 days' },
        payment: { advancePercent: 100, balanceDue: 'notApplicable', netDays: null, quote: '100% advance payment' },
        upiId: null, gstin: null, dispatchFrom: { place: 'Vapi', quote: 'Transport Vapi se Vasai' },
      },
      after: 'requestConfirmation', afterAt: '2026-11-25T13:40',
      // requestConfirmation above is for the call dealer B; see below.
    },
    {
      dealer: 'B', kind: 'confirmation', at: '2026-11-25T14:05', expectQuote: true,
      text: (code) => `CONFIRM ${code}\nSab details sahi hai.`,
    },
    {
      dealer: 'B', at: '2026-11-25T14:07',
      text: 'Advance ke liye UPI ID: mahavirsteel@okhdfcbank',
      extraction: { isQuote: false, lines: [], priceBasis: null, freight: null, deliveryDays: null, payment: null, upiId: { value: 'mahavirsteel@okhdfcbank', quote: 'UPI ID: mahavirsteel@okhdfcbank' }, gstin: null, dispatchFrom: null },
      after: 'counter', afterAt: '2026-11-25T14:20',
    },
    {
      dealer: 'B', at: '2026-11-25T15:12', expectQuote: true,
      text: 'Sir 45 mein bahut tight hai. Hinge 46 aur handle 118 final kar dete hain.\nHinge 4" x 4" Stainless Steel, 304 grade, Satin finish hi rahega. Handle D-type pull handle, 300 mm.\nBaaki same - GST extra 18%, transport 600, 3 din mein delivery, 50% advance baaki delivery pe.',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 46, priceQuote: 'Hinge 46', priceUnit: null, offeredSpecs: [{ key: 'size', value: '4" x 4"', quote: 'Hinge 4" x 4"' }, { key: 'material', value: 'Stainless Steel', quote: 'Stainless Steel' }, { key: 'grade', value: '304', quote: '304 grade' }, { key: 'finish', value: 'Satin', quote: 'Satin finish' }], gstRatePercent: { value: 18, quote: 'GST extra 18%' } },
          { lineId: 'L2', unitPriceRupees: 118, priceQuote: 'handle 118 final', priceUnit: null, offeredSpecs: [{ key: 'type', value: 'D-type pull handle, 300 mm', quote: 'D-type pull handle, 300 mm' }], gstRatePercent: { value: 18, quote: 'GST extra 18%' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra 18%' },
        freight: { kind: 'charged', amountRupees: 600, quote: 'transport 600' },
        deliveryDays: { value: 3, quote: '3 din mein delivery' },
        payment: { advancePercent: 50, balanceDue: 'onDelivery', netDays: null, quote: '50% advance baaki delivery pe' },
        upiId: { value: 'mahavirsteel@okhdfcbank', quote: 'UPI ID: mahavirsteel@okhdfcbank' }, gstin: null, dispatchFrom: null,
      },
    },
  ],
  winner: 'B',
  acceptMeta: { ip: '106.193.147.52', userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A346E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
  t: {
    open: '2026-11-25T10:12', request: '2026-11-25T10:14', research: ['2026-11-25T10:15', '2026-11-25T10:16'],
    confirm: '2026-11-25T10:24', dealers: '2026-11-25T10:31', mandate: '2026-11-25T10:36', rfq: '2026-11-25T10:38',
    decide: '2026-11-25T16:05', agreement: '2026-11-25T16:09', otp: '2026-11-25T17:32', payment: '2026-11-25T17:50',
  },
};

const utsavPurchase = {
  ownerId: UTSAV,
  buyer: { businessName: 'Utsav Network Solutions', stateCode: '27', city: 'Mumbai', address: 'Andheri East' },
  language: 'hinglish',
  request: 'Hamare naye office setup ke liye 1500 meter Cat6 cable aur 200 RJ45 connectors chahiye. Delivery Andheri East mein is hafte chahiye, rate achha milna chahiye.',
  requestExtraction: {
    items: [
      { itemName: 'Cat6 LAN cable', searchQuery: 'Cat6 LAN cable', quote: 'Cat6 cable', usage: { text: 'new office network setup', quote: 'naye office setup' } },
      { itemName: 'RJ45 connector', searchQuery: 'RJ45 connector Cat6', quote: 'RJ45 connectors', usage: { text: 'new office network setup', quote: 'naye office setup' } },
    ],
    unclear: [],
  },
  researchIds: ['cable', 'rj45'],
  quantities: [],
  specAnswers: [
    { at: '2026-11-26T11:41', lineId: 'L1', key: 'conductorGauge', value: '23 AWG' },
    { at: '2026-11-26T11:41', lineId: 'L1', key: 'conductorMaterial', value: 'Pure copper' },
    { at: '2026-11-26T11:42', lineId: 'L1', key: 'bandwidth', value: '250 MHz' },
    { at: '2026-11-26T11:42', lineId: 'L1', key: 'shielding', value: 'Unshielded (UTP)' },
    { at: '2026-11-26T11:43', lineId: 'L1', key: 'jacketMaterial', value: 'PVC' },
    { at: '2026-11-26T11:43', lineId: 'L1', key: 'maximumLength', value: '100 meters (328 feet)' },
    { at: '2026-11-26T11:44', lineId: 'L2', key: 'categoryRating', value: 'Cat6' },
    { at: '2026-11-26T11:44', lineId: 'L2', key: 'shieldingType', value: 'UTP' },
    { at: '2026-11-26T11:45', lineId: 'L2', key: 'contactDesign', value: '3-prong' },
    { at: '2026-11-26T11:45', lineId: 'L2', key: 'conductorCompatibility', value: 'Solid' },
    { at: '2026-11-26T11:46', lineId: 'L2', key: 'plugStyle', value: 'Standard' },
    { at: '2026-11-26T11:46', lineId: 'L2', key: 'certifications', value: 'RoHS compliant' },
    { at: '2026-11-26T11:47', lineId: 'L2', key: 'housingMaterial', value: 'Polycarbonate (PC)' },
  ],
  requiredWithinDays: 5,
  dealers: [
    { key: 'A', name: 'Shree Krishna Networking', city: 'Mumbai', stateCode: '27', phone: '+915550300211', address: 'Lamington Road' },
    { key: 'B', name: 'Sai Shraddha Cables & Computers', city: 'Mumbai', stateCode: '27', phone: '+915550300222', address: 'Ghatkopar West' },
    { key: 'C', name: 'Vision Infotech', city: 'Thane', stateCode: '27', phone: '+915550300233', address: 'Naupada' },
  ],
  mandate: { lines: { L1: { targetPaise: 1800, walkAwayPaise: 2200 }, L2: { targetPaise: 600, walkAwayPaise: 800 } }, maxDeliveryDays: 5, allowCalls: true, freightRatePaisePerKm: null },
  whatsappDealers: ['A', 'C'],
  call: {
    dealer: 'B', language: 'hi', at: '2026-11-26T12:08', endedAt: '2026-11-26T12:12', providerCallId: 12298630,
    transcript: (b) => [
      `LLM: ${b.disclosure}`,
      'User: Haan ji, boliye.',
      'LLM: Aap Hindi, Marathi ya English mein se kis bhasha mein baat karna pasand karenge?',
      'User: Hindi mein bolo, thoda English bhi chalega.',
      'LLM: Ji dhanyavaad. Hamein 1500 meter Cat6 LAN cable aur 200 RJ45 connectors chahiye. Cable 23 AWG, pure copper, unshielded UTP, PVC jacket. Connectors Cat6, UTP, solid conductor wale. Kya yeh available hai?',
      'User: Haan available hai. Cable 305 meter ke box mein aata hai, 1500 meter matlab 5 box ho jayenge.',
      'LLM: Ji. Cable ka rate per meter kya hoga?',
      'User: Pure copper 23 AWG Cat6 22 rupaye meter padega.',
      'LLM: Aur RJ45 connector ka rate per piece?',
      'User: Connector 8 rupaye piece.',
      'LLM: Kya is quantity ke liye yeh aapka best price hai? Buyer kuch dealers se compare kar rahe hain.',
      'User: Itna bada order hai toh cable 20 rupaye meter kar denge, connector 7 rupaye. Final.',
      'LLM: Ji, cable 20 rupaye meter aur connector 7 rupaye piece. GST is mein shaamil hai ya alag se?',
      'User: GST 18 percent alag se lagega.',
      'LLM: Minimum order kitna hai?',
      'User: Cable ka ek box minimum, connector 100 piece ka packet.',
      'LLM: Maal kahan se dispatch hoga?',
      'User: Ghatkopar West shop se hi jayega.',
      'LLM: Andheri East tak transport ka kitna lagega?',
      'User: Andheri East tak 350 rupaye delivery charge.',
      'LLM: Delivery mein kitne din lagenge?',
      'User: Stock mein hai, 1 din mein pahuncha denge.',
      'LLM: Payment terms kya rahenge?',
      'User: 30 percent advance, baaki delivery pe cash ya UPI.',
      'LLM: Theek hai, confirm kar leta hoon. Cable 20 rupaye meter, connector 7 rupaye piece, GST 18 percent alag, transport 350 rupaye, delivery 1 din mein, 30 percent advance aur baaki delivery pe. Sahi hai?',
      'User: Haan bilkul.',
      'LLM: Dhanyavaad. Buyer aapko WhatsApp par likhit mein details bhejenge.',
      'User: Ok ji, thank you.',
    ].join('\n'),
    summary: 'Dealer has stock. Cat6 cable Rs 22 reduced to Rs 20 per metre, RJ45 connector Rs 8 reduced to Rs 7 per piece, GST 18% extra, delivery charge Rs 350 to Andheri East, dispatch from Ghatkopar West, delivery in 1 day, 30% advance and balance on delivery.',
    reported: { is_available: 'yes', unit_price: 'Cable 20 per metre, connector 7 per piece', first_price: 'Cable 22 per metre, connector 8 per piece', moq: 'Cable 1 box (305 m), connectors 100 pieces', delivery_days: '1', gst: '18% extra', transport: '350 rupees to Andheri East', dispatch_from: 'Ghatkopar West, Mumbai', payment_terms: '30% advance, balance on delivery' },
    extraction: {
      isQuote: true,
      lines: [
        { lineId: 'L1', unitPriceRupees: 20, priceQuote: 'cable 20 rupaye meter kar denge', priceUnit: { value: 'm', quote: '20 rupaye meter' }, offeredSpecs: [{ key: 'conductorGauge', value: '23 AWG', quote: 'Pure copper 23 AWG Cat6' }, { key: 'conductorMaterial', value: 'Pure copper', quote: 'Pure copper 23 AWG Cat6' }], gstRatePercent: { value: 18, quote: 'GST 18 percent alag se lagega' } },
        { lineId: 'L2', unitPriceRupees: 7, priceQuote: 'connector 7 rupaye', priceUnit: null, offeredSpecs: [], gstRatePercent: { value: 18, quote: 'GST 18 percent alag se lagega' } },
      ],
      priceBasis: { value: 'exclusiveOfGst', quote: 'GST 18 percent alag se lagega' },
      freight: { kind: 'charged', amountRupees: 350, quote: 'Andheri East tak 350 rupaye delivery charge' },
      deliveryDays: { value: 1, quote: '1 din mein pahuncha denge' },
      payment: { advancePercent: 30, balanceDue: 'onDelivery', netDays: null, quote: '30 percent advance, baaki delivery pe' },
      upiId: null, gstin: null,
      dispatchFrom: { place: 'Ghatkopar West, Mumbai', quote: 'Ghatkopar West shop se hi jayega' },
    },
  },
  replies: [
    {
      dealer: 'A', at: '2026-11-26T12:36', expectQuote: true,
      text: 'Namaste. Cat6 cable 23 AWG Pure copper, Unshielded (UTP), PVC jacket - Rs 21 per meter (1500 meter).\nRJ45 connector Cat6, UTP - Rs 7 per piece.\n18% GST extra. Andheri East delivery free, 2 days mein.\nPayment delivery pe full.\nUPI: shreekrishnanet@okhdfcbank',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 21, priceQuote: 'PVC jacket - Rs 21 per meter', priceUnit: { value: 'm', quote: 'per meter' }, offeredSpecs: [{ key: 'conductorGauge', value: '23 AWG', quote: '23 AWG' }, { key: 'conductorMaterial', value: 'Pure copper', quote: 'Pure copper' }, { key: 'shielding', value: 'Unshielded (UTP)', quote: 'Unshielded (UTP)' }, { key: 'jacketMaterial', value: 'PVC', quote: 'PVC jacket' }], gstRatePercent: { value: 18, quote: '18% GST extra' } },
          { lineId: 'L2', unitPriceRupees: 7, priceQuote: 'UTP - Rs 7 per piece', priceUnit: { value: 'pcs', quote: 'per piece' }, offeredSpecs: [{ key: 'categoryRating', value: 'Cat6', quote: 'RJ45 connector Cat6' }, { key: 'shieldingType', value: 'UTP', quote: 'UTP - Rs 7 per piece' }], gstRatePercent: { value: 18, quote: '18% GST extra' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: '18% GST extra' },
        freight: { kind: 'included', amountRupees: null, quote: 'Andheri East delivery free' },
        deliveryDays: { value: 2, quote: '2 days mein' },
        payment: { advancePercent: 0, balanceDue: 'onDelivery', netDays: null, quote: 'Payment delivery pe full' },
        upiId: { value: 'shreekrishnanet@okhdfcbank', quote: 'UPI: shreekrishnanet@okhdfcbank' }, gstin: null, dispatchFrom: null,
      },
    },
    {
      dealer: 'C', at: '2026-11-26T13:15', expectQuote: true,
      text: 'Cat6 cable CCA 23 AWG - Rs 17 per meter, connector Rs 5 per piece.\nGST 18% extra. Transport Thane se Andheri Rs 500.\nDelivery 3 days. 50% advance, balance on delivery.',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 17, priceQuote: '23 AWG - Rs 17 per meter', priceUnit: { value: 'm', quote: 'per meter' }, offeredSpecs: [{ key: 'conductorGauge', value: '23 AWG', quote: '23 AWG' }, { key: 'conductorMaterial', value: 'CCA', quote: 'Cat6 cable CCA' }], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
          { lineId: 'L2', unitPriceRupees: 5, priceQuote: 'connector Rs 5 per piece', priceUnit: { value: 'pcs', quote: 'per piece' }, offeredSpecs: [], gstRatePercent: { value: 18, quote: 'GST 18% extra' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: 'GST 18% extra' },
        freight: { kind: 'charged', amountRupees: 500, quote: 'Transport Thane se Andheri Rs 500' },
        deliveryDays: { value: 3, quote: 'Delivery 3 days' },
        payment: { advancePercent: 50, balanceDue: 'onDelivery', netDays: null, quote: '50% advance, balance on delivery' },
        upiId: null, gstin: null, dispatchFrom: { place: 'Thane', quote: 'Transport Thane se Andheri' },
      },
      after: 'requestConfirmation', afterAt: '2026-11-26T13:30',
    },
    {
      dealer: 'B', kind: 'confirmation', at: '2026-11-26T13:52', expectQuote: true,
      text: (code) => `CONFIRM ${code}. Theek hai.`,
    },
    {
      dealer: 'B', at: '2026-11-26T13:53',
      text: 'Advance ke liye UPI: saishraddhacables@okaxis',
      extraction: { isQuote: false, lines: [], priceBasis: null, freight: null, deliveryDays: null, payment: null, upiId: { value: 'saishraddhacables@okaxis', quote: 'UPI: saishraddhacables@okaxis' }, gstin: null, dispatchFrom: null },
      after: 'counter', afterAt: '2026-11-26T14:05',
    },
    {
      dealer: 'B', at: '2026-11-26T14:31', expectQuote: true,
      text: 'Sir 18 mein copper cable nahi milega, 19 rupaye meter last kar dete hain. Cable 23 AWG Pure copper, Unshielded (UTP), PVC jacket.\nConnector Cat6, UTP, 6 rupaye theek hai.\nBaaki same rahega - 18% GST extra, transport 350, 1 din mein delivery, 30% advance baaki delivery pe.',
      extraction: {
        isQuote: true,
        lines: [
          { lineId: 'L1', unitPriceRupees: 19, priceQuote: '19 rupaye meter last kar dete hain', priceUnit: { value: 'm', quote: '19 rupaye meter' }, offeredSpecs: [{ key: 'conductorGauge', value: '23 AWG', quote: '23 AWG' }, { key: 'conductorMaterial', value: 'Pure copper', quote: 'Pure copper' }, { key: 'shielding', value: 'Unshielded (UTP)', quote: 'Unshielded (UTP)' }, { key: 'jacketMaterial', value: 'PVC', quote: 'PVC jacket' }], gstRatePercent: { value: 18, quote: '18% GST extra' } },
          { lineId: 'L2', unitPriceRupees: 6, priceQuote: '6 rupaye theek hai', priceUnit: null, offeredSpecs: [{ key: 'categoryRating', value: 'Cat6', quote: 'Connector Cat6' }, { key: 'shieldingType', value: 'UTP', quote: 'Connector Cat6, UTP' }], gstRatePercent: { value: 18, quote: '18% GST extra' } },
        ],
        priceBasis: { value: 'exclusiveOfGst', quote: '18% GST extra' },
        freight: { kind: 'charged', amountRupees: 350, quote: 'transport 350' },
        deliveryDays: { value: 1, quote: '1 din mein delivery' },
        payment: { advancePercent: 30, balanceDue: 'onDelivery', netDays: null, quote: '30% advance baaki delivery pe' },
        upiId: { value: 'saishraddhacables@okaxis', quote: 'UPI: saishraddhacables@okaxis' }, gstin: null, dispatchFrom: null,
      },
    },
  ],
  winner: 'B',
  acceptMeta: { ip: '49.36.88.214', userAgent: 'Mozilla/5.0 (Linux; Android 14; Redmi Note 13 5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
  t: {
    open: '2026-11-26T11:30', request: '2026-11-26T11:33', research: ['2026-11-26T11:35', '2026-11-26T11:37'],
    confirm: '2026-11-26T11:49', dealers: '2026-11-26T11:56', mandate: '2026-11-26T12:01', rfq: '2026-11-26T12:03',
    decide: '2026-11-26T15:10', agreement: '2026-11-26T15:13', otp: '2026-11-26T16:48', payment: '2026-11-26T17:05',
  },
};

// The confirmation request after dealer C's reply is for the call dealer B.
for (const p of [omPurchase, utsavPurchase]) { const r = p.replies.find((x) => x.after === 'requestConfirmation'); r.confirmDealer = 'B'; }

// ---------- main ----------

async function main() {
  const live = process.argv.includes('--live');
  if (!live && !process.argv.includes('--dry-run')) throw new Error('Pass --dry-run or --live');
  const clock = new SimClock();
  const repo = live ? new DynamoCaseRepository(DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }), { marshallOptions: { removeUndefinedValues: true } }), TABLE) : new MemoryCaseRepository();
  let bucket = null;
  if (live) {
    bucket = process.argv[process.argv.indexOf('--bucket') + 1];
    if (!process.argv.includes('--bucket') || !bucket) throw new Error('--live needs --bucket <evidence bucket name>');
  }

  const store = live ? new S3EvidenceStore(new S3Client({ region: REGION }), bucket) : new MemoryEvidenceStore();
  const cases = new CaseService(repo, store, clock, randomIds);
  const llm = new ScriptedLlm();
  const outbox = new Outbox();
  const provider = new InProcessCalls();
  const svc = new ProcurementService(cases, repo, { llm, search: new CapturedSearch(), maps: new OpenStreetMap(OSM_USER_AGENT), messenger: outbox, speech: noSpeech }, { llmTokenBudgetPerCase: 200_000, appBaseUrl: async () => APP_URL });
  const calls = new QuoteCallService(cases, repo, svc, provider, { baseUrl: async () => APP_URL, secret: async () => 'seed-run', sleep: async () => undefined });
  const env = { svc, calls, clock, llm, outbox, provider, cases };


  const out = [];
  for (const [name, p] of [['Om', omPurchase], ['Utsav', utsavPurchase]]) {
    log(`\n=== ${name}: ${p.buyer.businessName} (${live ? 'LIVE' : 'dry run'}) ===`);
    out.push({ name, caseId: await runPurchase(env, p) });

  }
  log(`\nDone. ${outbox.sent.length} messages kept in the outbox (none sent).`);
  for (const o of out) log(`${o.name}: ${APP_URL}/cases/${o.caseId}`);
  if (live) fs.writeFileSync(path.join(__dirname, 'seed', 'seeded-cases.json'), JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e instanceof AppError ? `${e.code}: ${e.message} ${JSON.stringify(e.details ?? {})}` : e); process.exit(1); });
