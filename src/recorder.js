// Records lecture audio with MediaRecorder. Audio is saved in segments (one per start/stop),
// each tagged with the class-timer position it started at, so timestamps in your notes and
// transcript lines can jump straight to that moment in the recording.

export const recordingSupported = typeof window !== 'undefined' && !!window.MediaRecorder && !!navigator.mediaDevices?.getUserMedia;

/**
 * One microphone stream shared by the recording and the live transcript.
 * Echo cancellation and noise suppression are off on purpose: echo cancellation removes anything
 * coming out of this computer's own speakers (an online lecture, a video, Zoom), which made the
 * recording and transcript cut in and out; noise suppression also chops out speech over background
 * sound or music. Automatic volume stays on so a quiet lecturer is still loud enough.
 */
export function openMic() {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
}

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return options.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
}

export class AudioRecorder {
  /**
   * onSave(segment) is called every ~20 s while recording and once at the end, with the full
   * recording so far, so a crash or closed tab loses at most a few seconds.
   */
  constructor({ onSave, onLevel }) {
    this.onSave = onSave;
    this.onLevel = onLevel;
    this.rec = null;
  }

  async start(segment, stream) {
    // Use the shared microphone stream when given (it is closed by whoever opened it).
    this.ownStream = !stream || !stream.getAudioTracks().some((t) => t.readyState === 'live');
    this.stream = this.ownStream ? await openMic() : stream;
    const mimeType = pickMime();
    this.rec = new MediaRecorder(this.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
    this.chunks = [];
    this.segment = { ...segment, mime: this.rec.mimeType || mimeType || 'audio/webm', startedAt: Date.now(), duration: 0 };
    this.lastFlush = Date.now();
    this.rec.ondataavailable = (e) => {
      if (e.data?.size) this.chunks.push(e.data);
      if (Date.now() - this.lastFlush > 20000) this.flush();
    };
    this.rec.start(2000);
    this._meter();
    return this.segment;
  }

  flush() {
    if (!this.segment || !this.chunks.length) return;
    this.lastFlush = Date.now();
    this.segment.duration = Date.now() - this.segment.startedAt;
    this.segment.blob = new Blob(this.chunks, { type: this.segment.mime });
    this.onSave?.({ ...this.segment });
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.rec || this.rec.state === 'inactive') return resolve(null);
      this.rec.onstop = () => {
        this.flush();
        if (this.ownStream) this.stream?.getTracks().forEach((t) => t.stop());
        this.audioCtx?.close().catch(() => {});
        this.rec = null;
        resolve(this.segment);
      };
      this.rec.stop();
    });
  }

  // A tiny level meter so you can see the mic is picking up the lecturer.
  _meter() {
    if (!this.onLevel) return;
    try {
      this.audioCtx = new AudioContext();
      const src = this.audioCtx.createMediaStreamSource(this.stream);
      const an = this.audioCtx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        if (!this.rec) return this.onLevel(0);
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += (v - 128) ** 2;
        this.onLevel(Math.min(1, Math.sqrt(sum / buf.length) / 40));
        setTimeout(tick, 120);
      };
      tick();
    } catch {
      /* metering is optional */
    }
  }
}
