import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { countsFor, groundHsn, groundQuote, groundResearch, numbersNotInFacts, QuoteExtraction, specKeyFor, verifyDocument } from '../src/interpretation/extractors';
import { dealerSpeech, isGrounded, numberAppearsIn, numbersIn } from '../src/interpretation/grounding';
import { BedrockStructuredLlm } from '../src/interpretation/llm';

describe('grounding', () => {
  test('matches quotes ignoring case, punctuation and spacing', () => {
    expect(isGrounded('GST extra', 'Rate 48/-, gst  EXTRA.')).toBe(true);
    expect(isGrounded('हिंज 48 रुपये', 'भाई, हिंज 48 रुपये है।')).toBe(true);
    expect(isGrounded('GST included', 'GST extra')).toBe(false);
    expect(isGrounded('', 'anything')).toBe(false);
  });
  test('numbers: Devanagari digits, Indian commas, decimals', () => {
    expect(numbersIn('१०० दरवाजे, Rs 1,20,000 and 4.50')).toEqual(['100', '120000', '4.5']);
    expect(numberAppearsIn(300, '100 safety doors')).toBe(false);
    expect(numberAppearsIn(48, 'Rs 48/-')).toBe(true);
  });
  test('draft messages may not introduce numbers', () => {
    expect(numbersNotInFacts('Price 48, delivery 5 days', 'price 48; delivery 5')).toEqual([]);
    expect(numbersNotInFacts('Price 45', 'price 48')).toEqual(['number 45 is not in the facts']);
  });
});

describe('deterministic counts', () => {
  test('number directly before the item is its quantity', () => {
    expect(countsFor('Mujhe 300 hinges chahiye', 'hinges', null)).toEqual({ quantity: { value: 300, unit: 'pcs', quote: '300 hinges' }, unitsCount: null });
    expect(countsFor('300 pcs hinge aur 2 kg screws', 'hinge', null).quantity).toEqual({ value: 300, unit: 'pcs', quote: '300 pcs hinge' });
    expect(countsFor('2 kg screws', 'screws', null).quantity).toEqual({ value: 2, unit: 'kg', quote: '2 kg screws' });
    expect(countsFor('मुझे ३०० हिंज चाहिए', 'हिंज', null).quantity?.value).toBe(300);
  });
  test('a number before another noun is usage, not quantity', () => {
    expect(countsFor('Mujhe 100 safety doors ke liye hinges chahiye', 'hinges', '100 safety doors')).toEqual({ quantity: null, unitsCount: 100 });
    expect(countsFor('मला १०० सेफ्टी दरवाजांसाठी बिजागरी हवेत', 'बिजागरी', '१०० सेफ्टी दरवाजांसाठी')).toEqual({ quantity: null, unitsCount: 100 });
  });
  test('ambiguous usage counts are not guessed', () => {
    expect(countsFor('hinges for 100 or 120 doors', 'hinges', '100 or 120 doors').unitsCount).toBeNull();
    expect(countsFor('hinges', '', null)).toEqual({ quantity: null, unitsCount: null });
  });
});

