// Theme, colours and page layout settings applied to the page.
import { getSettings } from '../settings.js';
import { redrawDiagrams } from '../diagrams.js';
import { icon } from '../icons.js';
import { $, els, ink } from '../main.js';

// ---------- Theme & appearance ----------

export function applyAppearance() {
  const s = getSettings();
  const dark = s.theme === 'dark' || (s.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const was = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (was && was !== document.documentElement.dataset.theme) setTimeout(() => redrawDiagrams(), 0);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#181a21' : '#4f46e5');
  const tb = document.getElementById('themeBtn');
  if (tb) {
    tb.innerHTML = icon(dark ? 'sun' : 'moon');
    tb.title = `${dark ? 'Light' : 'Dark'} mode (Ctrl+Alt+T)`;
  }
  try {
    ink.redraw(); // paper lines and ink colors follow the theme
  } catch {}
  document.documentElement.style.setProperty('--editor-size', `${s.fontSize}px`);
  const fonts = {
    sans: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    serif: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif",
    mono: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  };
  document.documentElement.style.setProperty('--editor-font', fonts[s.editorFont] || fonts.sans);
  document.documentElement.style.setProperty('--page-w', { normal: '760px', wide: '1000px', full: 'none' }[s.pageWidth] || '760px');
  document.documentElement.style.setProperty('--tr-size', `${s.transcriptSize || 13.5}px`);
  // Your colours: the Record button and the accent used for buttons, links and highlights.
  const rs = document.documentElement.style;
  if (s.recColor) rs.setProperty('--live', s.recColor);
  else rs.removeProperty('--live');
  if (s.accentColor) {
    rs.setProperty('--accent', s.accentColor);
    rs.setProperty('--accent-soft', `color-mix(in srgb, ${s.accentColor} ${dark ? 22 : 12}%, transparent)`);
  } else {
    rs.removeProperty('--accent');
    rs.removeProperty('--accent-soft');
  }
  els.app.classList.toggle('focus', !!s.focusMode);
  els.app.classList.toggle('no-panel', !!s.panelHidden);
  $('#panelToggle').classList.toggle('on', !s.panelHidden);
}
