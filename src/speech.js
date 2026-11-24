// Live lecture transcription using the browser's speech recognition (Chrome / Edge).
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const speechSupported = !!Recognition;

export class LiveTranscriber {
  constructor({ lang = 'en-US', onFinal, onInterim, onState }) {
    this.lang = lang;
    this.onFinal = onFinal;
    this.onInterim = onInterim;
    this.onState = onState;
    this.wanted = false;
    this.rec = null;
  }

  start() {
    if (!Recognition) throw new Error('Live transcription needs Chrome or Edge.');
    this.wanted = true;
    this._spawn();
  }

  stop() {
    this.wanted = false;
    try {
      this.rec?.stop();
    } catch {}
    this.onState?.('off');
  }

  _spawn() {
    const rec = new Recognition();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onstart = () => this.onState?.('on');
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          if (text) this.onFinal?.(text);
        } else interim += r[0].transcript;
      }
      this.onInterim?.(interim);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.wanted = false;
        this.onState?.('denied');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.onState?.('error', e.error);
      }
    };
    // Recognition ends by itself after silence or ~a minute; restart while the class is running.
    rec.onend = () => {
      this.onInterim?.('');
      if (this.wanted) setTimeout(() => this.wanted && this._spawn(), 250);
      else this.onState?.('off');
    };
    this.rec = rec;
    rec.start();
  }
}