describe('research grounding', () => {
  const results = [{ url: 'https://a.example/x', title: 'Guide', content: 'Hinges come in 100 mm size. HSN code 8302 applies.' }];
  test('drops specs citing unknown URLs or non-verbatim evidence, and duplicates', () => {
    const r = groundResearch({
      specs: [
        { key: 'size', label: 'Size', whyItMatters: 'fit', options: [], sourceUrl: 'https://a.example/x', evidence: 'come in 100 mm size' },
        { key: 'size', label: 'Size', whyItMatters: 'fit', options: [], sourceUrl: 'https://a.example/x', evidence: 'come in 100 mm size' },
        { key: 'grade', label: 'Grade', whyItMatters: 'x', options: [], sourceUrl: 'https://other.example', evidence: 'Hinges' },
        { key: 'finish', label: 'Finish', whyItMatters: 'x', options: [], sourceUrl: 'https://a.example/x', evidence: 'chrome finish' },
      ],
      hsn: { code: '8302', sourceUrl: 'https://a.example/x', evidence: 'HSN code 8302 applies' },
    }, results);
    expect(r.research.specs.map((s) => s.key)).toEqual(['size']);
    expect(r.dropped).toBe(3);
    expect(r.research.hsn?.code).toBe('8302');
  });
  test('accepts model keys in any format and derives a valid internal key', () => {
    const cable = [{ url: 'https://c.example/e', title: 'Ethernet cable guide', content: 'Cat 6 cable supports 1 Gbps. Conductor is solid copper. HSN 8544 42 99 applies.' }];
    const at = { whyItMatters: 'x', options: [], sourceUrl: 'https://c.example/e' };
    const r = groundResearch({
      specs: [
        { ...at, key: 'cable_category', label: 'Cable category', evidence: 'Cat 6 cable supports 1 Gbps', options: [...Array.from({ length: 45 }, (_, i) => `Cat ${i}`), 'Cat 0', ' '] },
        { ...at, key: 'Conductor Material', label: 'Conductor material', evidence: 'Conductor is solid copper' },
        { ...at, key: 'conductor-material', label: 'Conductor', evidence: 'Conductor is solid copper' },
        { ...at, key: 'hsn_code', label: 'HSN code', evidence: 'HSN 8544 42 99 applies' },
      ],
      hsn: { code: '8544 42 99', sourceUrl: 'https://c.example/e', evidence: 'HSN 8544 42 99 applies' },
    }, cable);
    expect(r.research.specs.map((s) => s.key)).toEqual(['cableCategory', 'conductorMaterial']);
    expect(r.research.specs[0].options).toHaveLength(12);
    expect(r.dropped).toBe(1);
    expect(r.research.hsn?.code).toBe('85444299');
  });
  test('specKeyFor normalises hints and falls back to the label', () => {
    expect(specKeyFor('cable_type', 'Cable type')).toBe('cableType');
    expect(specKeyFor('cableCategory', 'x')).toBe('cableCategory');
    expect(specKeyFor('Cat 6', 'x')).toBe('cat6');
    expect(specKeyFor('4-pair count', 'x')).toBe('spec4PairCount');
    expect(specKeyFor('तार', 'Wire gauge')).toBe('wireGauge');
    expect(specKeyFor('', '')).toBeNull();
    expect(specKeyFor('a'.repeat(80), 'x')).toHaveLength(40);
  });
  test('HSN must be stated in its evidence', () => {
    const r = groundResearch({ specs: [], hsn: { code: '7318', sourceUrl: 'https://a.example/x', evidence: 'HSN code 8302 applies' } }, results);
    expect(r.research.hsn).toBeNull();
  });
});

