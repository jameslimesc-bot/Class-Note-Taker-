// Live lecture transcription using the browser's speech recognition (Chrome / Edge).
//
// Chrome ends a recognition session by itself (after silence, or about a minute in). Two things
// keep the transcript gap-free across those restarts:
//  1. Words still showing as a grey draft (interim) when a session ends are saved as a line
//     instead of being dropped.
//  2. Sessions are rolled over on purpose at a natural pause (right after a finished sentence)
//     before Chrome cuts them off mid-sentence, and restarts happen immediately.
// If the browser's speech service keeps failing (it only exists in Chrome and Edge, and needs the
// internet), this reports 'unavailable' so the app can switch to on-device transcription.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = !!Recognition;

/** Chrome and Edge ship a working speech service; Brave, Opera, Vivaldi and others expose the API but it fails. */
export const browserSpeechLikelyWorks = (() => {
  if (!Recognition) return false;
  const ua = navigator.userAgent;
  if (navigator.brave || /OPR\/|Vivaldi|YaBrowser|SamsungBrowser/.test(ua)) return false;
  if (/Edg\//.test(ua)) return true;
  return /Chrome\//.test(ua) && navigator.vendor === 'Google Inc.' && !/Mobile|Android/.test(ua);
})();

const ROLLOVER_MS = 45000; // roll over at the first pause after this long
// Continuous audio with no pauses (fast talkers, a recording, background music) can keep Chrome
// on one never-ending draft that it never finalizes, so nothing reaches the transcript. Force a
// fresh session after this long; the draft is saved as a line and listening resumes at once.
const MAX_DRAFT_MS = 10000;
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'bad-grammar']);

export class LiveTranscriber {
  constructor({ lang = 'en-US', onFinal, onInterim, onState, track = null }) {
    this.lang = lang;
    // Newer Chrome can listen to a microphone track we give it (the shared one, with echo
    // cancellation off); older versions ignore it and open the microphone themselves.
    this.track = track;
    this.onFinal = onFinal;
    this.onInterim = onInterim;
    this.onState = onState;
    this.wanted = false;
    this.rec = null;
    this.interim = '';
    this.failures = 0; // sessions in a row that ended without hearing anything
    this.heardAnything = false;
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

  _giveUp(reason) {
    this.wanted = false;
    try {
      this.rec?.abort();
    } catch {}
    this.onState?.('unavailable', reason);
  }

  _spawn(attempt = 0) {
    const rec = new Recognition();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const startedAt = Date.now();
    let gotResult = false;
    let lastError = '';
    rec.onstart = () => {
      this.forcing = false;
      this.onState?.('on');
    };
    rec.onresult = (e) => {
      if (rec !== this.rec) return;
      gotResult = true;
      this.heardAnything = true;
      this.failures = 0;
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
      } else if (interim.trim() && this.utterStart && Date.now() - this.utterStart > MAX_DRAFT_MS && !this.forcing) {
        this.forcing = true;
        try {
          rec.stop();
        } catch {}
      }
    };
    rec.onerror = (e) => {
      if (rec !== this.rec) return;
      lastError = e.error;
      if (FATAL.has(e.error)) return this._giveUp(e.error);
      if (e.error !== 'no-speech' && e.error !== 'aborted') this.onState?.('error', e.error);
    };
    rec.onend = () => {
      if (rec !== this.rec) return;
      this._commitInterim();
      if (!this.wanted) return this.onState?.('off');
      // Sessions that die quickly without hearing anything mean the speech service isn't working.
      if (!gotResult && Date.now() - startedAt < 3000 && lastError !== 'no-speech') this.failures++;
      else if (gotResult) this.failures = 0;
      if (this.failures >= 4) return this._giveUp(lastError || 'no-response');
      const delay = this.failures ? Math.min(250 * 2 ** this.failures, 3000) : 0;
      if (delay) setTimeout(() => this.wanted && this._spawn(), delay);
      else this._spawn();
    };
    this.rec = rec;
    const track = this.track?.readyState === 'live' ? this.track : null;
    try {
      if (track) rec.start(track);
      else rec.start();
    } catch (err) {
      if (track) {
        // This browser can't use our track: let it open the microphone itself instead.
        this.track = null;
        return setTimeout(() => this.wanted && this._spawn(attempt), 0);
      }
      // The previous session may not have fully released the mic yet: retry quickly.
      if (attempt < 5 && this.wanted) setTimeout(() => this.wanted && this._spawn(attempt + 1), 150);
      else this._giveUp(err?.message || 'could-not-start');
    }
  }
}
