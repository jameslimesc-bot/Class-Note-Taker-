// Two-way sync between the hub calendar and the student's main Google Calendar.
// - Hub events (events, exams, deadlines, sign-ups, registration dates) are created, updated and
//   deleted in Google Calendar; changes made to them in Google Calendar come back.
// - Other Google Calendar events are shown in the hub (read-only, with a link to open them).
// - Optionally, class and activity meeting times are added as weekly repeating events until the term ends.
import * as drive from '../drive.js';
import { getSettings } from '../settings.js';
import { store } from '../store.js';
import { logEvent } from '../diag.js';
import { H, ofType, saveCourse, saveItem, forgetItem, atTime, addDays, ymd, startOfDay, term, WEEKDAYS } from './data.js';

const BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

export const gcal = { state: 'off', message: '', helpUrl: '', lastSync: 0, busy: false, ranges: new Set(), needsReconnect: new Set() };
const API = 'https://www.googleapis.com/calendar/v3';

const notify = () => document.dispatchEvent(new CustomEvent('cnt-gcal-state'));
const setState = (state, message = '', helpUrl = '') => {
  gcal.state = state;
  gcal.message = message;
  gcal.helpUrl = helpUrl;
  notify();
};

export const enabled = () => !!getSettings().gcalSync && !!getSettings().googleClientId;

/** Make sure we have a Google sign-in that includes Calendar. Interactive only when `ask` (from a click). */
export async function ensureCalendar({ ask = false } = {}) {
  if (drive.hasScope(drive.CAL_SCOPE)) return true;
  try {
    if (drive.isConnected() && !ask) throw new Error('needs consent');
    await drive.connect({ silent: !ask, consent: ask });
  } catch {
    setState('connect', 'Sign in to Google to sync your calendar.');
    return false;
  }
  if (!drive.hasScope(drive.CAL_SCOPE)) {
    setState('connect', 'Allow Google Calendar access to sync your calendar.');
    return false;
  }
  return true;
}

const req = (path, opts = {}) =>
  drive.googleApi(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

/** A readable message, and the Google Cloud page that fixes it when there is one. */
export function explain(e) {
  const m = e.message || String(e);
  if (/has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(m)) {
    const project = /project[= ](\d+)/.exec(m)?.[1];
    return {
      text: `The Google Calendar API is not switched on in the Google Cloud project${project ? ` (${project})` : ''} that your Client ID belongs to. Click Enable on the page that opens, wait a minute or two, then sync again.`,
      url: `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com${project ? `?project=${project}` : ''}`,
    };
  }
  if (e.status === 403 && /insufficient|scope|permission/i.test(m)) return { text: 'Google Calendar access was not granted. Click the calendar button in the hub and allow calendar access.', url: '' };
  return { text: m, url: '' };
}

// ---------- reading Google events ----------

const toDate = (t, end = false) => (t.dateTime ? new Date(t.dateTime) : end ? atTime(t.date) : atTime(t.date));

// ---------- which calendars to show ----------

/** Calendars the student chose to see: [{ account: 'main' | email, id, name, color, show }]. */
export function shownCalendars() {
  const list = getSettings().gcalCalendars;
  return (list?.length ? list : [{ account: 'main', id: 'primary', name: 'My calendar', show: true }]).filter((c) => c.show);
}

// Tokens for extra accounts (read-only), kept for this browser tab.
const extra = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('cnt-gcal-extra') || '{}');
  } catch {
    return {};
  }
})();
const saveExtra = () => {
  try {
    sessionStorage.setItem('cnt-gcal-extra', JSON.stringify(extra));
  } catch {}
};

/** A token for an extra account. Interactive only when `ask` (from a click). */
async function extraToken(email, { ask = false } = {}) {
  const t = extra[email];
  if (t && Date.now() < t.expiry) return t.token;
  if (!ask) {
    gcal.needsReconnect.add(email);
    return null;
  }
  const r = await drive.requestToken({ scope: drive.CAL_READ_SCOPE, hint: email, prompt: '' });
  extra[email] = { token: r.access_token, expiry: Date.now() + (Number(r.expires_in) - 60) * 1000 };
  saveExtra();
  gcal.needsReconnect.delete(email);
  return r.access_token;
}

