// Small shared helpers: toasts, dates, downloads.
import { logEvent } from '../diag.js';
import { els } from '../main.js';

// ---------- Small utilities ----------

export let toastTimer;
/** Short message at the bottom. Pass action: {label, run} for a button such as Undo. Click to dismiss. */
export function toast(msg, { error = false, ms = 3200, action = null } = {}) {
  if (error) logEvent('shown', msg);
  els.toast.innerHTML = '';
  els.toast.append(document.createTextNode(msg));
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.onclick = (e) => {
      e.stopPropagation();
      els.toast.hidden = true;
      action.run();
    };
    els.toast.append(b);
  }
  els.toast.className = 'toast' + (error ? ' error' : '');
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), Math.max(ms, action ? 6000 : 0, msg.length * 55));
}
export const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
};
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  return `${Math.round(hr / 24)} d ago`;
};
export const kChars = (n) => (n > 999999 ? (n / 1e6).toFixed(1) + 'M' : n > 999 ? Math.round(n / 1000) + 'k' : String(n));
export const debounce = (fn, ms) => {
  let t;
  const d = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  d.flush = (...a) => {
    clearTimeout(t);
    fn(...a);
  };
  return d;
};
export function download(name, text, type = 'text/markdown') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const safeName = (s) => (s || 'notes').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