describe('quote grounding', () => {
  const text = 'Hinge Rs 48. GST extra. Delivery 5 days. 50% advance. UPI shop@okaxis';
  type Line = QuoteExtraction['lines'][number];
  const line: Line = { lineId: 'L1', unitPriceRupees: 48, priceQuote: 'Hinge Rs 48', offeredSpecs: [], gstRatePercent: null, priceUnit: null };
  const base: QuoteExtraction = {
    isQuote: true,
    lines: [line],
    priceBasis: { value: 'exclusiveOfGst', quote: 'GST extra' },
    freight: null,
    deliveryDays: { value: 5, quote: 'Delivery 5 days' },
    payment: { advancePercent: 50, balanceDue: 'onDelivery', netDays: null, quote: '50% advance' },
    upiId: { value: 'shop@okaxis', quote: 'UPI shop@okaxis' },
    gstin: null,
    dispatchFrom: null,
  };
  const g = (q: QuoteExtraction, t = text) => groundQuote(q, t);
  test('keeps a fully grounded quote unchanged', () => expect(g(base)).toEqual({ value: base, dropped: [] }));
  test('dealer GST rate is kept only when its number is in the quote', () => {
    const t2 = 'Hinge Rs 48. GST 18%. Delivery 5 days. 50% advance. UPI shop@okaxis';
    expect(g({ ...base, lines: [{ ...line, gstRatePercent: { value: 18, quote: 'GST 18%' } }] }, t2).value.lines[0].gstRatePercent).toEqual({ value: 18, quote: 'GST 18%' });
    const r = g({ ...base, priceBasis: null, lines: [{ ...line, gstRatePercent: { value: 0, quote: 'GST 18%' } }] }, t2);
    expect(r.value.lines[0].gstRatePercent).toBeNull();
    expect(r.dropped).toEqual(['L1 GST rate']);
  });
  test('drops numbers not in their quote and invented text, and keeps the rest', () => {
    const r = g({ ...base, lines: [{ ...line, unitPriceRupees: 45 }], deliveryDays: { value: 3, quote: 'Delivery 3 days' } });
    expect(r.value.lines[0]).toMatchObject({ unitPriceRupees: null, priceQuote: null });
    expect(r.value.deliveryDays).toBeNull();
    expect(r.value.payment).toEqual(base.payment);
    expect(r.dropped).toEqual(['L1 price', 'delivery days']);
    expect(g({ ...base, freight: { kind: 'charged', amountRupees: null, quote: 'GST extra' } }).dropped).toEqual(['transport charges']);
    expect(g({ ...base, upiId: { value: 'other@okaxis', quote: 'UPI shop@okaxis' } }).dropped).toEqual(['UPI ID']);
  });
  test('drops malformed values instead of rejecting the extraction', () => {
    const r = g({ ...base, upiId: { value: '', quote: '' }, gstin: { value: 'not a gstin', quote: 'GST extra' }, payment: { ...base.payment!, netDays: 0 }, deliveryDays: { value: 0, quote: 'Delivery 5 days' } });
    expect(r.value).toMatchObject({ upiId: null, gstin: null, deliveryDays: null, payment: { ...base.payment, netDays: null } });
    expect(r.dropped).toEqual(['delivery days', 'UPI ID', 'GSTIN']);
  });
  test('call quotes are grounded only in the dealer\'s lines, not what our agent read out', () => {
    const call = 'LLM: Do you have 100 pcs, Category Cat6a, Gauge 23 AWG?\nUser: Haan available. 11 rupees per meter.\nUser: Dispatch from मुलुंड, मुंबई.';
    const dealerOnly = dealerSpeech(call);
    expect(dealerOnly).toBe('Haan available. 11 rupees per meter.\nDispatch from मुलुंड, मुंबई.');
    const l = { ...line, unitPriceRupees: 11, priceQuote: '11 rupees per meter', priceUnit: { value: 'm' as const, quote: 'per meter' }, offeredSpecs: [{ key: 'category', value: 'Cat6a', quote: 'Category Cat6a' }] };
    const r = g({ ...base, priceBasis: null, deliveryDays: null, payment: null, upiId: null, lines: [l], dispatchFrom: { place: 'Mulund, Mumbai', quote: 'Dispatch from मुलुंड, मुंबई' } }, dealerOnly);
    expect(r.value.lines[0]).toMatchObject({ unitPriceRupees: 11, priceUnit: { value: 'm' }, offeredSpecs: [] });
    expect(r.value.dispatchFrom).toEqual({ place: 'Mulund, Mumbai', quote: 'Dispatch from मुलुंड, मुंबई' });
    expect(r.dropped).toEqual(['L1 1 spec value(s)']);
  });
  test('dealerSpeech keeps unlabelled text unchanged', () => {
    expect(dealerSpeech('Hinge Rs 48. GST extra.')).toBe('Hinge Rs 48. GST extra.');
    expect(dealerSpeech('Agent: hello\nDealer: Rs 45')).toBe('Rs 45');
  });
});
describe('document extraction', () => {
  test('document keys must be in the checklist', () => {
    const vd = verifyDocument([{ lineId: 'L1', itemName: 'hinge', specs: [{ key: 'size', label: 'Size', options: [] }] }]);
    expect(vd({ lines: [{ lineId: 'L1', values: [{ key: 'size', value: '4 in', observation: 'bill' }, { key: 'colour', value: 'red', observation: 'x' }] }, { lineId: 'L2', values: [] }], notes: [] }))
      .toEqual(['unknown key L1.colour', 'unknown lineId L2']);
  });
});