async function extraGet(token, url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error?.message || msg;
    } catch {}
    throw Object.assign(new Error(`Google Calendar: ${msg}`), { status: res.status });
  }
  return res.json();
}

/** Every calendar an account can see (its own, shared with it, and subscribed ones). */
export async function listCalendars(account = 'main', { ask = false } = {}) {
  const url = `${API}/users/me/calendarList?minAccessRole=reader&maxResults=250`;
  let r;
  if (account === 'main') {
    if (!(await ensureCalendar({ ask }))) return null;
    r = await drive.googleApi(url);
  } else {
    const t = await extraToken(account, { ask });
    if (!t) return null;
    r = await extraGet(t, url);
  }
  return (r.items || []).map((c) => ({ account, id: c.primary ? 'primary' : c.id, email: c.primary ? c.id : '', name: c.summaryOverride || c.summary || c.id, color: c.backgroundColor || '', primary: !!c.primary }));
}

/** Sign in to another Google account (e.g. a school account) to show its calendars. Needs a click. */
export async function addAccount() {
  const r = await drive.requestToken({ scope: drive.CAL_READ_SCOPE, prompt: 'select_account' });
  const token = r.access_token;
  const cals = await extraGet(token, `${API}/users/me/calendarList?minAccessRole=reader&maxResults=250`);
  const primary = (cals.items || []).find((c) => c.primary);
  const email = primary?.id || `account-${Date.now()}`;
  extra[email] = { token, expiry: Date.now() + (Number(r.expires_in) - 60) * 1000 };
  saveExtra();
  return { email, calendars: (cals.items || []).map((c) => ({ account: email, id: c.id, name: c.summaryOverride || c.summary || c.id, color: c.backgroundColor || '', primary: !!c.primary })) };
}

