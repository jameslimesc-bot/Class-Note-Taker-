// Panel tabs, resizable panes and layout.
import { getSettings, setSettings } from '../settings.js';
import { $, $$, els } from '../main.js';
import { applyAppearance } from './appearance.js';

// ---------- Panel tabs & layout ----------

// Three tabs: Assistant (chat + study tools), Lecture (recording, transcript, live summary), Sources.
// Older names still work: 'live' opens the live summary inside Lecture, 'review' the study tools.
export const TOP_TAB = { ask: 'ask', review: 'ask', transcript: 'transcript', live: 'transcript', sources: 'sources' };
export function switchTab(tab) {
  if (!TOP_TAB[tab]) tab = 'ask';
  const live = tab === 'live';
  if (live) tab = 'transcript';
  setSettings({ rightTab: tab });
  const top = TOP_TAB[tab];
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === top));
  if (top === 'transcript') $('.tabs [data-tab=transcript]').classList.remove('dot');
  $('#subAssistant').hidden = top !== 'ask';
  $$('#subAssistant button').forEach((b) => b.classList.toggle('active', b.dataset.sub === tab));
  if (getSettings().panelHidden) togglePanel(false);
  $$('.panel .tab').forEach((t) => (t.hidden = t.id !== `tab-${tab}`));
  if (live) {
    $('#liveBox').open = true;
    $('#liveBox').scrollIntoView({ block: 'nearest' });
  }
  if (getSettings().focusMode) toggleFocus(false);
}
export function toggleFocus(force) {
  const on = force === undefined ? !getSettings().focusMode : force;
  setSettings({ focusMode: on });
  els.app.classList.toggle('focus', on);
}
export function toggleTheme() {
  setSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' });
  applyAppearance();
}
export function togglePanel(force) {
  const hidden = force === undefined ? !getSettings().panelHidden : !force;
  setSettings({ panelHidden: hidden });
  applyAppearance();
  if (!hidden && getSettings().focusMode) toggleFocus(false);
}
export function toggleSidebar() {
  if (window.innerWidth < 1100) els.app.classList.toggle('show-sidebar');
  else els.app.classList.toggle('no-sidebar');
}
/**
 * Drag a handle to resize something horizontally. `apply(x)` gets the pointer's x and returns the value to keep;
 * the value is stored under `key` and handed to `apply` again (as a stored value) on the next visit.
 */
export function dragResizer(handle, { apply, restore, reset, key }) {
  try {
    const v = localStorage.getItem(key);
    if (v) restore(v);
  } catch {}
  handle.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('drag');
    document.body.classList.add('resizing');
    let last = null;
    const move = (ev) => (last = apply(ev.clientX));
    const up = () => {
      handle.classList.remove('drag');
      document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      if (last != null) try { localStorage.setItem(key, String(last)); } catch {}
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('lostpointercapture', up, { once: true });
  });
  handle.addEventListener('dblclick', () => {
    reset();
    try { localStorage.removeItem(key); } catch {}
  });
}
export function wireResizers() {
  const root = document.documentElement;
  // The assistant panel on the right.
  dragResizer($('#panelResizer'), {
    key: 'cnt-panel-w',
    apply: (x) => {
      const w = Math.round(Math.min(Math.max(window.innerWidth - x, 260), window.innerWidth * 0.7));
      root.style.setProperty('--panel-w', `${w}px`);
      return `${w}px`;
    },
    restore: (v) => root.style.setProperty('--panel-w', v),
    reset: () => root.style.removeProperty('--panel-w'),
  });
  // The sidebar on the left.
  dragResizer($('#sideResizer'), {
    key: 'cnt-side-w',
    apply: (x) => {
      const w = Math.round(Math.min(Math.max(x - els.app.getBoundingClientRect().left, 190), 440));
      els.app.style.setProperty('--side-user', `${w}px`);
      return `${w}px`;
    },
    restore: (v) => els.app.style.setProperty('--side-user', v),
    reset: () => els.app.style.removeProperty('--side-user'),
  });
  // Split view: your notes on the left, the AI notes on the right.
  const wrap = $('#editorWrap');
  const setSplit = (r) => {
    wrap.style.setProperty('--split-l', `${r}fr`);
    wrap.style.setProperty('--split-r', `${1 - r}fr`);
  };
  dragResizer($('#splitResizer'), {
    key: 'cnt-split',
    apply: (x) => {
      const b = wrap.getBoundingClientRect();
      const r = Math.round(Math.min(Math.max((x - b.left) / b.width, 0.2), 0.8) * 1000) / 1000;
      setSplit(r);
      return r;
    },
    restore: (v) => setSplit(Number(v) || 0.5),
    reset: () => setSplit(0.5),
  });
}
/** Put every pane back to its default size. */
export function resetLayout() {
  for (const k of ['cnt-panel-w', 'cnt-side-w', 'cnt-split', 'cnt-lecture-top']) try { localStorage.removeItem(k); } catch {}
  document.documentElement.style.removeProperty('--panel-w');
  els.app.style.removeProperty('--side-user');
  $('#editorWrap').style.setProperty('--split-l', '1fr');
  $('#editorWrap').style.setProperty('--split-r', '1fr');
  $('#lectureTop').style.maxHeight = '';
}
