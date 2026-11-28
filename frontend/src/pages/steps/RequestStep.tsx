import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { ErrorBox } from '../../components';
import s from '../../ui.module.css';
import { browserRecognizer, isNotConfigured, Recording, startRecording, transcribe } from '../../voice';
import type { StepProps } from '../Workspace';

const LANGS = [
  { key: 'hinglish', label: 'Hinglish', bcp: 'hi-IN', sample: 'Mujhe 100 safety doors ke liye hinges aur handles bulk mein chahiye. Best rate find karo.' },
  { key: 'hindi', label: 'हिन्दी', bcp: 'hi-IN', sample: 'मुझे 100 सेफ्टी डोर के लिए हिंज और हैंडल थोक में चाहिए।' },
  { key: 'marathi', label: 'मराठी', bcp: 'mr-IN', sample: 'मला १०० सेफ्टी दरवाजांसाठी बिजागरी आणि हँडल घाऊक हवेत.' },
  { key: 'english', label: 'English', bcp: 'en-IN', sample: 'I need hinges and handles in bulk for 100 safety doors.' },
] as const;

type VoiceState = 'idle' | 'listening' | 'transcribing' | 'transcript' | 'processing';

export function RequestStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const [lang, setLang] = useState<(typeof LANGS)[number]>(LANGS[0]);
  const [text, setText] = useState(st.request?.transcript ?? '');
  const [vs, setVs] = useState<VoiceState>(st.request ? 'transcript' : 'idle');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const rec = useRef<Recording | null>(null);
  const browserRec = useRef<ReturnType<typeof browserRecognizer>>(null);
  const editable = st.status === 'capturing' || st.status === 'clarifying';
  // Decide the speech path before the buyer speaks, so no recording is ever lost to a fallback.
  const [mode, setMode] = useState<'checking' | 'server' | 'browser' | 'none'>('checking');
  useEffect(() => {
    let live = true;
    const hasBrowser = (): boolean => !!browserRecognizer('en-IN');
    api.get<{ serverSpeech: boolean }>('/speech/status')
      .then((r) => { if (live) setMode(r.serverSpeech ? 'server' : hasBrowser() ? 'browser' : 'none'); })
      .catch(() => { if (live) setMode(hasBrowser() ? 'browser' : 'none'); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (mode === 'browser') setNotice('Using your browser\'s speech recognition (works best in Chrome or Edge). Check the transcript before sending.');
    if (mode === 'none') setNotice('Voice is not available in this browser. Type your request, or open this page in Chrome or Edge.');
  }, [mode]);

  const startBrowser = async (): Promise<void> => {
    const r = browserRecognizer(lang.bcp);
    if (!r) { setError(new Error('Speech is not available in this browser. Type your request below.')); setVs('idle'); return; }
    browserRec.current = r;
    setVs('listening');
    try {
      const heard = await r.start(setText);
      setVs(heard ? 'transcript' : 'idle');
      if (!heard) setError(new Error('I did not hear anything. Tap the mic and speak, or type your request.'));
    } catch (e) { setError(e); setVs(text ? 'transcript' : 'idle'); } finally { browserRec.current = null; }
  };

  const mic = async (): Promise<void> => {
    setError(null);
    if (vs === 'listening') {
      if (browserRec.current) { browserRec.current.stop(); return; }
      const r = rec.current; rec.current = null;
      if (!r) { setVs('idle'); return; }
      setVs('transcribing');
      const blob = await r.stop();
      try {
        const t = await transcribe(blob, lang.key === 'marathi' ? 'mr-IN' : null);
        setText(t.text); setVs('transcript');
      } catch (e) {
        if (isNotConfigured(e)) setMode(browserRecognizer(lang.bcp) ? 'browser' : 'none');
        setError(e); setVs(text ? 'transcript' : 'idle');
      }
      return;
    }
    if (mode === 'browser') { await startBrowser(); return; }
    if (mode === 'none') { setError(new Error('Voice is not available in this browser. Type your request below.')); return; }
    try { rec.current = await startRecording(); setVs('listening'); } catch (e) { setError(e); }
  };

  const send = async (): Promise<void> => {
    setError(null); setVs('processing');
    try {
      await api.post(`/cases/${caseId}/request`, { transcript: text, language: lang.key });
      await reload();
      goTo(1);
    } catch (e) { setError(e); setVs('transcript'); await reload(); }
  };

  const label = { idle: 'Tap the mic and speak', listening: 'Listening… tap to stop', transcribing: 'Converting speech to text…', transcript: 'Check the transcript, then send', processing: 'Understanding your request…' }[vs];

  return (
    <section className={s.panel}>
      <div className={s.eyebrow}>Step 1 · Request</div>
      <h1>Tell me what you need</h1>
      <p className={s.muted}>Speak in Hindi, Marathi, English or Hinglish. I will ask before assuming any specification.</p>
      <div className={s.chips} role="group" aria-label="Language">
        {LANGS.map((l) => <button key={l.key} className={`${s.chip} ${l.key === lang.key ? s.chipOn : ''}`} aria-pressed={l.key === lang.key} onClick={() => setLang(l)} disabled={vs === 'listening'}>{l.label}</button>)}
      </div>
      <div className={s.voiceRow}>
        <button className={`${s.mic} ${vs === 'listening' ? s.micOn : ''}`} onClick={() => void mic()} disabled={!editable || mode === 'checking' || vs === 'processing' || vs === 'transcribing'} aria-label={vs === 'listening' ? 'Stop recording' : 'Start speaking'}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            {vs === 'listening' ? <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" /> : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
          </svg>
        </button>
        <div>
          <div className={s.voiceState} aria-live="polite">{label}</div>
          {vs === 'idle' && <div className={s.muted}>For example: <em>“{lang.sample}”</em></div>}
        </div>
      </div>
      {notice && <div className={`${s.alert} ${s.alertWarn}`}>{notice}</div>}
      <ErrorBox error={error} />
      <label className={s.label} htmlFor="tx">{vs === 'idle' ? 'Or type your requirement' : 'Transcript (you can edit it)'}</label>
      <textarea id="tx" className={s.input} value={text} maxLength={4000} onChange={(e) => { setText(e.target.value); if (vs === 'idle') setVs('transcript'); }} readOnly={!editable || vs === 'processing'} />
      <div className={s.actions}>
        <button className={s.btn} onClick={() => { browserRec.current?.stop(); void send(); }} disabled={!editable || !text.trim() || vs === 'processing' || vs === 'transcribing'}>{st.request ? 'Update request' : 'Send'}</button>
        {st.request && <button className={`${s.btn} ${s.sec}`} onClick={() => goTo(1)}>Continue to specifications</button>}
        {!editable && <span className={`${s.small} ${s.muted}`}>The requirement is confirmed; the request can no longer change.</span>}
      </div>
      {st.request && editable && <p className={`${s.small} ${s.muted}`}>Updating the request clears the items and specifications found so far.</p>}
    </section>
  );
}