/** Load Google events for a date range into H.google (cached per month for this session). */
export async function fetchRange(from, to, { force = false } = {}) {
  if (!enabled() || !(await ensureCalendar())) return;
  const months = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d < to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(`${d.getFullYear()}-${d.getMonth()}`);
  if (!force && months.every((m) => gcal.ranges.has(m))) return;
  const [y0, m0] = months[0].split('-').map(Number);
  const [y1, m1] = months.at(-1).split('-').map(Number);
  const tMin = new Date(y0, m0, 1);
  const tMax = new Date(y1, m1 + 1, 1);
  const found = [];
  for (const cal of shownCalendars()) {
    const events = [];
    let pageToken = '';
    let token = null;
    if (cal.account !== 'main') {
      token = await extraToken(cal.account).catch(() => null);
      if (!token) continue; // needs "Reconnect" (a click) after the sign-in expired
    }
    try {
      do {
        const p = new URLSearchParams({ timeMin: tMin.toISOString(), timeMax: tMax.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
        if (pageToken) p.set('pageToken', pageToken);
        const url = `${API}/calendars/${encodeURIComponent(cal.id)}/events?${p}`;
        const r = token ? await extraGet(token, url) : await drive.googleApi(url);
        events.push(...(r.items || []));
        pageToken = r.nextPageToken;
      } while (pageToken && events.length < 2000);
    } catch (e) {
      // One calendar failing (e.g. no longer shared) shouldn't hide the others; the main one reports.
      if (cal.account === 'main' && cal.id === 'primary') throw e;
      logEvent('gcal', 'calendar', cal.name, e.message);
      continue;
    }
    const mine = cal.account === 'main' && cal.id === 'primary';
    for (const ev of events) {
      const priv = ev.extendedProperties?.private || {};
      if (ev.status === 'cancelled') continue;
      if (priv.cntMeeting) continue; // our own timetable: shown from the schedule
      if (priv.cntId) {
        if (mine) pullChange(priv.cntId, ev);
        continue;
      }
      found.push({
        id: `${cal.account}|${cal.id}|${ev.id}`,
        title: ev.summary || '(no title)',
        start: toDate(ev.start),
        end: toDate(ev.end, true),
        allDay: !ev.start.dateTime,
        place: ev.location || '',
        link: ev.htmlLink,
        notes: ev.description || '',
        calendar: cal.name,
        color: cal.color || '',
      });
    }
  }
  // Replace what we had for these months.
  H.google = H.google.filter((g) => g.end <= tMin || g.start >= tMax).concat(found);
  months.forEach((m) => gcal.ranges.add(m));
  notify();
}

/** A hub event that was edited in Google Calendar: take the change unless it was also edited here since. */
function pullChange(id, ev) {
  const item = H.items.find((x) => x.id === id);
  if (!item || item.deleted || !item.gcal) return;
  if (ev.updated === item.gcal.updated) return;
  const changedHere = item.updatedAt > (item.gcal.syncedAt || 0);
  if (changedHere && new Date(ev.updated).getTime() < item.updatedAt) return; // ours is newer: it will be pushed
  const allDay = !ev.start.dateTime;
  const s = toDate(ev.start);
  const e = toDate(ev.end, true);
  item.title = ev.summary || item.title;
  item.place = ev.location || '';
  item.date = ymd(s);
  if (allDay) {
    item.start = item.end = '';
    const last = addDays(e, -1);
    item.endDate = ymd(last) !== item.date ? ymd(last) : '';
  } else {
    item.start = s.toTimeString().slice(0, 5);
    item.end = e.toTimeString().slice(0, 5);
    item.endDate = ymd(e) !== item.date ? ymd(e) : '';
  }
  const desc = (ev.description || '').replace(/\n*—\nAdded from Class Notes\.?\s*$/, '');
  item.notes = desc;
  item.gcal = { id: ev.id, updated: ev.updated, syncedAt: Date.now() };
  item.updatedAt = Date.now() - 1;
  store.put('hub', item);
}

// ---------- writing hub events ----------

function body(item) {
  const allDay = !item.start;
  const start = allDay ? { date: item.date } : { dateTime: atTime(item.date, item.start).toISOString(), timeZone: TZ };
  let end;
  if (allDay) end = { date: ymd(addDays(atTime(item.endDate || item.date), 1)) };
  else {
    const e = item.end ? atTime(item.endDate || item.date, item.end) : new Date(atTime(item.date, item.start).getTime() + 3600000);
    end = { dateTime: e.toISOString(), timeZone: TZ };
  }
  const extra = [item.notes, item.link].filter(Boolean).join('\n\n');
  return {
    summary: item.title || 'Untitled',
    location: item.place || '',
    description: `${extra}${extra ? '\n\n' : ''}—\nAdded from Class Notes`,
    start,
    end,
    extendedProperties: { private: { cntId: item.id, cntKind: item.kind || 'event' } },
  };
}

async function pushEvents() {
  let n = 0;
  for (const item of H.items.filter((x) => x.type === 'event')) {
    if (item.noGoogle && !item.gcal?.id) continue;
    try {
      if (item.deleted || (item.noGoogle && item.gcal?.id)) {
        if (item.gcal?.id) await req(`/events/${item.gcal.id}`, { method: 'DELETE', raw: true }).catch((e) => (e.status === 404 || e.status === 410 ? null : Promise.reject(e)));
        if (item.deleted) await forgetItem(item);
        else {
          delete item.gcal;
          await store.put('hub', item);
        }
        n++;
        continue;
      }
      if (!item.date) continue;
      if (item.gcal?.id && item.updatedAt <= (item.gcal.syncedAt || 0)) continue;
      let r;
      if (item.gcal?.id) {
        r = await req(`/events/${item.gcal.id}`, { method: 'PATCH', body: body(item) }).catch((e) => (e.status === 404 || e.status === 410 ? null : Promise.reject(e)));
      }
      if (!r) r = await req('/events', { method: 'POST', body: body(item) });
      item.gcal = { id: r.id, updated: r.updated, syncedAt: Date.now() };
      await store.put('hub', item);
      n++;
    } catch (e) {
      logEvent('gcal', 'push', item.title, e.message);
      throw e;
    }
  }
  return n;
}

// ---------- the timetable as weekly repeating events ----------

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const meetingSig = (owner, m) => JSON.stringify([owner.name, m.days, m.start, m.end, m.place, m.label, term().start, term().end]);

function meetingBody(owner, m, kind) {
  const t = term();
  // first day on or after the term start (or today) that the meeting happens on
  let d = startOfDay(t.start ? atTime(t.start) : new Date());
  for (let i = 0; i < 7 && !m.days.includes(d.getDay()); i++) d = addDays(d, 1);
  const until = t.end.replace(/-/g, '') + 'T235959Z';
  return {
    summary: owner.name + (m.label ? ` (${m.label})` : ''),
    location: m.place || '',
    description: `${kind === 'class' ? 'Class' : 'Activity'} · ${m.days.map((x) => WEEKDAYS[x]).join(', ')}\n—\nAdded from Class Notes`,
    start: { dateTime: atTime(ymd(d), m.start).toISOString(), timeZone: TZ },
    end: { dateTime: atTime(ymd(d), m.end || m.start).toISOString(), timeZone: TZ },
    recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${m.days.map((x) => BYDAY[x]).join(',')};UNTIL=${until}`],
    extendedProperties: { private: { cntMeeting: m.id } },
  };
}

async function pushTimetable() {
  const t = term();
  // Deleted activities wait here until their weekly events are removed from Google Calendar.
  let n = 0;
  for (const gone of H.items.filter((x) => x.deleted && x.gcalTrash?.length && !x.gcal?.id)) {
    for (const id of gone.gcalTrash) await req(`/events/${id}`, { method: 'DELETE', raw: true }).catch(() => null);
    await forgetItem(gone);
    n++;
  }
  if (!getSettings().gcalTimetable || !t.end) return n;
  const owners = [...H.courses.map((c) => [c, 'class', () => saveCourse(c)]), ...ofType('activity').map((a) => [a, 'activity', () => saveItem(a)])];
  for (const [owner, kind, save] of owners) {
    let changed = false;
    for (const id of owner.gcalTrash || []) {
      await req(`/events/${id}`, { method: 'DELETE', raw: true }).catch(() => null);
      changed = true;
    }
    if (owner.gcalTrash?.length) owner.gcalTrash = [];
    for (const m of owner.meetings || []) {
      if (!m.days?.length || !m.start) continue;
      const sig = meetingSig(owner, m);
      if (m.gcalId && m.gcalSig === sig) continue;
      let r = null;
      if (m.gcalId) r = await req(`/events/${m.gcalId}`, { method: 'PUT', body: meetingBody(owner, m, kind) }).catch(() => null);
      if (!r) r = await req('/events', { method: 'POST', body: meetingBody(owner, m, kind) });
      m.gcalId = r.id;
      m.gcalSig = sig;
      changed = true;
      n++;
    }
    if (changed) await save();
  }
  return n;
}

/** Remove the timetable events this app added (when the student turns the option off). */
export async function removeTimetable() {
  if (!(await ensureCalendar({ ask: true }))) return;
  for (const owner of [...H.courses, ...ofType('activity')]) {
    let changed = false;
    for (const m of owner.meetings || [])
      if (m.gcalId) {
        await req(`/events/${m.gcalId}`, { method: 'DELETE', raw: true }).catch(() => null);
        delete m.gcalId;
        delete m.gcalSig;
        changed = true;
      }
    if (changed) owner.type === 'activity' ? await saveItem(owner) : await saveCourse(owner);
  }
}

// ---------- sync ----------

/** Push hub changes, then refresh the Google events around today. `ask` allows a sign-in pop-up. */
export async function syncCalendar({ ask = false, from, to } = {}) {
  if (!enabled()) return setState('off');
  if (gcal.busy) return;
  if (!(await ensureCalendar({ ask }))) return;
  gcal.busy = true;
  setState('syncing');
  try {
    const pushed = (await pushEvents()) + (await pushTimetable());
    const now = new Date();
    await fetchRange(from || addDays(now, -31), to || addDays(now, 120), { force: true });
    gcal.lastSync = Date.now();
    setState('ok');
    return pushed;
  } catch (e) {
    logEvent('gcal', e.status || '', e.message);
    const x = explain(e);
    setState('error', x.text, x.url);
  } finally {
    gcal.busy = false;
  }
}

let timer = null;
/** Sync a few seconds after the last change. */
export function syncSoon(ms = 3000) {
  if (!enabled()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncCalendar(), ms);
}