describe('BedrockStructuredLlm', () => {
  const schema = z.object({ n: z.number().int() });
  const reply = (input: unknown) => ({ output: { message: { role: 'assistant', content: [{ toolUse: { toolUseId: 't1', name: 'emit', input } }] } }, usage: { inputTokens: 10, outputTokens: 5 } });

  test('returns validated tool input and forces the tool', async () => {
    const send = jest.fn().mockResolvedValue(reply({ n: 3 }));
    const llm = new BedrockStructuredLlm({ send } as never, 'model-a', 'model-v');
    const r = await llm.extract({ purpose: 'p', schema, toolName: 'emit', toolDescription: 'd', system: 's', content: [{ text: 'x' }], maxTokens: 50 });
    expect(r).toEqual({ value: { n: 3 }, usage: { inputTokens: 10, outputTokens: 5 } });
    const cmd = send.mock.calls[0][0] as ConverseCommand;
    expect(cmd.input.modelId).toBe('model-a');
    expect(cmd.input.toolConfig?.toolChoice).toEqual({ tool: { name: 'emit' } });
    expect(cmd.input.inferenceConfig?.temperature).toBe(0);
  });

  test('retries once with feedback, then fails loudly', async () => {
    const send = jest.fn().mockResolvedValueOnce(reply({ n: 'x' })).mockResolvedValueOnce(reply({ n: 2 }));
    const llm = new BedrockStructuredLlm({ send } as never, 'a', 'v');
    const r = await llm.extract({ purpose: 'p', schema, toolName: 'emit', toolDescription: 'd', system: 's', content: [{ image: { format: 'png', bytes: new Uint8Array([1]) } }], maxTokens: 50, vision: true, verify: (v) => (v.n > 5 ? ['too big'] : []) });
    expect(r.value.n).toBe(2);
    expect(r.usage.inputTokens).toBe(20);
    expect((send.mock.calls[1][0] as ConverseCommand).input.modelId).toBe('v');
    expect(JSON.stringify((send.mock.calls[1][0] as ConverseCommand).input.messages)).toMatch(/Rejected/);

    const bad = jest.fn().mockResolvedValue(reply({ n: 9 }));
    const llm2 = new BedrockStructuredLlm({ send: bad } as never, 'a', 'v');
    await expect(llm2.extract({ purpose: 'p', schema, toolName: 'emit', toolDescription: 'd', system: 's', content: [{ document: { format: 'pdf', name: 'b', bytes: new Uint8Array([1]) } }], maxTokens: 50, verify: (v) => (v.n > 5 ? ['too big'] : []) }))
      .rejects.toMatchObject({ code: 'LLM_INVALID_OUTPUT', details: { problems: ['too big'] } });
    expect(bad).toHaveBeenCalledTimes(2);
  });

  test('service errors become EXTERNAL_API', async () => {
    const llm = new BedrockStructuredLlm({ send: jest.fn().mockRejectedValue(new Error('AccessDenied')) } as never, 'a', 'v');
    await expect(llm.extract({ purpose: 'p', schema, toolName: 'emit', toolDescription: 'd', system: 's', content: [], maxTokens: 50 })).rejects.toMatchObject({ code: 'EXTERNAL_API' });
  });
});

describe('HSN grounding', () => {
  const results = [
    { url: 'https://a.example/hinges', title: 'Hinges HSN', content: 'HSN Code | Description | GST% | 83021010 | HINGES OF STEEL | 18% | 83021020 | HINGES OF BRASS | 18%' },
    { url: 'https://b.example/hsn', title: 'Base metal', content: 'The HSN code for hinges of steel is 8302 10 10. are taxable under GST at 28%.' },
  ];
  const cand = (code: string, url: string, evidence: string, rate: number | null = null) => ({ code, description: 'x', gstRatePercent: rate, sourceUrl: url, evidence });

  test('picks the code most supported across sources; drops a rate when sources disagree', () => {
    const g = groundHsn({
      candidates: [
        cand('83021010', results[0].url, '83021010 | HINGES OF STEEL | 18%', 18),
        cand('8302 10 10', results[1].url, 'The HSN code for hinges of steel is 8302 10 10. are taxable under GST at 28%', 28),
        cand('83021020', results[0].url, '83021020 | HINGES OF BRASS | 18%', 18),
      ],
    }, results);
    expect(g).toMatchObject({ code: '83021010', gstRatePercent: null, sourceUrl: results[0].url });
  });

  test('keeps the rate when supporting sources agree', () => {
    expect(groundHsn({ candidates: [cand('83021010', results[0].url, '83021010 | HINGES OF STEEL | 18%', 18)] }, results)).toMatchObject({ code: '83021010', gstRatePercent: 18 });
  });

  test('drops invented codes, unsupported rates and uncited sources', () => {
    expect(groundHsn({ candidates: [cand('7318', results[0].url, '83021010 | HINGES OF STEEL | 18%')] }, results)).toBeNull();
    expect(groundHsn({ candidates: [cand('83021010', results[0].url, '83021010 | HINGES OF STEEL | 18%', 12)] }, results)?.gstRatePercent).toBeNull();
    expect(groundHsn({ candidates: [cand('83021010', 'https://other.example', '83021010 | HINGES OF STEEL')] }, results)).toBeNull();
    expect(groundHsn({ candidates: [cand('83021010', results[0].url, 'HINGES OF STEEL 83021010 invented phrase')] }, results)).toBeNull();
    expect(groundHsn({ candidates: [] }, results)).toBeNull();
  });
});