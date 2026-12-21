// The student hub: a full-page view with Today, Schedule, Calendar, Activities, Registration and Grades.
import { wireAsk, askOpen, toggleAsk } from './askhub.js';
import { icon, hydrateIcons } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import { $, $$, S, els } from '../main.js';
import { toast, today } from '../app/util.js';
import { openModal, closeModal } from '../app/modal.js';
import { selectCourse, openNote, newNote, saveNow } from '../app/lectures.js';
import { loadHub, loadNotes, occurrences, addDays, startOfDay } from './data.js';
import { gcal, enabled as gcalEnabled, syncCalendar, syncSoon, ensureCalendar } from './gcal.js';
import { renderToday } from './today.js';
import { renderSchedule } from './schedule.js';
import { renderCalendar } from './calendar.js';
import { renderActivities } from './activities.js';
import { renderRegistration } from './registration.js';
import { renderGrades } from './grades.js';
import { renderEvents } from './discover.js';
import { loadCachedFeeds, refreshFeeds, shownFeeds, seedFeeds } from './feeds.js';
import { canvasOn, loadCachedCanvas, refreshCanvas } from './canvas.js';

export const TABS = [
  ['today', 'Today', 'home', renderToday],
  ['schedule', 'Schedule', 'cal-clock', renderSchedule],
  ['calendar', 'Calendar', 'calendar', renderCalendar],
  ['events', 'Events', 'ticket', renderEvents],
  ['activities', 'Activities', 'users', renderActivities],
  ['registration', 'Registration', 'clipboard', renderRegistration],
  ['grades', 'Grades', 'award', renderGrades],
];

export const hub = { open: false, tab: getSettings().hubTab || 'today' };

export function hubEl() {
  return $('#hub');
}

/** Show the hub (optionally on a tab). */
export async function openHub(tab) {
  if (tab) hub.tab = tab;
  if (S.note) await saveNow().catch(() => {});
  hub.open = true;
  els.app.classList.add('hub-open');
  hubEl().hidden = false;
  $('#homeBtn')?.classList.add('active');
  await Promise.all([loadHub(), loadNotes()]);
  loadCachedCanvas();
  seedFeeds();
  loadCachedFeeds();
  renderHub();
  if (shownFeeds().length) refreshFeeds().then(() => hub.open && refreshHub());
  if (gcalEnabled() && Date.now() - gcal.lastSync > 5 * 60000) syncCalendar();
  if (canvasOn()) refreshCanvas();
  if (getSettings().plaudFolder) import('./plaud.js').then((m) => m.checkPlaud());
}

export function closeHub() {
  if (!hub.open) return;
  hub.open = false;
  els.app.classList.remove('hub-open');
  hubEl().hidden = true;
  $('#homeBtn')?.classList.remove('active');
}

export function setTab(tab) {
  hub.tab = tab;
  setSettings({ hubTab: tab });
  renderHub();
}

export function renderHub() {
  if (!hub.open) return;
  const box = hubEl();
  const tab = TABS.find((t) => t[0] === hub.tab) || TABS[0];
  $$('.hub-tabs button', box).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab[0]));
  renderGcalChip();
  const body = $('#hubBody', box);
  const scroll = body.scrollTop;
  body.innerHTML = '';
  body.dataset.tab = tab[0];
  tab[3](body);
  hydrateIcons(body);
  if (body.dataset.keepScroll) body.scrollTop = scroll;
}

/** Re-render after data changes, keeping the scroll position. */
export function refreshHub() {
  const body = $('#hubBody');
  if (body) body.dataset.keepScroll = '1';
  renderHub();
  if (body) delete body.dataset.keepScroll;
}

