'use strict';
/* FindMyDeal prototype. All suppliers, calls, messages and quotes are fictional DEMO DATA. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const STEPS = ['Request', 'Specifications', 'Suppliers', 'Negotiation', 'Compare', 'Commitment check', 'Deal ledger'];
const GST = 0.18;

/* ---------- timers ---------- */
let timers = [];
const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
const every = (fn, ms) => { const t = setInterval(fn, ms); timers.push(t); return t; };
const clearTimers = () => { timers.forEach(t => { clearTimeout(t); clearInterval(t); }); timers = []; };

/* ---------- static demo data ---------- */
const LANGS = {
  hinglish: { label: 'Hinglish', code: 'en-IN' },
  hindi: { label: 'हिन्दी', code: 'hi-IN' },
  marathi: { label: 'मराठी', code: 'mr-IN' },
  english: { label: 'English', code: 'en-IN' }
};
const SAMPLES = {
  hinglish: 'Mujhe 100 safety doors ke liye hinges aur handles bulk mein chahiye. Best rate find karo.',
  hindi: 'मुझे 100 सेफ्टी डोर के लिए हिंज और हैंडल थोक में चाहिए। सबसे अच्छा रेट ढूंढो।',
  marathi: 'मला १०० सेफ्टी दरवाजांसाठी बिजागरी आणि हँडल घाऊक हवेत. सर्वोत्तम दर शोधा.',
  english: 'I need hinges and handles in bulk for 100 safety doors. Find me the best rate.'
};
const ITEM_NAMES = {
  english: { hinge: 'hinges', handle: 'handles', and: ' and ' },
  hinglish: { hinge: 'hinges', handle: 'handles', and: ' aur ' },
  hindi: { hinge: 'हिंज', handle: 'हैंडल', and: ' और ' },
  marathi: { hinge: 'बिजागरी', handle: 'हँडल', and: ' आणि ' }
};
const SUMMARY = {
  english: (d, i) => `Understood: ${i} in bulk for ${d} safety doors.`,
  hinglish: (d, i) => `Samajh gaya: ${d} safety doors ke liye ${i}, bulk mein.`,
  hindi: (d, i) => `समझ गया: ${d} सेफ्टी डोर के लिए ${i}, थोक में।`,
  marathi: (d, i) => `समजलं: ${d} सेफ्टी दरवाजांसाठी ${i}, घाऊक.`
};
const ASK_DESIGN = {
  english: 'To avoid sourcing the wrong item, please show me the door design photo or an old invoice. Or tell me the hinge size and material.',
  hinglish: 'Galat item na aa jaye, isliye door ka design photo ya purana invoice dikhaiye. Ya hinge ka size aur material bataiye.',
  hindi: 'गलत माल न आए, इसलिए दरवाज़े का डिज़ाइन फोटो या पुराना इनवॉइस दिखाइए। या हिंज का साइज़ और मटेरियल बताइए।',
  marathi: 'चुकीचा माल येऊ नये म्हणून दरवाजाचा डिझाइन फोटो किंवा जुने इनव्हॉइस दाखवा. किंवा बिजागरीचा आकार आणि मटेरियल सांगा.'
};
const ASK_DOORS = 'How many doors is this order for?';

const QUESTIONS = {
  hingePer: { q: 'How many hinges does each door use?', chips: ['2', '3', '4'], demo: '3 hinges per door' },
  hingeMat: { q: 'What material and finish should the hinges be?', chips: ['Mild steel, zinc-plated', 'Stainless steel 304', 'Mild steel, plain (to be painted)'], demo: 'Mild steel, zinc-plated' },
  hingeType: { q: 'Which hinge type do you need?', chips: ['Butt hinge, ball bearing', 'Butt hinge, plain'], demo: 'Butt hinge, ball bearing' },
  hingeSize: { q: 'What hinge size do you need?', chips: ['75 mm (3 in)', '100 mm (4 in)', '125 mm (5 in)'], demo: '100 mm, 4 inch' },
  handleType: { q: 'Which handle type and length do you need?', chips: ['D-pull handle, 300 mm', 'Pull handle, 450 mm'], demo: 'D-pull handle, 300 mm' },
  handleMat: { q: 'What material should the handles be?', chips: ['SS 304', 'SS 202', 'Mild steel, powder-coated'], demo: 'SS 304' },
  handlePer: { q: 'How many handles does each door need?', chips: ['1', '2'], demo: '1 handle per door' }
};
const SPEC_KEYS = ['hingeType', 'hingeSize', 'hingeMat', 'handleType', 'handleMat'];

const SUP = [
  {
    id: 'A', name: 'Shree Ganesh Hardware Traders', city: 'Bhosari MIDC, Pune', contact: 'Rakesh (sales)',
    hingeDesc: 'Ball-bearing butt hinge, 100 mm', handleDesc: 'D-pull handle 300 mm, SS 304',
    offers: { hingeType: ['ball bearing', 'ball bearing'], hingeSize: ['100', '100 mm'], hingeMat: null, handleType: ['300', '300 mm'], handleMat: ['304', 'SS 304'] },
    hinge: { orig: 62, counter: 56, final: 58 }, handle: { orig: 150, counter: 138, final: 142 },
    freight: { orig: 2600, final: 2200 }, delivery: { orig: 4, final: 3 },
    payment: { orig: '50% advance, 50% on delivery', final: '30% advance, 70% on delivery' },
    callLine: '₹58 aur ₹142 final kar dete hain. Freight ₹2,200. Delivery 3 din, 30% advance, baaki delivery par.',
    finalDeliveryText: '3 working days from advance',
    call: { delivery: 3, payment: '30% advance, 70% on delivery', freight: 2200 },
    quoteClaim: { delivery: 3, payment: '30% advance, 70% on delivery', freight: 2200 }
  },
  {
    id: 'B', name: 'Naroda Metal Fittings Pvt Ltd', city: 'Naroda GIDC, Ahmedabad', contact: 'Imran (sales)',
    hingeDesc: 'Ball-bearing butt hinge, 100 mm, zinc-plated', handleDesc: 'D-pull handle 300 mm, SS 304',
    offers: { hingeType: ['ball bearing', 'ball bearing'], hingeSize: ['100', '100 mm'], hingeMat: ['zinc', 'zinc-plated'], handleType: ['300', '300 mm'], handleMat: ['304', 'SS 304'] },
    hinge: { orig: 54, counter: 47, final: 48 }, handle: { orig: 134, counter: 120, final: 122 },
    freight: { orig: 4200, final: 3400 }, delivery: { orig: 3, final: 5 },
    payment: { orig: '100% advance', final: '50% advance, 50% before dispatch' },
    callLine: 'Theek hai, ₹48 aur ₹122 chalega. Freight ₹3,400. Delivery 3 din mein. 50% advance, baaki dispatch se pehle.',
    finalDeliveryText: '5 working days from advance receipt',
    call: { delivery: 3, payment: '50% advance, 50% before dispatch', freight: 3400 },
    quoteClaim: { delivery: 5, payment: '50% advance, 50% before dispatch', freight: 3400 },
    reply: { field: 'delivery', value: 3, text: 'Dispatch and delivery in 3 working days is possible only if the 50% advance reaches us by 12 noon on the order day. Otherwise it is 5 working days.', cond: 'Only if 50% advance is received by 12 noon on the order day' }
  },
  {
    id: 'C', name: 'Rajkot Steel Fittings Co.', city: 'Aji GIDC, Rajkot', contact: 'Hasmukh (sales)',
    hingeDesc: 'Ball-bearing butt hinge, 90 mm, zinc-plated', handleDesc: 'D-pull handle 300 mm, SS 202',
    offers: { hingeType: ['ball bearing', 'ball bearing'], hingeSize: ['90', '90 mm'], hingeMat: ['zinc', 'zinc-plated'], handleType: ['300', '300 mm'], handleMat: ['202', 'SS 202'] },
    hinge: { orig: 49, counter: 44, final: 45 }, handle: { orig: 122, counter: 112, final: 114 },
    freight: { orig: 3800, final: 3800 }, delivery: { orig: 7, final: 7 },
    payment: { orig: '100% advance', final: '100% advance' },
    callLine: '₹45 aur ₹114 theek hai. Freight hum free kar denge. Delivery 7 din, poora advance.',
    finalDeliveryText: '7 working days from advance',
    call: { delivery: 7, payment: '100% advance', freight: 0 },
    quoteClaim: { delivery: 7, payment: '100% advance', freight: 3800 },
    reply: { field: 'freight', value: 3800, text: 'The free-freight offer applies only to orders above ₹50,000. For this order freight is ₹3,800.', cond: 'Freight ₹3,800 stands (free-freight offer does not apply)' }
  }
];
const FIELD_LABEL = { delivery: 'Delivery time', payment: 'Payment terms', freight: 'Freight' };
const fmtClaim = (f, v) => f === 'delivery' ? `${v} days` : f === 'freight' ? (Number(v) === 0 ? 'Free (₹0)' : inr(v)) : v;

/* ---------- state ---------- */
const fresh = () => ({
  step: 0, maxStep: 0, vstate: 'idle', lang: 'hinglish', detected: 'hinglish',
  transcript: '', interim: '', error: null, speak: false, parsed: null,
  attach: null, extracting: 0, fields: null, askDraft: '', askListening: false,
  sourcing: { status: 'idle', pct: 0 }, sourced: false,
  neg: { status: 'idle', pct: 0 }, negotiated: false,
  quotedQty: null, quotedSig: null,
  selected: null, edits: {}, resolutions: {}, pending: null,
  ack: false, approved: null
});
let state = fresh();
let stopper = null;

