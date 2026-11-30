// On-device live transcription: listens to the microphone, cuts the audio into short pieces at
// natural pauses, and transcribes each piece with Whisper in a background worker.
// Works in any modern browser (Chrome, Edge, Safari, Firefox, Brave, Arc…), keeps audio on the device,
// and runs a few seconds behind the speaker.

const RATE = 16000; // Whisper expects 16 kHz mono
const MIN_S = 3; // shortest piece
const MAX_S = 9; // cut here even without a pause
const SILENCE_RMS = 0.006; // pieces quieter than this are skipped (prevents made-up text on silence)

export const MODELS = {
  tiny: { id: 'onnx-community/whisper-tiny', label: 'Fast (≈40 MB download)' },
  base: { id: 'onnx-community/whisper-base', label: 'Balanced (≈80 MB download)' },
  small: { id: 'onnx-community/whisper-small', label: 'Most accurate (≈250 MB, needs a fast computer)' },
};

// Whisper sometimes "hears" these in silence or noise.
const JUNK = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|\.+|subtitles by.*|♪+)$/i;

let worker = null;
let workerKey = '';
let readyPromise = null;

function getWorker() {
  if (!worker) worker = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
  return worker;
}

export class OnDeviceTranscriber {
  constructor({ lang = 'en-US', model = 'base', onFinal, onInterim, onState, onProgress, stream = null }) {
    this.shared = stream;
    this.language = (lang || 'en').split('-')[0].toLowerCase();
    this.model = MODELS[model] ? model : 'base';
    this.onFinal = onFinal;
    this.onInterim = onInterim;
    this.onState = onState;
    this.onProgress = onProgress;
    this.queue = [];
    this.busy = false;
    this.seq = 0;
  }

  /** Download (first time) and start the model. Resolves with the device used ('webgpu' or 'wasm'). */
  load() {
    const w = getWorker();
    const device = navigator.gpu ? 'webgpu' : 'wasm';
    const key = `${this.model}|${device}`;
    if (readyPromise && workerKey === key) return readyPromise;
    workerKey = key;
    const files = {};
    readyPromise = new Promise((resolve, reject) => {
      const onMsg = ({ data }) => {
        if (data.type === 'progress') {
          files[data.file] = data;
          const all = Object.values(files);
          const loaded = all.reduce((a, f) => a + f.loaded, 0);
          const total = all.reduce((a, f) => a + f.total, 0);
          this.onProgress?.(total ? loaded / total : 0, total);
        } else if (data.type === 'ready') {
          w.removeEventListener('message', onMsg);
          resolve(data.device);
        } else if (data.type === 'error' && data.id === undefined) {
          w.removeEventListener('message', onMsg);
          readyPromise = null;
          reject(new Error(data.message));
        }
      };
      w.addEventListener('message', onMsg);
      w.postMessage({ type: 'load', model: MODELS[this.model].id, device });
    });
    return readyPromise;
  }

  async start() {
    this.wanted = true;
    this.onState?.('loading');
    // Ask for the mic first so recording/transcribing starts right away; the model loads alongside.
    const shared = this.shared?.getAudioTracks().some((t) => t.readyState === 'live');
    this.ownStream = !shared;
    this.stream = shared ? this.shared : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
    this._capture();
    try {
      this.device = await this.load();
    } catch (e) {
      this.stop();
      this.onState?.('unavailable', e.message);
      return;
    }
    if (!this.wanted) return;
    this.onState?.('on', this.device);
    this._pump();
  }

  stop() {
    this.wanted = false;
    this._cut(true); // transcribe the last few seconds too
    this.proc?.disconnect();
    this.src?.disconnect();
    this.ctx?.close().catch(() => {});
    if (this.ownStream) this.stream?.getTracks().forEach((t) => t.stop());
    this.proc = this.src = this.ctx = this.stream = null;
    if (!this.busy && !this.queue.length) this.onInterim?.('');
    this.onState?.('off');
  }

  _capture() {
    this.ctx = new AudioContext();
    this.src = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor is old but works in every browser, including Safari and Firefox.
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
    const ratio = this.ctx.sampleRate / RATE;
    this.buf = [];
    this.bufLen = 0;
    this.bufStart = Date.now();
    this.proc.onaudioprocess = (e) => {
      if (!this.wanted) return;
      const input = e.inputBuffer.getChannelData(0);
      // Downsample to 16 kHz by averaging.
      const outLen = Math.floor(input.length / ratio);
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const a = Math.floor(i * ratio);
        const b = Math.min(input.length, Math.floor((i + 1) * ratio));
        let s = 0;
        for (let j = a; j < b; j++) s += input[j];
        out[i] = s / Math.max(1, b - a);
      }
      if (!this.bufLen) this.bufStart = Date.now() - (input.length / this.ctx.sampleRate) * 1000;
      this.buf.push(out);
      this.bufLen += outLen;
      const secs = this.bufLen / RATE;
      if (secs >= MAX_S) this._cut();
      else if (secs >= MIN_S && rms(out.subarray(Math.max(0, outLen - RATE * 0.25))) < Math.max(SILENCE_RMS, this._avgRms() * 0.35)) this._cut(); // a pause
    };
    this.src.connect(this.proc);
    this.proc.connect(this.ctx.destination); // required for the processor to run (it outputs silence)
  }

  _avgRms() {
    let s = 0;
    let n = 0;
    for (const b of this.buf) for (let i = 0; i < b.length; i += 8) (s += b[i] * b[i]), n++;
    return n ? Math.sqrt(s / n) : 0;
  }

  _cut(final = false) {
    if (!this.bufLen) return;
    const audio = new Float32Array(this.bufLen);
    let o = 0;
    for (const b of this.buf) audio.set(b, o), (o += b.length);
    const startedAt = this.bufStart;
    this.buf = [];
    this.bufLen = 0;
    if (audio.length < RATE * 0.6 || rms(audio) < SILENCE_RMS) return; // silence: skip
    this.queue.push({ audio, startedAt });
    if (!final || this.busy) this.onInterim?.('🎧 …');
    this._pump();
  }

  _pump() {
    if (this.busy || !this.queue.length || !readyPromise || !this.device) return;
    // If the computer is slower than the lecture, merge waiting pieces so it catches up.
    let item = this.queue.shift();
    while (this.queue.length && item.audio.length < RATE * 25) {
      const next = this.queue.shift();
      const merged = new Float32Array(item.audio.length + next.audio.length);
      merged.set(item.audio);
      merged.set(next.audio, item.audio.length);
      item = { audio: merged, startedAt: item.startedAt };
    }
    this.busy = true;
    const id = ++this.seq;
    const w = getWorker();
    const onMsg = ({ data }) => {
      if (data.id !== id) return;
      w.removeEventListener('message', onMsg);
      this.busy = false;
      if (data.type === 'text') {
        const text = data.text.replace(/\s+/g, ' ').trim();
        if (text && !JUNK.test(text)) this.onFinal?.(text, { startedAt: item.startedAt });
      } else if (data.type === 'error') this.onState?.('error', data.message);
      if (!this.queue.length) this.onInterim?.('');
      this._pump();
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'chunk', id, audio: item.audio, language: this.language }, [item.audio.buffer]);
  }
}

function rms(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return a.length ? Math.sqrt(s / a.length) : 0;
}