function renderGcalChip() {
  const chip = $('#gcalChip');
  if (!chip) return;
  if (!getSettings().googleClientId) {
    chip.hidden = true;
    return;
  }
  chip.hidden = false;
  const st = gcalEnabled() ? gcal.state : 'off';
  const label = { off: 'Google Calendar', connect: 'Connect Google Calendar', syncing: 'Syncing…', ok: 'Google Calendar', error: 'Calendar problem' }[st] || 'Google Calendar';
  chip.className = `gcal-chip ${st}`;
  chip.innerHTML = `${icon(st === 'ok' ? 'cloud-check' : st === 'error' ? 'cloud-alert' : 'calendar', 14)} <span>${label}</span>`;
  chip.title =
    st === 'off'
      ? 'Turn on two-way sync with Google Calendar'
      : st === 'ok'
        ? `Synced with your Google Calendar${gcal.lastSync ? ` at ${new Date(gcal.lastSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}. Click to sync now.`
        : gcal.message || label;
}

async function gcalChipClick() {
  if (!gcalEnabled()) return calendarSetup();
  const r = await syncCalendar({ ask: true });
  if (gcal.state === 'error') gcalError();
  else if (gcal.state === 'ok') toast(r ? `Google Calendar synced (${r} change${r === 1 ? '' : 's'} sent).` : 'Google Calendar is up to date.');
  refreshHub();
}

/** Show a Google Calendar problem, with a button to the page that fixes it. */
export function gcalError() {
  toast(gcal.message, {
    error: true,
    ms: 20000,
    action: gcal.helpUrl ? { label: 'Open Google Cloud', run: () => window.open(gcal.helpUrl, '_blank', 'noopener') } : { label: 'Try again', run: () => syncCalendar({ ask: true }).then(() => (gcal.state === 'error' ? gcalError() : (toast('Google Calendar synced.'), refreshHub()))) },
  });
}

/** Ask to turn on Google Calendar sync (needs the Google sign-in set up for Drive). */
export async function calendarSetup() {
  const s = getSettings();
  if (!s.googleClientId) return toast('Set up Google first: Settings → Google Drive (the same sign-in is used for Google Calendar).', { ms: 9000, action: { label: 'Open Settings', run: () => document.dispatchEvent(new CustomEvent('cnt-open-settings', { detail: 'drive' })) } });
  openModal(`<h2>Sync with Google Calendar <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <ul class="hint-list">
      <li>Your Google Calendar events show in the hub.</li>
      <li>Events, exams, deadlines, sign-ups and registration dates you add here go into your main Google Calendar, and changes you make there come back.</li>
      <li>Optional: your class and activity times as weekly events (Schedule → term dates).</li>
    </ul>
    <p class="hint">Google will ask you to allow calendar access. The Google Calendar API must be enabled in the same Google Cloud project as your Drive sign-in (README → "Google Calendar").</p>
    <div class="modal-foot"><span class="grow"></span><button type="button" data-close>Not now</button><button class="primary" id="gcalGo">${icon('calendar', 15)} Connect Google Calendar</button></div>`);
  $('#gcalGo').onclick = async (e) => {
    e.currentTarget.disabled = true;
    setSettings({ gcalSync: true });
    const ok = await ensureCalendar({ ask: true });
    closeModal();
    if (!ok) return toast('Google Calendar access was not granted. Click the calendar button in the hub to try again.', { error: true, ms: 9000 });
    await syncCalendar();
    if (gcal.state === 'ok') toast('Google Calendar connected.');
    else if (gcal.state === 'error') gcalError();
    refreshHub();
  };
}

// ---------- lectures from the hub ----------

/** Open a course's lecture: the given one, today's, or a new one for today. */
export async function openLecture(courseId, noteId = null, { record = false } = {}) {
  closeHub();
  if (S.course?.id !== courseId) await selectCourse(courseId);
  if (!noteId) {
    const todayNote = S.notes.find((n) => n.date === today());
    noteId = todayNote?.id;
  }
  if (noteId) await openNote(noteId);
  else await newNote();
  if (record && !S.note?.classResumedAt) document.getElementById('classBtn')?.click();
}

/** The class happening now (or starting within 10 minutes), if any. */
export function classNow(at = new Date()) {
  const occ = occurrences(addDays(startOfDay(at), 0), addDays(startOfDay(at), 1), { google: false, todos: false }).filter((o) => o.kind === 'class');
  return occ.find((o) => at >= new Date(o.start.getTime() - 10 * 60000) && at < o.end) || null;
}

// ---------- start-up ----------

export function wireHub() {
  const box = hubEl();
  $('.hub-tabs', box).innerHTML = TABS.map(([k, label, ic]) => `<button data-tab="${k}">${icon(ic, 15)}<span>${label}</span></button>`).join('');
  $('.hub-tabs', box).onclick = (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  };
  $('#hubClose').onclick = () => closeHub();
  wireAsk();
  $('#hubSide').onclick = () => document.getElementById('sidebarToggle')?.click();
  $('#gcalChip').onclick = () => gcalChipClick();
  $('#homeBtn').onclick = () => (hub.open ? closeHub() : openHub());
  // Opening a lecture (from the sidebar, search, …) leaves the hub.
  document.addEventListener('cnt-note-opened', () => closeHub());
  document.addEventListener('cnt-hub-changed', () => {
    syncSoon();
    if (hub.open) refreshHub();
  });
  document.addEventListener('cnt-gcal-connect', () => calendarSetup());
  document.addEventListener('cnt-plaud-state', () => hub.open && hub.tab === 'today' && !document.querySelector('#hubBody input:focus') && refreshHub());
  document.addEventListener('cnt-canvas-connect', () => import('./canvas-ui.js').then((m) => m.canvasDialog()));
  document.addEventListener('cnt-canvas-state', () => hub.open && ['today', 'calendar', 'grades'].includes(hub.tab) && !document.querySelector('#hubBody input:focus') && refreshHub());
  document.addEventListener('cnt-feeds-state', () => hub.open && ['events', 'today', 'calendar'].includes(hub.tab) && !document.querySelector('#hubBody input:focus') && refreshHub());
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !hub.open || els.modal?.open || document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select')) return e.target.blur();
    if (askOpen()) return toggleAsk(false);
    closeHub();
  });
  document.addEventListener('cnt-gcal-off', async () => {
    renderGcalChip();
    if (hub.open) refreshHub();
  });
  document.addEventListener('cnt-gcal-state', () => {
    renderGcalChip();
    if (hub.open && ['today', 'calendar'].includes(hub.tab) && gcal.state === 'ok') refreshHub();
  });
  // Keep the Today page's clock-based parts fresh.
  setInterval(() => hub.open && hub.tab === 'today' && !document.querySelector('#hubBody :focus') && refreshHub(), 60000);
  setInterval(() => gcalEnabled() && hub.open && syncCalendar(), 10 * 60000);
  setInterval(() => canvasOn() && hub.open && refreshCanvas(), 30 * 60000);
}

/** After the app has loaded: open the hub, or offer the class that's on now. */
export async function hubStartup() {
  await loadHub();
  const on = classNow();
  if (on && !S.note?.classResumedAt) {
    toast(`${on.title} is on now${on.place ? ` (${on.place})` : ''}.`, { ms: 15000, action: { label: 'Open lecture', run: () => openLecture(on.courseId) } });
  }
  if (getSettings().hubStart === 'today' && !S.note?.classResumedAt && !S.recorder) await openHub('today');
  if (gcalEnabled()) syncCalendar();
}

