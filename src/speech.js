// Live lecture transcription using the browser's speech recognition (Chrome / Edge).
//
// Chrome ends a recognition session by itself (after silence, or about a minute in). Two things
// keep the transcript gap-free across those restarts:
//  1. Words still showing as a grey draft (interim) when a session ends are saved as a line
//     instead of being dropped.
//  2. Sessions are rolled over on purpose at a natural pause (right after a finished sentence)
//     before Chrome cuts them off mid-sentence, and restarts happen immediately.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = !!Recognition;

const ROLLOVER_MS = 45000; // roll over at the first pause after this long

export class LiveTranscriber {
  constructor({ lang = 'en-US', onFinal, onInterim, onState }) {
    this.lang = lang;
    this.onFinal = onFinal;
    this.onInterim = onInterim;
    this.onState = onState;
    this.wanted = false;
    this.rec = null;
    this.interim = '';
  }

  start() {
    if (!Recognition) throw new Error('Live transcription needs Chrome or Edge.');
    this.wanted = true;
    this._spawn();
  }

  stop() {
    this.wanted = false;
    this._commitInterim();
    try {
      this.rec?.stop();
    } catch {}
    this.onState?.('off');
  }

  /** Save whatever draft text is pending so it is never lost at a session boundary. */
  _commitInterim() {
    const text = this.interim.trim();
    const startedAt = this.utterStart;
    this.interim = '';
    this.utterStart = 0;
    this.onInterim?.('');
    if (text) this.onFinal?.(text, { draft: true, startedAt });
  }

  _spawn(attempt = 0) {
    const rec = new Recognition();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const startedAt = Date.now();
    rec.onstart = () => this.onState?.('on');
    rec.onresult = (e) => {
      if (rec !== this.rec) return;
      let interim = '';
      let gotFinal = false;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          if (text) this.onFinal?.(text, { startedAt: this.utterStart });
          this.utterStart = 0;
          gotFinal = true;
        } else interim += r[0].transcript;
      }
      if (interim && !this.utterStart) this.utterStart = Date.now();
      this.interim = interim;
      this.onInterim?.(interim);
      // A sentence just ended and nothing is pending: a good moment to start a fresh session.
      if (gotFinal && !interim.trim() && Date.now() - startedAt > ROLLOVER_MS) {
        try {
          rec.stop();
        } catch {}
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.wanted = false;
        this.onState?.('denied');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.onState?.('error', e.error);
      }
    };
    rec.onend = () => {
      if (rec !== this.rec) return;
      this._commitInterim();
      if (this.wanted) this._spawn();
      else this.onState?.('off');
    };
    this.rec = rec;
    try {
      rec.start();
    } catch (err) {
      // The previous session may not have fully released the mic yet: retry quickly.
      if (attempt < 5 && this.wanted) setTimeout(() => this.wanted && this._spawn(attempt + 1), 120);
      else this.onState?.('error', err?.message);
    }
  }
}