/* ---------- helpers: parsing ---------- */
const deva = s => s.replace(/[०-९]/g, c => '०१२३४५६७८९'.indexOf(c));
function parseRequest(raw) {
  const t = deva(raw);
  const m = t.match(/(\d+)\s*(?:safety\s*|सेफ्टी\s*)?(?:doors?|डोर|दरवाज)/i) || t.match(/(?:for|ke liye|के लिए)\s*(\d+)/i);
  const items = [];
  if (/hinge|हिंज|बिजागर|कब्ज/i.test(t)) items.push('hinge');
  if (/handle|हैंडल|हँडल|हेंडल/i.test(t)) items.push('handle');
  return { doors: m ? parseInt(m[1], 10) : 0, items };
}
function detectLang(raw) {
  if (/[\u0900-\u097F]/.test(raw)) return /मला|आणि|हवेत|दरवाज|घाऊक/.test(raw) ? 'marathi' : 'hindi';
  if (/mujhe|chahiye|karo|\bmein\b|\baur\b|\bke liye\b/i.test(raw)) return 'hinglish';
  return 'english';
}

/* ---------- helpers: spec fields & numbers ---------- */
function buildFields() {
  const p = state.parsed, kind = state.attach ? state.attach.kind : null;
  const F = {};
  const mk = (label, val, src, extra = {}) => ({ label, value: val ?? '', status: val ? 'needs' : 'missing', src: val ? src : (kind ? 'Not found in attachment' : 'Not provided yet'), ...extra });
  const pick = (photo, inv) => kind === 'photo' ? photo : kind === 'invoice' ? inv : null;
  F.doors = { label: 'Number of doors', value: p.doors, status: 'confirmed', src: 'Your request (T1)', unit: 'doors', num: true };
  if (p.items.includes('hinge')) {
    F.hingeType = mk('Hinge type', pick('Butt hinge, ball bearing', 'Butt hinge, ball bearing'), kind === 'photo' ? 'Door photo (U1), visual guess' : 'Old invoice (U1), line 1');
    F.hingeSize = mk('Hinge size', pick('100 mm (4 in)', '100 mm (4 in)'), kind === 'photo' ? 'Door photo (U1), estimated, not measured' : 'Old invoice (U1), line 1');
    F.hingeMat = mk('Hinge material / finish', pick(null, 'Mild steel, zinc-plated'), 'Old invoice (U1), line 1');
    F.hingePer = mk('Hinges per door', pick('3', null), 'Door photo (U1): 3 hinge positions visible on sample door', { num: true, unit: 'per door' });
  }
  if (p.items.includes('handle')) {
    F.handleType = mk('Handle type / length', pick('D-pull handle, 300 mm', 'D-pull handle, 300 mm'), kind === 'photo' ? 'Door photo (U1), estimated size' : 'Old invoice (U1), line 2');
    F.handleMat = mk('Handle material', pick(null, 'SS 304'), 'Old invoice (U1), line 2');
    F.handlePer = mk('Handles per door', null, '', { num: true, unit: 'per door' });
  }
  return F;
}
function qty() {
  const F = state.fields;
  if (!F) return { doors: state.parsed ? state.parsed.doors : 0, hinge: 0, handle: 0 };
  const d = +F.doors.value || 0;
  return { doors: d, hinge: F.hingePer ? d * (+F.hingePer.value || 0) : 0, handle: F.handlePer ? d * (+F.handlePer.value || 0) : 0 };
}
const specSig = () => state.fields ? JSON.stringify(SPEC_KEYS.map(k => state.fields[k] ? state.fields[k].value : null)) : '';
const missingKeys = () => state.fields ? Object.keys(state.fields).filter(k => state.fields[k].status === 'missing') : [];
const unconfirmedKeys = () => state.fields ? Object.keys(state.fields).filter(k => state.fields[k].status !== 'confirmed') : [];
const fval = k => state.fields && state.fields[k] ? state.fields[k].value : '';

function specMatch(s) {
  const F = state.fields; let score = 100; const notes = [];
  SPEC_KEYS.forEach(k => {
    if (!F || !F[k]) return;
    const off = s.offers[k], want = String(F[k].value).toLowerCase(), label = F[k].label;
    if (!off) { score -= 4; notes.push(`${label}: not stated in quote`); }
    else if (!want.includes(off[0])) { score -= 13; notes.push(`${label}: quoted ${off[1]}, you confirmed ${F[k].value}`); }
  });
  return { pct: Math.max(0, score), notes };
}

/* ---------- offers, totals, scoring ---------- */
function eff(s) {
  const o = { hinge: s.hinge.final, handle: s.handle.final, freight: s.freight.final, delivery: s.delivery.final, payment: s.payment.final, notes: [] };
  if (s.reply) {
    const r = state.resolutions[s.id + ':' + s.reply.field];
    if (r && r.mode === 'confirmed') { o[s.reply.field] = s.reply.value; o.notes.push(s.reply.cond); }
  }
  const e = state.edits[s.id] || {};
  ['hinge', 'handle', 'freight', 'delivery'].forEach(k => { if (e[k] !== undefined) o[k] = e[k]; });
  o.edited = Object.keys(e).length > 0;
  return o;
}
function totals(o, q = qty()) {
  const h = q.hinge * o.hinge, hd = q.handle * o.handle, sub = h + hd + o.freight, gst = Math.round(sub * GST * 100) / 100;
  return { h, hd, sub, gst, total: sub + gst };
}
function claimsOf(s) {
  return ['delivery', 'payment', 'freight'].map(f => {
    const key = s.id + ':' + f, call = s.call[f], quote = s.quoteClaim[f];
    return { field: f, key, call, quote, mismatch: String(call) !== String(quote), res: state.resolutions[key], callEv: s.id + '-CALL', quoteEv: s.id + '-Q2' };
  });
}
const openMis = s => claimsOf(s).filter(c => c.mismatch && !c.res);
function scoreAll() {
  const rows = SUP.map(s => { const o = eff(s), t = totals(o), m = specMatch(s); return { s, o, t, m }; });
  const min = Math.min(...rows.map(r => r.t.total));
  rows.forEach(r => {
    r.cost = 50 * min / r.t.total; r.spec = 30 * r.m.pct / 100;
    r.del = Math.max(0, 20 - 2 * Math.max(0, r.o.delivery - 3));
    r.score = r.cost + r.spec + r.del; r.open = openMis(r.s).length;
  });
  const best = rows.reduce((a, b) => b.score > a.score ? b : a);
  const cheapest = rows.reduce((a, b) => b.t.total < a.t.total ? b : a);
  return { rows, best, cheapest };
}

/* ---------- evidence ---------- */
function buildEvents(s, q) {
  const parts = (h, hd, f, d, p) => `${q.hinge ? `${q.hinge} hinges (${s.hingeDesc}) at ₹${h}/pc. ` : ''}${q.handle ? `${q.handle} handles (${s.handleDesc}) at ₹${hd}/pc. ` : ''}Freight ₹${f}. GST 18% extra. Delivery ${d}. Payment: ${p}.`;
  return {
    Q1: { title: 'Original quote', channel: 'WhatsApp message (simulated)', when: 'Day 1, 10:42', from: s.contact + ', ' + s.name, text: 'Namaste ji. ' + parts(s.hinge.orig, s.handle.orig, s.freight.orig, s.delivery.orig + ' working days', s.payment.orig) },
    CALL: { title: 'Negotiation call', channel: 'Phone call transcript (simulated, no real call)', when: 'Day 1, 14:05', from: 'FindMyDeal on behalf of buyer, ' + s.contact,
      lines: [['FindMyDeal', `Hum ek saath ${q.hinge ? q.hinge + ' hinges' : ''}${q.hinge && q.handle ? ' aur ' : ''}${q.handle ? q.handle + ' handles' : ''} lenge. Hinge ₹${s.hinge.counter} aur handle ₹${s.handle.counter} par ho sakta hai?`], [s.contact, s.callLine]],
      text: '' },
    Q2: { title: 'Final quote', channel: 'WhatsApp message (simulated)', when: 'Day 1, 16:20', from: s.contact + ', ' + s.name, text: 'Final quote. ' + parts(s.hinge.final, s.handle.final, s.freight.final, s.finalDeliveryText, s.payment.final) }
  };
}
function evidence() {
  const E = {}, add = (id, o) => { E[id] = { id, ...o }; };
  if (state.transcript) add('T1', { title: 'Owner request', channel: `Voice transcript (${LANGS[state.detected].label}), edited by buyer if changed`, when: 'Today', text: state.transcript, demo: false });
  if (state.attach) add('U1', { title: 'Attachment: ' + state.attach.name, channel: 'Buyer upload', when: 'Today', demo: !!state.attach.sample,
    text: state.attach.kind === 'photo' ? 'Sample door photo. 3 butt hinges visible on the hinge side, a D-pull handle on the lock side. Sizes are visual estimates, not measurements.' : 'Old invoice excerpt. Line 1: MS butt hinge, ball bearing, zinc, 4 in. Line 2: SS 304 D-pull handle, 12 in. (No quantities or rates used.)' });
  if (state.fields) add('S1', { title: 'Buyer-confirmed specification', channel: 'Specification sheet', when: 'Confirmed by buyer', demo: false,
    text: Object.keys(state.fields).map(k => `${state.fields[k].label}: ${state.fields[k].value}${state.fields[k].unit ? ' ' + state.fields[k].unit : ''} [${state.fields[k].status}]`).join('\n') });
  if (state.quotedQty) SUP.forEach(s => {
    const ev = buildEvents(s, state.quotedQty);
    Object.keys(ev).forEach(k => {
      const e = ev[k];
      if (k === 'CALL') e.text = e.lines.map(l => l[0] + ': ' + l[1]).join('\n');
      add(s.id + '-' + k, { ...e, demo: true });
    });
    if (s.reply && state.resolutions[s.id + ':' + s.reply.field] && state.resolutions[s.id + ':' + s.reply.field].mode === 'confirmed')
      add(s.id + '-R1', { title: 'Written clarification', channel: 'WhatsApp message (simulated reply)', when: 'Day 1, 17:05', from: s.contact + ', ' + s.name, text: s.reply.text, demo: true });
  });
  if (state.approved) add('A1', { title: 'Buyer approval', channel: 'In-app approval (no signature, no order)', when: state.approved, demo: false, text: 'Buyer reviewed all terms and approved this deal record. No order was placed and no payment was made.' });
  return E;
}
const evBtn = id => `<button class="evbtn" data-action="ev" data-id="${esc(id)}" title="View evidence ${esc(id)}">${esc(id)}</button>`;

