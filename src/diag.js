// Diagnostics: a short log of recent problems you can copy and paste when something goes wrong.
// It never includes your API key, Google Client ID, notes or transcripts.
import { getSettings } from './settings.js';

const LOG = [];
const MAX = 80;
const SECRET = /(sk-ant-[\w-]{6})[\w-]*/g;

function clean(x) {
  let s;
  if (x instanceof Error) s = `${x.name}: ${x.message}${x.stack ? `\n${x.stack.split('\n').slice(1, 4).join('\n')}` : ''}`;
  else if (typeof x === 'string') s = x;
  else {
    try {
      s = JSON.stringify(x);
    } catch {
      s = String(x);
    }
  }
  return String(s).replace(SECRET, '$1…').slice(0, 1200);
}

/** Add a line to the diagnostics log. */
export function logEvent(kind, ...parts) {
  LOG.push({ at: new Date().toISOString().slice(11, 19), kind, text: parts.map(clean).join(' ') });
  if (LOG.length > MAX) LOG.shift();
}

/** Start collecting: uncaught errors, failed promises, console errors and warnings. */
export function startDiagnostics() {
  addEventListener('error', (e) => logEvent('error', e.error || e.message, e.filename ? `(${e.filename.split('/').pop()}:${e.lineno})` : ''));
  addEventListener('unhandledrejection', (e) => logEvent('promise', e.reason));
  for (const level of ['error', 'warn']) {
    const orig = console[level].bind(console);
    console[level] = (...a) => {
      logEvent(level, ...a);
      orig(...a);
    };
  }
}

/** A plain-text report to paste into a message. `extra` adds app state (engine, counts…). */
export async function diagnosticsReport(extra = {}) {
  const s = getSettings();
  const safe = Object.fromEntries(
    Object.entries(s)
      .filter(([k]) => !['anthropicKey', 'googleClientId', 'lastCourseId', 'lastNoteId'].includes(k))
      .map(([k, v]) => [k, typeof v === 'string' && v.length > 60 ? v.slice(0, 60) + '…' : v]),
  );
  let storage = '';
  try {
    const est = await navigator.storage?.estimate?.();
    const kept = await navigator.storage?.persisted?.();
    if (est) storage = `${(est.usage / 1e6).toFixed(1)} MB used of ${(est.quota / 1e6).toFixed(0)} MB · ${kept ? 'kept permanently' : 'NOT protected from browser cleanup'}`;
  } catch {}
  const lines = [
    'Class Note Taker diagnostics',
    `Time: ${new Date().toString()}`,
    `App build: ${import.meta.env?.VITE_BUILD || document.querySelector('script[type=module]')?.src?.split('/').pop() || '?'}`,
    `Browser: ${navigator.userAgent}`,
    `Screen: ${innerWidth}×${innerHeight} @${devicePixelRatio}x · ${navigator.onLine ? 'online' : 'OFFLINE'}`,
    `Storage: ${storage || 'unknown'}`,
    `API key set: ${s.anthropicKey ? 'yes' : 'no'} · Google Drive set up: ${s.googleClientId ? 'yes' : 'no'}`,
    ...Object.entries(extra).map(([k, v]) => `${k}: ${clean(v)}`),
    `Settings: ${JSON.stringify(safe)}`,
    '',
    `Recent problems (${LOG.length}):`,
    ...(LOG.length ? LOG.map((l) => `[${l.at}] ${l.kind}: ${l.text}`) : ['(none)']),
  ];
  return lines.join('\n');
}
