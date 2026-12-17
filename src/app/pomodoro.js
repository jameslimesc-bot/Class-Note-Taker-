// Focus timer.
import { getSettings } from '../settings.js';
import { $ } from '../main.js';
import { fmtClock, toast } from './util.js';

// ---------- Focus timer (Pomodoro) ----------

export const pomo = {
  phase: 'work',
  running: false,
  endAt: 0,
  left: null,
  rounds: 0,
  dur() {
    const s = getSettings();
    return (this.phase === 'work' ? s.pomodoroWork : s.pomodoroBreak) * 60000;
  },
  toggle() {
    if (this.running) {
      this.left = this.endAt - Date.now();
      this.running = false;
    } else {
      this.endAt = Date.now() + (this.left ?? this.dur());
      this.left = null;
      this.running = true;
      if (window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
    }
    this.render();
  },
  reset() {
    Object.assign(this, { running: false, phase: 'work', left: null });
    this.render();
  },
  tick() {
    if (!this.running) return;
    if (Date.now() >= this.endAt) {
      if (this.phase === 'work') this.rounds++;
      this.phase = this.phase === 'work' ? 'break' : 'work';
      this.endAt = Date.now() + this.dur();
      const msg = this.phase === 'break' ? `Focus block ${this.rounds} done. Take a ${getSettings().pomodoroBreak}-minute break.` : 'Break over. Back to it.';
      toast(msg, { ms: 8000 });
      chime();
      try {
        if (document.hidden && window.Notification?.permission === 'granted') new Notification('Class Notes', { body: msg });
      } catch {}
    }
    this.render();
  },
  render() {
    const ms = this.running ? this.endAt - Date.now() : this.left ?? this.dur();
    $('#pomoTime').textContent = fmtClock(ms);
    $('#pomoBtn').classList.toggle('running', this.running);
    $('#pomoBtn').classList.toggle('brk', this.phase === 'break');
    $('#pomoPhase').textContent = this.running || this.left != null ? (this.phase === 'work' ? `focus${this.rounds ? ` · ${this.rounds} done` : ''}` : 'break') : '';
    $('#pomoReset').hidden = !(this.running || this.left != null || this.rounds);
  },
  wire() {
    $('#pomoBtn').onclick = () => this.toggle();
    $('#pomoReset').onclick = () => this.reset();
    setInterval(() => this.tick(), 1000);
    this.render();
  },
};
export function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.4);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.25);
      o.stop(ctx.currentTime + i * 0.25 + 0.45);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {}
}