/* ---------- speech ---------- */
function listen({ lang, demo, force, onInterim, onDone }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let text = '', done = false;
  const end = err => { if (done) return; done = true; stopper = null; onDone(text.trim(), err); };
  if (SR && !force) {
    try {
      const r = new SR(); r.lang = lang; r.interimResults = true; r.continuous = true; let fin = '';
      r.onresult = e => { let i = ''; for (let k = e.resultIndex; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) fin += t + ' '; else i += t; } text = (fin + i).trim(); onInterim(text); };
      r.onerror = e => end(e.error || 'error');
      r.onend = () => end();
      r.start(); stopper = () => r.stop(); return;
    } catch (e) { /* fall through to demo */ }
  }
  if (!force) toast('Speech recognition is not available in this browser. Playing a demo voice sample.');
  const w = demo.split(' '); let i = 0;
  const t = every(() => { if (i < w.length) { text = w.slice(0, ++i).join(' '); onInterim(text); } else { clearInterval(t); later(() => end(), 400); } }, 220);
  stopper = () => { clearInterval(t); end(); };
}
const SPEECH_ERR = {
  'not-allowed': 'Microphone access is blocked. Allow the microphone in your browser, or type your requirement below.',
  'service-not-allowed': 'Microphone access is blocked. Allow the microphone in your browser, or type your requirement below.',
  'no-speech': 'I did not hear anything. Tap the mic and try again, or type your requirement.',
  'audio-capture': 'No microphone was found. Type your requirement or use the demo voice sample.',
  'network': 'The speech service could not be reached. Type your requirement or use the demo voice sample.'
};
function startVoice(force) {
  state.error = null; state.interim = ''; state.vstate = 'listening'; render();
  listen({
    lang: LANGS[state.lang].code, demo: SAMPLES[state.lang], force,
    onInterim: t => { state.interim = t; const el = $('#live'); if (el) el.textContent = t || 'Listening…'; },
    onDone: (text, err) => {
      if (!text) { state.error = SPEECH_ERR[err] || 'I did not catch that. Tap the mic and try again, or type your requirement.'; state.vstate = state.transcript ? 'transcript' : 'idle'; }
      else { state.transcript = text; state.vstate = 'transcript'; }
      render();
    }
  });
}
function speakText(t) {
  if (!state.speak || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = state.detected === 'hindi' ? 'hi-IN' : state.detected === 'marathi' ? 'mr-IN' : 'en-IN';
  speechSynthesis.speak(u);
}

/* ---------- UI utils ---------- */
function toast(msg, bad) {
  const box = $('#toast'), d = document.createElement('div');
  d.textContent = msg; if (bad) d.className = 'bad'; box.appendChild(d);
  setTimeout(() => d.remove(), 4200);
}
function openModal(html) { const m = $('#modal'); m.innerHTML = html; if (!m.open) m.showModal(); }
function closeModal() { const m = $('#modal'); if (m.open) m.close(); }
const tag = (cls, t) => `<span class="tag ${cls}">${esc(t)}</span>`;
const statusTag = s => s === 'confirmed' ? tag('ok', 'Confirmed') : s === 'needs' ? tag('warn', 'Needs confirmation') : tag('bad', 'Missing');

/* ---------- navigation ---------- */
function go(n) {
  if (n > state.maxStep) return;
  state.step = n; render(true);
  if (n === 2 && !state.sourced && state.sourcing.status !== 'running') startSourcing();
  if (n === 3 && !state.negotiated && state.neg.status !== 'running') startNeg();
}
function advance(n) { state.maxStep = Math.max(state.maxStep, n); go(n); }
function resetAll(msg) {
  clearTimers(); if (stopper) { try { stopper(); } catch (e) { } stopper = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  const speak = state.speak; state = fresh(); state.speak = speak;
  closeModal(); render(true); if (msg) toast(msg);
}
function resetQuotes() {
  clearTimers(); state.sourced = false; state.negotiated = false; state.sourcing = { status: 'idle', pct: 0 }; state.neg = { status: 'idle', pct: 0 };
  state.quotedQty = null; state.quotedSig = null; state.selected = null; state.edits = {}; state.resolutions = {}; state.ack = false; state.approved = null;
  state.maxStep = Math.min(state.maxStep, 1);
}

/* ---------- request processing ---------- */
function processTranscript() {
  const raw = state.transcript.trim();
  if (!raw) { state.error = 'The transcript is empty. Speak again or type your requirement.'; render(); return; }
  state.error = null; state.detected = detectLang(raw);
  state.vstate = 'processing'; render();
  later(() => {
    const p = parseRequest(raw);
    if (!p.items.length) { state.vstate = 'transcript'; state.error = 'I could not tell which items you need. Mention hinges and/or handles, for example: "100 safety doors ke liye hinges aur handles chahiye".'; render(); return; }
    const hadFields = !!state.fields;
    state.parsed = p; state.fields = null;
    if (hadFields || state.sourced) resetQuotes();
    state.vstate = 'response'; render();
    speakText(replySummary());
    later(() => { state.vstate = 'clarification'; render(); speakText(p.doors ? ASK_DESIGN[state.detected] : ASK_DOORS); }, 1300);
  }, 1100);
}
function replySummary() {
  const n = ITEM_NAMES[state.detected], p = state.parsed;
  const items = p.items.map(i => n[i]).join(n.and);
  return p.doors ? SUMMARY[state.detected](p.doors, items) : `I heard ${items} in bulk. I still need the number of doors.`;
}
function setAttach(a) {
  state.attach = a; state.extracting = 1;
  render();
  const t = every(() => {
    state.extracting += 8;
    if (state.extracting >= 100) {
      clearInterval(t); state.extracting = 0; state.fields = buildFields(); state.askDraft = '';
      advance(1);
    } else { const el = $('#exbar'); if (el) el.value = state.extracting; }
  }, 120);
}

/* ---------- sourcing & negotiation simulations ---------- */
const SRC_STEPS = ['Preparing the request for quotation from confirmed specs', 'Looking up suppliers in the demo directory', 'Sending quote requests (simulated WhatsApp, nothing is actually sent)', 'Receiving quotes and checking them against your specs'];
function runProgress(key, labels, ms, done) {
  const o = state[key]; o.status = 'running'; o.pct = 0;
  const t = every(() => {
    if (o.status !== 'running') { clearInterval(t); return; }
    const before = Math.floor(o.pct / (100 / labels.length)); o.pct += 100 / (ms / 100);
    if (o.pct >= 100) { clearInterval(t); o.pct = 100; o.status = 'done'; done(); render(); return; }
    if (Math.floor(o.pct / (100 / labels.length)) !== before) render();
    else { const b = $('#pg'); if (b) b.value = o.pct; }
  }, 100);
}
function startSourcing() { render(); runProgress('sourcing', SRC_STEPS, 4000, () => { state.sourced = true; state.quotedQty = qty(); state.quotedSig = specSig(); }); render(); }
const NEG_STEPS = SUP.map(s => `Calling ${s.name} (simulated)`).concat(['Collecting final written quotes (simulated)']);
function startNeg() { render(); runProgress('neg', NEG_STEPS, 4000, () => { state.negotiated = true; }); render(); }

/* ---------- renderers ---------- */
function render(focus) {
  $('#stepper').innerHTML = STEPS.map((n, i) => `<button data-action="go" data-n="${i}" class="${i === state.step ? 'cur' : i < state.step ? 'done' : ''}" ${i > state.maxStep ? 'disabled' : ''} ${i === state.step ? 'aria-current="step"' : ''}><span class="n">${i < state.step ? '✓' : i + 1}</span>${n}</button>`).join('');
  const views = [viewRequest, viewSpecs, viewSuppliers, viewNegotiation, viewCompare, viewCommit, viewDeal];
  $('#main').innerHTML = views[state.step]();
  $('#side').innerHTML = viewSide();
  $('#btnCancel').style.display = state.parsed ? '' : 'none';
  if (focus) { window.scrollTo(0, 0); $('#main').focus({ preventScroll: true }); }
}

function viewRequest() {
  const v = state.vstate, L = state.lang;
  const rail = [['idle', 'Idle'], ['listening', 'Listening'], ['transcript', 'Transcript'], ['processing', 'Processing'], ['response', 'Assistant response'], ['clarification', 'Clarification']];
  const ci = rail.findIndex(r => r[0] === v);
  const label = { idle: 'Tap the mic and speak', listening: 'Listening… tap to stop', transcript: 'Check the transcript, then send', processing: 'Understanding your request…', response: 'Here is what I understood', clarification: 'One thing I need from you' }[v];
  const hasTx = ['transcript', 'processing', 'response', 'clarification'].includes(v);
  const p = state.parsed;
  return `<section class="panel" aria-labelledby="h1">
  <div class="eyebrow">Step 1 of 7 · Request</div>
  <h1 id="h1">Tell me what you need</h1>
  <p class="muted">Speak in Hindi, English, Marathi or Hinglish. Mixing languages is fine. I will ask before assuming any specification.</p>
  <div class="chips" role="group" aria-label="Speaking language">${Object.keys(LANGS).map(k => `<button class="chip" data-action="lang" data-k="${k}" aria-pressed="${k === L}" ${v === 'listening' ? 'disabled' : ''}>${LANGS[k].label}</button>`).join('')}
    <label class="muted" style="margin-left:auto;align-self:center;font-size:13px"><input type="checkbox" data-action="speakToggle" ${state.speak ? 'checked' : ''}> Read replies aloud</label></div>
  <ol class="rail" aria-label="Voice session state">${rail.map((r, i) => `<li class="${i < ci ? 'done' : i === ci ? 'cur' : ''}">${r[1]}</li>`).join('')}</ol>
  <div class="voice-row">
    <button class="mic ${v === 'listening' ? 'on' : ''}" data-action="mic" aria-label="${v === 'listening' ? 'Stop listening' : 'Start speaking'}" ${v === 'processing' ? 'disabled' : ''}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${v === 'listening' ? '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/>' : '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'}</svg>
    </button>
    <div><div class="vstate" aria-live="polite">${label}</div>
    ${v === 'listening' ? `<div id="live" class="muted" style="min-height:24px;max-width:560px">${esc(state.interim) || 'Listening…'}</div>` : ''}
    ${v === 'idle' ? `<div class="muted" style="max-width:560px">Try saying: <em>“${esc(SAMPLES[L])}”</em></div><button class="btn sec sm" style="margin-top:8px" data-action="demoVoice">Play demo voice sample</button>` : ''}</div>
  </div>
  ${state.error ? `<div class="alert bad" role="alert"><strong>Could not use that.</strong> ${esc(state.error)}</div>` : ''}
  ${v === 'idle' || v === 'listening' ? `${v === 'idle' ? `<label class="lbl" for="tx">Or type your requirement</label><textarea id="tx" data-input="tx" placeholder="e.g. ${esc(SAMPLES.hinglish)}">${esc(state.transcript)}</textarea><div class="actions"><button class="btn" data-action="send">Send</button></div>` : ''}` : ''}
  ${hasTx ? `<label class="lbl" for="tx">Transcript <span class="muted" style="font-weight:400">(editable · detected: ${LANGS[state.detected].label})</span></label>
    <textarea id="tx" data-input="tx" lang="${state.detected === 'hindi' ? 'hi' : state.detected === 'marathi' ? 'mr' : 'en'}" ${v === 'processing' ? 'readonly' : ''}>${esc(state.transcript)}</textarea>
    <div class="actions"><button class="btn" data-action="send" ${v === 'processing' ? 'disabled' : ''}>${v === 'transcript' ? 'Send' : 'Update request with edited text'}</button><button class="btn sec" data-action="mic" ${v === 'processing' ? 'disabled' : ''}>Speak again</button></div>` : ''}
  ${(v === 'response' || v === 'clarification') && p ? `<div class="bubble"><div class="who">FindMyDeal</div><p>${esc(replySummary())}</p>${v === 'clarification' ? `<p><strong>${esc(p.doors ? ASK_DESIGN[state.detected] : ASK_DOORS)}</strong></p>` : ''}</div>` : ''}
  ${v === 'clarification' && p && !p.doors ? `<form data-form="doors" class="ask"><label class="lbl" for="dn" style="margin-top:0">Number of doors</label><div style="display:flex;gap:8px"><input id="dn" type="number" min="1" required style="max-width:160px"><button class="btn">Save</button></div></form>` : ''}
  ${v === 'clarification' && p && p.doors ? attachPanel() : ''}
  </section>`;
}
function attachPanel() {
  if (state.extracting) return `<div class="ask" role="status"><h3>Reading ${esc(state.attach.name)}</h3><progress id="exbar" class="progress" max="100" value="${state.extracting}"></progress><small>Simulated extraction. The file is not uploaded anywhere.</small></div>`;
  return `<div class="ask"><h3>Show me the door</h3><p class="muted">Attach a photo of a sample door or an old invoice. Anything I cannot read from it stays marked Missing.</p>
  <div class="actions" style="margin-top:8px">
    <button class="btn" data-action="sample" data-k="photo">Use sample door photo</button>
    <button class="btn" data-action="sample" data-k="invoice">Use sample old invoice</button>
    <label class="btn sec" style="display:inline-flex;align-items:center">Choose file<input type="file" accept="image/*,.pdf" data-change="file" hidden></label>
    <button class="btn ghost" data-action="skipAttach">Skip, I will answer questions</button></div>
  <small>Samples are demo files. A file you choose is only used for its name and type in this prototype.</small></div>`;
}

function viewSpecs() {
  const F = state.fields;
  if (!F) return emptyState('No specifications yet', 'Start with your spoken or typed request.', 'Go to request', 'go0');
  const miss = missingKeys(), un = unconfirmedKeys(), q = qty();
  const askKey = miss.find(k => QUESTIONS[k]);
  const order = ['doors', 'hingeType', 'hingeSize', 'hingeMat', 'hingePer', 'handleType', 'handleMat', 'handlePer'];
  const rows = order.filter(k => F[k]).map(k => {
    const f = F[k];
    return `<tr class="${f.status === 'missing' ? 'row-missing' : f.status === 'needs' ? 'row-needs' : ''}">
      <th scope="row">${esc(f.label)}</th>
      <td><div class="inwrap"><input ${f.num ? 'type="number" min="1"' : 'type="text"'} data-change="field" data-k="${k}" value="${esc(f.value)}" aria-label="${esc(f.label)}" placeholder="${f.status === 'missing' ? 'Not provided' : ''}">${f.unit ? `<span class="unit">${f.unit}</span>` : ''}</div></td>
      <td>${statusTag(f.status)}</td><td class="src">${esc(f.src)}</td>
      <td>${f.status === 'needs' ? `<button class="btn sm sec" data-action="confirmField" data-k="${k}">Confirm</button>` : ''}</td></tr>`;
  }).join('');
  const changed = state.sourced && state.quotedSig !== specSig();
  let next = state.sourced ? (changed ? 'Re-request quotes with new specs' : 'Continue to suppliers') : 'Find suppliers';
  return `<section class="panel"><div class="eyebrow">Step 2 of 7 · Specifications</div><h1>Confirm what to source</h1>
  <p class="muted">Edit any value. Editing or confirming a value marks it Confirmed. I only search once nothing is Missing or unconfirmed.</p>
  ${state.attach ? `<div class="thumbs"><div class="att"><svg viewBox="0 0 24 30" fill="none" stroke="#475467" stroke-width="1.5"><path d="M3 1h13l5 5v23H3z"/><path d="M16 1v5h5"/></svg><div><strong>${esc(state.attach.name)}</strong><br><small>${state.attach.sample ? tag('demo', 'DEMO DATA') + ' ' : ''}Extraction simulated ${evBtn('U1')}</small></div></div></div>` : '<div class="alert info">No attachment. Every detail below needs your answer.</div>'}
  ${askKey ? askBox(askKey) : (miss.length ? '' : `<div class="alert ok"><strong>Nothing is missing.</strong> ${un.length ? `Confirm the ${un.length} highlighted value${un.length > 1 ? 's' : ''} to continue.` : 'All specifications are confirmed.'}</div>`)}
  <div class="tbl-wrap"><table><thead><tr><th>Specification</th><th>Value</th><th>Status</th><th>Where it came from</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  <p style="margin-top:12px"><strong>Quantity needed:</strong> ${F.hingePer ? `${q.hinge} hinges (${q.doors} × ${+F.hingePer.value || 0})` : ''}${F.hingePer && F.handlePer ? ' · ' : ''}${F.handlePer ? `${q.handle} handles (${q.doors} × ${+F.handlePer.value || 0})` : ''}</p>
  <small>Steel sections are a separate request and are not included here.</small>
  ${changed ? '<div class="alert warn">Specs differ from what the current quotes were requested for. Re-request quotes to keep prices valid.</div>' : ''}
  <div class="actions"><button class="btn sec" data-action="go" data-n="0">Back</button><span class="sp"></span>
  ${un.length ? `<small>${un.length} item${un.length > 1 ? 's' : ''} left to confirm</small>` : ''}
  <button class="btn" data-action="specsNext" ${un.length ? 'disabled' : ''}>${next}</button></div></section>`;
}
function askBox(k) {
  const Q = QUESTIONS[k];
  return `<div class="ask"><div class="eyebrow">Question · ${esc(state.fields[k].label)}</div><h3>${esc(Q.q)}</h3>
  <p class="muted" style="margin-bottom:6px">I will not guess this. Choose a suggestion, type, or speak your answer.</p>
  <div class="chips">${Q.chips.map(c => `<button class="chip" data-action="askChip" data-k="${k}" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>
  <form data-form="ask" data-k="${k}"><input id="askin" aria-label="${esc(Q.q)}" value="${esc(state.askDraft)}" placeholder="Type your answer" autocomplete="off">
    <button type="button" class="btn sec" data-action="askVoice" data-k="${k}">${state.askListening ? 'Listening…' : 'Speak answer'}</button><button class="btn">Save answer</button></form></div>`;
}

function viewSuppliers() {
  const s = state.sourcing;
  if (!state.fields) return emptyState('Nothing to source yet', 'Confirm specifications first.', 'Go to specifications', 'go1');
  if (!state.sourced) {
    if (s.status === 'error') return `<section class="panel"><div class="eyebrow">Step 3 of 7 · Suppliers</div><h1>Sourcing stopped</h1><div class="alert bad" role="alert"><strong>Could not reach the demo supplier directory.</strong> This is a simulated connection error. Nothing was sent.</div><div class="actions"><button class="btn sec" data-action="go" data-n="1">Back to specifications</button><button class="btn" data-action="retrySrc">Retry</button></div></section>`;
    const idx = Math.min(SRC_STEPS.length - 1, Math.floor(s.pct / (100 / SRC_STEPS.length)));
    return `<section class="panel" aria-busy="true"><div class="eyebrow">Step 3 of 7 · Suppliers</div><h1>Finding suppliers</h1>
    <progress id="pg" class="progress" max="100" value="${s.pct}" aria-label="Sourcing progress"></progress>
    <ul class="steps">${SRC_STEPS.map((t, i) => `<li class="${i < idx ? 'done' : i === idx ? 'act' : ''}">${esc(t)}</li>`).join('')}</ul>
    <div class="actions"><button class="btn sec" data-action="go" data-n="1">Back and edit specs</button><button class="btn sec" data-action="failSrc">Simulate a connection error</button></div></section>`;
  }
  const q = state.quotedQty;
  const rows = SUP.map(s => {
    const m = specMatch(s);
    return `<tr><td><strong>${esc(s.name)}</strong><br>${tag('demo', 'DEMO DATA')}</td><td>${esc(s.city)}</td>
    <td>${m.pct}% match<br><small>${esc(s.hingeDesc)}<br>${esc(s.handleDesc)}</small>${m.notes.length ? `<br><small style="color:var(--warn)">${m.notes.map(esc).join('<br>')}</small>` : ''}</td>
    <td class="num">${q.hinge ? q.hinge + ' hinges<br>' : ''}${q.handle ? q.handle + ' handles' : ''}</td>
    <td class="num">${q.hinge ? inr(s.hinge.orig) + '/hinge<br>' : ''}${q.handle ? inr(s.handle.orig) + '/handle' : ''}</td>
    <td>GST 18% extra<br>Freight ${inr(s.freight.orig)}</td><td>${s.delivery.orig} days</td><td>${esc(s.payment.orig)}</td></tr>`;
  }).join('');
  return `<section class="panel"><div class="eyebrow">Step 3 of 7 · Suppliers</div><h1>Three suppliers quoted</h1>
  <p class="muted">These are first quotes, before negotiation. All suppliers and quotes are fictional ${tag('demo', 'DEMO DATA')}</p>
  <div class="tbl-wrap"><table><thead><tr><th>Supplier</th><th>Location</th><th>Product / spec match</th><th class="num">Quantity</th><th class="num">Unit price</th><th>Tax / freight</th><th>Delivery</th><th>Payment terms</th></tr></thead><tbody>${rows}</tbody></table></div>
  <div class="actions"><button class="btn sec" data-action="go" data-n="1">Back to specs</button><button class="btn sec" data-action="editQty">Edit quantities</button><span class="sp"></span><button class="btn" data-action="toNeg">Negotiate with all three (simulated)</button></div></section>`;
}

function viewNegotiation() {
  const n = state.neg;
  if (!state.sourced) return emptyState('No quotes to negotiate', 'Find suppliers first.', 'Go to suppliers', 'go2');
  if (!state.negotiated) {
    const idx = Math.min(NEG_STEPS.length - 1, Math.floor(n.pct / (100 / NEG_STEPS.length)));
    return `<section class="panel" aria-busy="true"><div class="eyebrow">Step 4 of 7 · Negotiation</div><h1>Negotiating (simulated)</h1><p class="muted">No real calls or messages are made. The conversations below are scripted demo data.</p>
    <progress id="pg" class="progress" max="100" value="${n.pct}" aria-label="Negotiation progress"></progress>
    <ul class="steps">${NEG_STEPS.map((t, i) => `<li class="${i < idx ? 'done' : i === idx ? 'act' : ''}">${esc(t)}</li>`).join('')}</ul>
    <div class="actions"><button class="btn sec" data-action="go" data-n="2">Back</button></div></section>`;
  }
  const q = state.quotedQty;
  const cols = SUP.map(s => {
    const ev = buildEvents(s, q);
    const tot = (r) => totals({ hinge: s[r].hinge ?? 0, handle: 0, freight: 0 }, q);
    const T = x => totals({ hinge: s.hinge[x], handle: s.handle[x], freight: s.freight[x === 'counter' ? 'final' : x] }, q).total;
    const origT = T('orig'), finT = T('final');
    return `<article class="sup"><h3>${esc(s.name)}</h3><small>${esc(s.city)} ${tag('demo', 'DEMO DATA')}</small>
    <ol class="tl">
      <li><div class="k">Original quote</div><div class="meta">${ev.Q1.when} · WhatsApp ${evBtn(s.id + '-Q1')}</div>
        <div>Hinge ${inr(s.hinge.orig)} · Handle ${inr(s.handle.orig)} · Freight ${inr(s.freight.orig)}</div><div class="muted">Delivery ${s.delivery.orig} days · ${esc(s.payment.orig)}</div></li>
      <li><div class="k">Your counteroffer</div><div class="meta">${ev.CALL.when} · Call transcript ${evBtn(s.id + '-CALL')}</div>
        <div>Hinge ${inr(s.hinge.counter)} · Handle ${inr(s.handle.counter)}</div><blockquote>${esc(s.callLine)}</blockquote></li>
      <li><div class="k">Final offer</div><div class="meta">${ev.Q2.when} · WhatsApp ${evBtn(s.id + '-Q2')}</div>
        <div><strong>Hinge ${inr(s.hinge.final)} · Handle ${inr(s.handle.final)} · Freight ${inr(s.freight.final)}</strong></div>
        <div class="muted">Delivery ${s.delivery.final} days · ${esc(s.payment.final)}</div></li>
    </ol>
    <div class="alert ok" style="margin:0">Landed cost ${inr(origT * (1 + GST))} → ${inr(finT * (1 + GST))}<br><small>Saved ${inr(origT * (1 + GST) - finT * (1 + GST))} incl. GST, for ${q.hinge} hinges and ${q.handle} handles</small></div></article>`;
  }).join('');
  return `<section class="panel"><div class="eyebrow">Step 4 of 7 · Negotiation</div><h1>Negotiation timeline</h1>
  <p class="muted">Simulated conversations ${tag('demo', 'DEMO DATA')} No real calls, recordings or messages. Open a reference to read the excerpt.</p>
  <div class="cols3">${cols}</div>
  <div class="actions"><button class="btn sec" data-action="go" data-n="2">Back</button><span class="sp"></span><button class="btn" data-action="toCompare">Compare final offers</button></div></section>`;
}

function viewCompare() {
  if (!state.negotiated) return emptyState('No offers to compare', 'Complete negotiation first.', 'Go to negotiation', 'go3');
  const { rows, best, cheapest } = scoreAll(), q = qty();
  const qChanged = JSON.stringify(q) !== JSON.stringify(state.quotedQty), sChanged = state.quotedSig !== specSig();
  const th = rows.map(r => `<th class="${r === best ? 'best-col' : ''}">${esc(r.s.name)}<br><small style="font-weight:400;text-transform:none">${esc(r.s.city)}</small><br>${r === best ? tag('ok', 'Recommended') + ' ' : ''}${r === cheapest ? tag('gray', 'Lowest price') + ' ' : ''}${tag('demo', 'DEMO DATA')}</th>`).join('');
  const row = (label, fn, cls = '') => `<tr class="${cls}"><th scope="row">${label}</th>${rows.map(r => `<td class="${r === best ? 'best-col' : ''} ${cls ? 'num' : ''}">${fn(r)}</td>`).join('')}</tr>`;
  let reason = `<strong>${esc(best.s.name)}</strong> scores highest (${best.score.toFixed(0)}/100). Total landed cost ${inr(best.t.total)}, spec match ${best.m.pct}%, delivery ${best.o.delivery} days.`;
  if (cheapest !== best) reason += ` ${esc(cheapest.s.name)} is ${inr(best.t.total - cheapest.t.total)} cheaper, but ${cheapest.m.pct < 100 ? `its spec match is ${cheapest.m.pct}% (${esc(cheapest.m.notes.join('; '))})` : ''}${cheapest.o.delivery > best.o.delivery ? `${cheapest.m.pct < 100 ? ' and ' : 'its '}delivery takes ${cheapest.o.delivery} days` : ''}, so the lowest price is not the best value.`;
  if (best.open) reason += ` <strong>Open check:</strong> ${best.open} term${best.open > 1 ? 's' : ''} from the call differ from the final quote. You will resolve this before approving.`;
  return `<section class="panel"><div class="eyebrow">Step 5 of 7 · Compare</div><h1>Compare true landed cost</h1>
  <div class="rec" role="note"><div class="eyebrow" style="color:var(--ok)">Recommended best value</div><p style="margin:0">${reason}</p></div>
  ${qChanged ? `<div class="alert warn">Quantities changed after quotes were taken (${state.quotedQty.hinge} hinges, ${state.quotedQty.handle} handles). Totals below use the new quantities. Rates may change, so confirm with the supplier.</div>` : ''}
  ${sChanged ? '<div class="alert warn">Specs changed after quotes were taken. Go back to specifications and re-request quotes.</div>' : ''}
  <div class="tbl-wrap"><table><thead><tr><th>Criteria</th>${th}</tr></thead><tbody>
  ${row('Spec match', r => `<strong>${r.m.pct}%</strong>${r.m.notes.length ? `<br><small>${r.m.notes.map(esc).join('<br>')}</small>` : '<br><small>All stated specs match</small>'}`)}
  ${q.hinge ? row('Hinges', r => `${q.hinge} × ${inr(r.o.hinge)}<br><strong>${inr(r.t.h)}</strong>`) : ''}
  ${q.handle ? row('Handles', r => `${q.handle} × ${inr(r.o.handle)}<br><strong>${inr(r.t.hd)}</strong>`) : ''}
  ${row('Freight', r => inr(r.o.freight))}
  ${row('GST 18% (goods + freight)', r => inr(r.t.gst))}
  ${row('Total landed cost', r => `${inr(r.t.total)}${r.t.total === cheapest.t.total ? '' : `<br><small style="font-weight:400">+${inr(r.t.total - cheapest.t.total)} vs lowest</small>`}`, 'total')}
  ${row('Delivery', r => `${r.o.delivery} days${r.o.notes.length ? `<br><small>${esc(r.o.notes.join('; '))}</small>` : ''}`)}
  ${row('Payment terms', r => esc(r.o.payment))}
  ${row('Commitment check', r => r.open ? tag('bad', r.open + ' mismatch open') : tag('ok', 'Matches'))}
  ${row('Weighted score', r => `${r.score.toFixed(0)}/100<br><small>cost ${r.cost.toFixed(0)}/50 · spec ${r.spec.toFixed(0)}/30 · delivery ${r.del.toFixed(0)}/20</small>`)}
  ${row('', r => `${r.o.edited ? tag('warn', 'Buyer-edited terms') + '<br>' : ''}<button class="btn ${r === best ? '' : 'sec'}" data-action="select" data-id="${r.s.id}">Select this offer</button><br><button class="btn sm ghost" style="margin-top:6px" data-action="editOffer" data-id="${r.s.id}">Edit offer</button>`)}
  </tbody></table></div>
  <small>Score weights: total landed cost 50, specification match 30, delivery speed 20 (2 points off per day beyond 3 days). Edit an offer or quantity and every total updates.</small>
  <div class="actions"><button class="btn sec" data-action="go" data-n="3">Back</button><button class="btn sec" data-action="editQty">Edit quantities</button></div></section>`;
}

function viewCommit() {
  const s = SUP.find(x => x.id === state.selected);
  if (!s) return emptyState('No offer selected', 'Choose an offer on the comparison screen.', 'Go to compare', 'go4');
  const cl = claimsOf(s), open = cl.filter(c => c.mismatch && !c.res);
  const body = cl.map(c => {
    let result;
    if (!c.mismatch) result = tag('ok', 'Matches');
    else if (c.res) result = tag('ok', c.res.mode === 'confirmed' ? 'Resolved: supplier confirmed in writing' : 'Resolved: you accepted the quote');
    else result = tag('bad', 'Mismatch');
    return `<tr class="${c.mismatch && !c.res ? 'row-missing' : ''}"><th scope="row">${FIELD_LABEL[c.field]}</th><td>${esc(fmtClaim(c.field, c.call))} ${evBtn(c.callEv)}</td><td>${esc(fmtClaim(c.field, c.quote))} ${evBtn(c.quoteEv)}</td><td>${result}</td></tr>`;
  }).join('');
  const resolvers = cl.filter(c => c.mismatch).map(c => {
    if (c.res) return `<div class="alert ok"><strong>${FIELD_LABEL[c.field]}:</strong> ${c.res.mode === 'confirmed' ? `Supplier replied: “${esc(s.reply.text)}” ${evBtn(s.id + '-R1')} <br>Recorded term: ${esc(s.reply.cond)}.` : `You accepted the final quote value: ${esc(fmtClaim(c.field, c.quote))}.`} <button class="btn sm sec" data-action="undoRes" data-key="${c.key}">Undo</button></div>`;
    const hasReply = s.reply && s.reply.field === c.field;
    return `<div class="alert bad" role="alert"><strong>${FIELD_LABEL[c.field]} does not match.</strong> On the call: ${esc(fmtClaim(c.field, c.call))}. In the final quote: ${esc(fmtClaim(c.field, c.quote))}. Choose how to proceed.
      <div class="actions" style="margin-top:8px">${state.pending === c.key ? '<span>Asking supplier (simulated)…</span>' : `
      ${hasReply ? `<button class="btn" data-action="askSupplier" data-key="${c.key}">Ask supplier to confirm in writing (simulated)</button>` : ''}
      <button class="btn sec" data-action="acceptQuote" data-key="${c.key}">Accept the final quote as written</button>
      <button class="btn sec" data-action="go" data-n="4">Choose a different supplier</button>`}</div></div>`;
  }).join('');
  return `<section class="panel"><div class="eyebrow">Step 6 of 7 · Commitment check</div><h1>Does the quote match what was said?</h1>
  <p class="muted">${esc(s.name)}, ${esc(s.city)} ${tag('demo', 'DEMO DATA')}. I compare what the supplier said on the call with the final written quote. You cannot finalize until each mismatch is resolved.</p>
  <div class="tbl-wrap"><table><thead><tr><th>Term</th><th>Said on call</th><th>Final written quote</th><th>Result</th></tr></thead><tbody>${body}</tbody></table></div>
  ${resolvers || '<div class="alert ok" style="margin-top:12px">No mismatches. Call and written quote agree on delivery, payment and freight.</div>'}
  ${eff(s).edited ? '<div class="alert warn">You edited this offer. The supplier has not confirmed the edited values, so get a written revision before acting on it.</div>' : ''}
  <div class="actions"><button class="btn sec" data-action="go" data-n="4">Back to compare</button><span class="sp"></span>
  ${open.length ? `<small>${open.length} mismatch${open.length > 1 ? 'es' : ''} to resolve</small>` : ''}<button class="btn" data-action="toDeal" ${open.length ? 'disabled' : ''}>Review final deal</button></div></section>`;
}

function viewDeal() {
  const s = SUP.find(x => x.id === state.selected);
  if (!s || openMis(s).length) return emptyState('Deal not ready', 'Select an offer and resolve all commitment mismatches first.', 'Go to commitment check', 'go5');
  const o = eff(s), q = qty(), t = totals(o), E = evidence(), F = state.fields;
  const hingeSpec = ['hingeType', 'hingeSize', 'hingeMat'].map(fval).filter(Boolean).join(', ');
  const handleSpec = ['handleType', 'handleMat'].map(fval).filter(Boolean).join(', ');
  const itemRows = (q.hinge ? `<tr><th scope="row">Hinges<br><small style="font-weight:400">${esc(hingeSpec)}</small></th><td class="num">${q.hinge}</td><td class="num">${inr(o.hinge)}</td><td class="num">${inr(t.h)}</td><td>${evBtn('S1')} ${evBtn(s.id + '-Q2')}</td></tr>` : '')
    + (q.handle ? `<tr><th scope="row">Handles<br><small style="font-weight:400">${esc(handleSpec)}</small></th><td class="num">${q.handle}</td><td class="num">${inr(o.handle)}</td><td class="num">${inr(t.hd)}</td><td>${evBtn('S1')} ${evBtn(s.id + '-Q2')}</td></tr>` : '');
  const delivery = `${o.delivery} working days${o.notes.length ? ' (' + o.notes.join('; ') + ')' : ''}`;
  const ledger = [];
  ledger.push(['Buyer request', 'You asked for hinges and handles for ' + q.doors + ' safety doors.', ['T1']]);
  if (state.attach) ledger.push(['Reference attached', state.attach.name + ' (extraction simulated).', ['U1']]);
  ledger.push(['Specification confirmed', 'You confirmed all specification fields.', ['S1']]);
  ledger.push(['Original quote', `${s.name}: hinge ${inr(s.hinge.orig)}, handle ${inr(s.handle.orig)}, freight ${inr(s.freight.orig)}.`, [s.id + '-Q1']]);
  ledger.push(['Counteroffer', `Asked for hinge ${inr(s.hinge.counter)} and handle ${inr(s.handle.counter)}.`, [s.id + '-CALL']]);
  ledger.push(['Final quote', `Hinge ${inr(s.hinge.final)}, handle ${inr(s.handle.final)}, freight ${inr(s.freight.final)}.`, [s.id + '-Q2']]);
  claimsOf(s).filter(c => c.mismatch).forEach(c => ledger.push(['Commitment check: ' + FIELD_LABEL[c.field], c.res.mode === 'confirmed' ? 'Mismatch resolved by written supplier confirmation. ' + s.reply.cond + '.' : 'Mismatch resolved: buyer accepted the final quote value.', c.res.mode === 'confirmed' ? [s.id + '-R1', s.id + '-CALL', s.id + '-Q2'] : [s.id + '-CALL', s.id + '-Q2']]));
  if (o.edited) ledger.push(['Buyer-edited terms', 'Buyer changed values after the final quote. Supplier has not confirmed them.', []]);
  ledger.push(['Buyer approval', state.approved ? 'Approved on ' + state.approved + '. No order placed.' : 'Waiting for your explicit approval.', state.approved ? ['A1'] : []]);
  const ref = Object.keys(E).length;
  return `<section class="panel"><div class="eyebrow">Step 7 of 7 · Deal ledger</div><h1>Review and approve</h1>
  ${state.approved ? `<div class="alert ok" role="status"><strong>Deal record approved by you on ${esc(state.approved)}.</strong> This is a prototype: no order was placed, no payment was made, nothing was sent to the supplier and nothing was signed.</div>` : '<div class="alert info">Nothing is ordered unless you approve here, and even then this prototype only saves a deal record.</div>'}
  <h2>Terms</h2>
  <dl class="kv" style="margin-bottom:14px"><dt>Supplier</dt><dd>${esc(s.name)}, ${esc(s.city)} ${tag('demo', 'DEMO DATA')}</dd><dt>Delivery</dt><dd>${esc(delivery)}</dd><dt>Payment terms</dt><dd>${esc(o.payment)}</dd><dt>Purpose</dt><dd>Fittings for ${q.doors} safety doors, housing society order</dd></dl>
  <div class="tbl-wrap"><table><thead><tr><th>Item / specification</th><th class="num">Quantity</th><th class="num">Rate</th><th class="num">Amount</th><th>Evidence</th></tr></thead><tbody>${itemRows}
  <tr><th scope="row">Freight</th><td></td><td></td><td class="num">${inr(o.freight)}</td><td>${evBtn(s.id + '-Q2')}</td></tr>
  <tr><th scope="row">GST 18% on goods and freight</th><td></td><td></td><td class="num">${inr(t.gst)}</td><td>${evBtn(s.id + '-Q2')}</td></tr>
  <tr class="total"><th scope="row">Total landed cost</th><td></td><td></td><td class="num">${inr(t.total)}</td><td></td></tr></tbody></table></div>
  <h2 style="margin-top:20px">Deal Ledger</h2>
  <div class="tbl-wrap"><table><thead><tr><th>Event</th><th>What was recorded</th><th>Evidence</th></tr></thead><tbody>${ledger.map(l => `<tr><th scope="row">${esc(l[0])}</th><td>${esc(l[1])}</td><td>${l[2].map(evBtn).join('')}</td></tr>`).join('')}</tbody></table></div>
  <small>${ref} evidence items. Supplier messages and call excerpts are simulated demo data.</small>
  <h2 style="margin-top:20px">Purchase agreement preview</h2>
  <div class="doc"><div class="stamp">${state.approved ? 'BUYER APPROVED · DEMO<br>NOT SIGNED' : 'DRAFT · NOT SIGNED<br>DEMO'}</div>
  <h3>PURCHASE AGREEMENT (PREVIEW)</h3>
  <p><strong>Buyer:</strong> Jadhav Welding Works (demo name), Maharashtra<br><strong>Supplier:</strong> ${esc(s.name)}, ${esc(s.city)} (fictional)</p>
  <ol>
  <li><strong>Goods.</strong> ${q.hinge ? `${q.hinge} hinges: ${esc(hingeSpec)}. ` : ''}${q.handle ? `${q.handle} handles: ${esc(handleSpec)}. ` : ''}Specifications as confirmed by the buyer [S1].</li>
  <li><strong>Price.</strong> ${q.hinge ? `Hinges at ${inr(o.hinge)} each. ` : ''}${q.handle ? `Handles at ${inr(o.handle)} each. ` : ''}Goods value ${inr(t.h + t.hd)} [${s.id}-Q2].</li>
  <li><strong>Taxes and freight.</strong> Freight ${inr(o.freight)}. GST at 18% ${inr(t.gst)}. <strong>Total payable ${inr(t.total)}.</strong></li>
  <li><strong>Delivery.</strong> ${esc(delivery)} [${s.id}-Q2${s.reply && state.resolutions[s.id + ':delivery'] && state.resolutions[s.id + ':delivery'].mode === 'confirmed' ? ', ' + s.id + '-R1' : ''}].</li>
  <li><strong>Payment.</strong> ${esc(o.payment)}.</li>
  <li><strong>Evidence.</strong> Request [T1], negotiation call [${s.id}-CALL], final quote [${s.id}-Q2].</li>
  <li><strong>Signatures.</strong> Not applied. Document signing is not implemented in this prototype.</li></ol></div>
  ${state.approved ? `<div class="actions"><button class="btn" data-action="download">Download deal record (JSON)</button><button class="btn sec" data-action="print">Print / save as PDF</button><span class="sp"></span><button class="btn" data-action="newPurchase">Start new purchase</button></div>`
  : `<div class="ask" style="margin-top:16px"><label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" data-action="ack" ${state.ack ? 'checked' : ''} style="margin-top:4px;width:18px;height:18px"><span>I have reviewed the specification, quantity, rates, taxes, freight, delivery, payment terms and evidence above. I approve this deal record.</span></label>
  <div class="actions"><button class="btn sec" data-action="go" data-n="5">Back</button><button class="btn sec" data-action="go" data-n="4">Change offer</button><span class="sp"></span><button class="btn" data-action="approve" ${state.ack ? '' : 'disabled'}>Approve deal record</button></div></div>`}
  </section>`;
}

function viewSide() {
  if (!state.parsed) return `<div class="panel"><div class="eyebrow">Active purchase</div><div class="empty" style="padding:18px">No active purchase.<br>Speak or type a requirement to begin.</div></div>`;
  const q = qty(), s = SUP.find(x => x.id === state.selected);
  const total = s ? inr(totals(eff(s)).total) : null;
  return `<div class="panel"><div class="eyebrow">Active purchase</div><h3>${q.doors} safety doors</h3><small>Housing society order · ${tag('demo', 'DEMO DATA')}</small>
  <dl><dt>Hinges</dt><dd>${state.fields && state.fields.hingePer && +state.fields.hingePer.value ? q.hinge + ' pcs' : state.parsed.items.includes('hinge') ? 'qty pending' : '—'}</dd>
  <dt>Handles</dt><dd>${state.fields && state.fields.handlePer && +state.fields.handlePer.value ? q.handle + ' pcs' : state.parsed.items.includes('handle') ? 'qty pending' : '—'}</dd>
  <dt>Stage</dt><dd>${STEPS[state.step]}</dd>
  <dt>Supplier</dt><dd>${s ? esc(s.name) : 'Not chosen'}</dd>
  <dt>Landed cost</dt><dd>${total || '—'}</dd>
  <dt>Status</dt><dd>${state.approved ? 'Approved (demo)' : 'Not approved'}</dd></dl>
  <p class="muted" style="margin-top:12px;font-size:13px">No order is placed. You approve every step.</p>
  ${state.transcript ? `<button class="btn sm sec" data-action="ev" data-id="T1">View transcript</button>` : ''}</div>`;
}
function emptyState(title, text, btn, act) {
  return `<section class="panel"><div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p><button class="btn" data-action="${act}">${esc(btn)}</button></div></section>`;
}

/* ---------- modals ---------- */
function showEvidence(id) {
  const e = evidence()[id];
  if (!e) { toast('Evidence not available yet.', true); return; }
  const lines = e.lines ? e.lines.map(l => `<p><strong>${esc(l[0])}:</strong> ${esc(l[1])}</p>`).join('') : `<blockquote style="margin:0;white-space:pre-wrap">${esc(e.text)}</blockquote>`;
  openModal(`<h2>${esc(e.id)} · ${esc(e.title)}</h2><p>${e.demo ? tag('demo', 'DEMO DATA') + ' ' : ''}<small>${esc(e.channel)} · ${esc(e.when)}${e.from ? ' · ' + esc(e.from) : ''}</small></p><div class="bubble" style="border-left-color:#667085;background:#f2f4f7">${lines}</div>${e.demo ? '<small>Simulated for this prototype. No real call or message took place.</small>' : ''}<div class="actions"><button class="btn" data-action="closeModal">Close</button></div>`);
}
function editOfferModal(id, err) {
  const s = SUP.find(x => x.id === id), o = eff(s);
  openModal(`<h2>Edit offer · ${esc(s.name)}</h2><p class="muted">Changes update every total. They are your edits, not supplier-confirmed quotes.</p>
  ${err ? `<div class="alert bad" role="alert">${esc(err)}</div>` : ''}
  <form data-form="offer" data-id="${id}"><div class="grid2">
  <div><label class="lbl" for="e1">Hinge rate (₹)</label><input id="e1" name="hinge" type="number" min="0" step="0.5" value="${o.hinge}"><small>Quoted ${inr(s.hinge.final)}</small></div>
  <div><label class="lbl" for="e2">Handle rate (₹)</label><input id="e2" name="handle" type="number" min="0" step="0.5" value="${o.handle}"><small>Quoted ${inr(s.handle.final)}</small></div>
  <div><label class="lbl" for="e3">Freight (₹)</label><input id="e3" name="freight" type="number" min="0" value="${o.freight}"><small>Quoted ${inr(s.freight.final)}</small></div>
  <div><label class="lbl" for="e4">Delivery (days)</label><input id="e4" name="delivery" type="number" min="1" value="${o.delivery}"><small>Quoted ${s.delivery.final} days</small></div></div>
  <div class="actions"><button class="btn">Save changes</button><button type="button" class="btn sec" data-action="resetOffer" data-id="${id}">Restore quoted values</button><button type="button" class="btn sec" data-action="closeModal">Cancel</button></div></form>`);
}
function editQtyModal(err) {
  const F = state.fields;
  openModal(`<h2>Edit quantities</h2><p class="muted">Totals update everywhere. Existing quotes were taken for ${state.quotedQty ? state.quotedQty.hinge + ' hinges and ' + state.quotedQty.handle + ' handles' : 'the earlier quantity'}.</p>
  ${err ? `<div class="alert bad" role="alert">${esc(err)}</div>` : ''}
  <form data-form="qty"><div class="grid2"><div><label class="lbl" for="q0">Doors</label><input id="q0" name="doors" type="number" min="1" value="${F.doors.value}"></div>
  ${F.hingePer ? `<div><label class="lbl" for="q1">Hinges per door</label><input id="q1" name="hingePer" type="number" min="1" value="${F.hingePer.value}"></div>` : ''}
  ${F.handlePer ? `<div><label class="lbl" for="q2">Handles per door</label><input id="q2" name="handlePer" type="number" min="1" value="${F.handlePer.value}"></div>` : ''}</div>
  <div class="actions"><button class="btn">Save</button><button type="button" class="btn sec" data-action="closeModal">Cancel</button></div></form>`);
}
function confirmModal(title, text, yesAction, yesLabel) {
  openModal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="actions"><button class="btn danger" data-action="${yesAction}">${esc(yesLabel)}</button><button class="btn sec" data-action="closeModal">Keep working</button></div>`);
}

/* ---------- events ---------- */
const ACTIONS = {
  go: d => go(+d.n), go0: () => go(0), go1: () => go(1), go2: () => go(2), go3: () => go(3), go4: () => go(4), go5: () => go(5),
  closeModal, lang: d => { state.lang = d.k; render(); },
  speakToggle: (d, el) => { state.speak = el.checked; if (!el.checked && 'speechSynthesis' in window) speechSynthesis.cancel(); },
  mic: () => { if (state.vstate === 'listening') { if (stopper) stopper(); } else startVoice(false); },
  demoVoice: () => startVoice(true),
  send: () => { const el = $('#tx'); if (el) state.transcript = el.value; processTranscript(); },
  sample: d => setAttach({ kind: d.k, name: d.k === 'photo' ? 'sample-safety-door.jpg' : 'old-invoice-hardware.pdf', sample: true }),
  skipAttach: () => { state.attach = null; state.fields = buildFields(); advance(1); },
  confirmField: d => { state.fields[d.k].status = 'confirmed'; render(); },
  askChip: d => { state.askDraft = d.v; render(); const i = $('#askin'); if (i) i.focus(); },
  askVoice: d => {
    if (state.askListening) { if (stopper) stopper(); return; }
    state.askListening = true; render();
    listen({ lang: LANGS[state.lang].code, demo: QUESTIONS[d.k].demo, onInterim: t => { const i = $('#askin'); if (i) i.value = t; },
      onDone: (text, err) => { state.askListening = false; if (text) state.askDraft = text; else toast(SPEECH_ERR[err] || 'I did not catch that.', true); render(); } });
  },
  specsNext: () => {
    if (state.sourced && state.quotedSig !== specSig()) { resetQuotes(); }
    state.maxStep = Math.max(state.maxStep, 2); go(2);
  },
  failSrc: () => { state.sourcing.status = 'error'; render(); },
  retrySrc: () => startSourcing(),
  toNeg: () => advance(3),
  toCompare: () => advance(4),
  editQty: () => editQtyModal(),
  editOffer: d => editOfferModal(d.id),
  resetOffer: d => { delete state.edits[d.id]; closeModal(); render(); toast('Quoted values restored.'); },
  select: d => { state.selected = d.id; state.ack = false; advance(5); },
  askSupplier: d => { state.pending = d.key; render(); later(() => { state.pending = null; state.resolutions[d.key] = { mode: 'confirmed' }; render(); toast('Simulated supplier reply received.'); }, 1400); },
  acceptQuote: d => { state.resolutions[d.key] = { mode: 'accepted' }; render(); },
  undoRes: d => { delete state.resolutions[d.key]; state.ack = false; render(); },
  toDeal: () => advance(6),
  ack: (d, el) => { state.ack = el.checked; render(); },
  approve: () => { if (!state.ack) return; state.approved = new Date().toLocaleString('en-IN'); render(true); },
  download: () => {
    const s = SUP.find(x => x.id === state.selected), o = eff(s), t = totals(o), q = qty();
    const rec = { note: 'DEMO DATA. Prototype deal record. No order placed.', approvedAt: state.approved, supplier: s.name, location: s.city, quantity: q, rates: { hinge: o.hinge, handle: o.handle }, freight: o.freight, gst: t.gst, total: t.total, delivery: o.delivery, deliveryConditions: o.notes, payment: o.payment, specification: Object.fromEntries(Object.entries(state.fields).map(([k, f]) => [k, f.value])), evidence: evidence() };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' })); a.download = 'findmydeal-deal-record-demo.json'; a.click();
  },
  print: () => window.print(),
  ev: d => showEvidence(d.id),
  cancelPurchase: () => confirmModal('Cancel this purchase?', 'The request, specifications, quotes and any approval are cleared. Nothing has been ordered.', 'doCancel', 'Cancel purchase'),
  doCancel: () => resetAll('Purchase cancelled. Nothing was ordered.'),
  newPurchase: () => state.parsed && !state.approved ? confirmModal('Start a new purchase?', 'The current purchase is not approved and will be cleared.', 'doNew', 'Clear and start new') : resetAll(),
  doNew: () => resetAll()
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]'); if (!el || el.type === 'checkbox') return;
  const fn = ACTIONS[el.dataset.action]; if (fn) fn(el.dataset, el);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.type === 'checkbox' && el.dataset.action) { ACTIONS[el.dataset.action](el.dataset, el); return; }
  if (el.dataset.change === 'field') {
    const f = state.fields[el.dataset.k], v = el.value.trim();
    if (f.num && v && !(+v > 0)) { toast('Enter a number greater than 0.', true); render(); return; }
    f.value = v; f.status = v ? 'confirmed' : 'missing'; if (v) f.src = 'Entered or confirmed by you'; render();
  }
  if (el.dataset.change === 'file' && el.files[0]) {
    const f = el.files[0];
    setAttach({ kind: f.type.startsWith('image/') ? 'photo' : 'invoice', name: f.name, sample: false });
  }
});
document.addEventListener('input', e => { if (e.target.dataset.input === 'tx') state.transcript = e.target.value; if (e.target.id === 'askin') state.askDraft = e.target.value; });
document.addEventListener('submit', e => {
  const f = e.target; if (!f.dataset.form) return; e.preventDefault();
  const fd = new FormData(f);
  if (f.dataset.form === 'ask') {
    const v = String(fd.get('x') ?? $('#askin').value).trim(), k = f.dataset.k;
    if (!v) { toast('Type, choose or speak an answer first.', true); return; }
    if (state.fields[k].num && !(+v > 0)) { toast('Enter a number, for example 3.', true); return; }
    const num = state.fields[k].num ? String(parseInt(v, 10)) : v;
    state.fields[k].value = num; state.fields[k].status = 'confirmed'; state.fields[k].src = 'Your answer'; state.askDraft = ''; render();
  }
  if (f.dataset.form === 'doors') {
    const n = parseInt($('#dn').value, 10); if (!(n > 0)) { toast('Enter the number of doors.', true); return; }
    state.parsed.doors = n; render(); speakText(ASK_DESIGN[state.detected]);
  }
  if (f.dataset.form === 'offer') {
    const id = f.dataset.id, s = SUP.find(x => x.id === id), vals = {};
    for (const k of ['hinge', 'handle', 'freight', 'delivery']) {
      const n = Number(fd.get(k)); if (fd.get(k) === '' || !(n >= 0) || (k === 'delivery' && n < 1)) { editOfferModal(id, 'Enter valid numbers. Delivery must be at least 1 day.'); return; }
      vals[k] = n;
    }
    const cur = eff(s), ed = { ...(state.edits[id] || {}) };
    Object.keys(vals).forEach(k => { if (vals[k] !== cur[k]) ed[k] = vals[k]; });
    if (Object.keys(ed).length) state.edits[id] = ed; else delete state.edits[id];
    closeModal(); render(); toast('Offer updated. Totals recalculated.');
  }
  if (f.dataset.form === 'qty') {
    for (const k of ['doors', 'hingePer', 'handlePer']) {
      if (fd.get(k) === null) continue;
      const n = parseInt(fd.get(k), 10); if (!(n > 0)) { editQtyModal('Enter whole numbers greater than 0.'); return; }
      state.fields[k].value = String(n); state.fields[k].status = 'confirmed';
    }
    closeModal(); render(); toast('Quantities updated. Totals recalculated.');
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && stopper && state.vstate === 'listening') stopper(); });
window.addEventListener('beforeunload', () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); });

render();
