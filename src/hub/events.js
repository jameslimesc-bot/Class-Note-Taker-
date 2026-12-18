// Adding and editing events (events, exams, deadlines, sign-ups, registration dates, reminders),
// and what happens when something on the Today page or the calendar is clicked.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { getSettings } from '../settings.js';
import { parseDue } from '../app/deadlines.js';
import { H, EVENT_KINDS, RSVP, saveItem, deleteItem, byId, ymd, ofType, completeTodo, atTime } from './data.js';
import { $, esc, icon, courseOptions } from './ui.js';
import { openLecture, refreshHub } from './hub.js';
import { activityDialog } from './activities.js';

/** Open the event editor. `ev` is an existing event or defaults for a new one. */
export function eventDialog(ev = {}) {
  const isNew = !ev.id;
  const e = { type: 'event', kind: 'event', title: '', date: ymd(new Date()), start: '', end: '', place: '', link: '', notes: '', courseId: '', activityId: '', rsvp: '', registerBy: '', ...ev };
  const gc = getSettings().gcalSync;
  openModal(`<h2>${isNew ? 'New' : 'Edit'} ${esc((EVENT_KINDS[e.kind] || EVENT_KINDS.event).label.toLowerCase())} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="evForm">
      <label>Title<input name="title" required value="${esc(e.title)}" placeholder="e.g. Midterm, Career fair, Lab report due" /></label>
      <div class="row wrap">
        <label>Type<select name="kind">${Object.entries(EVENT_KINDS).map(([k, v]) => `<option value="${k}" ${k === e.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
        <label>Date<input type="date" name="date" required value="${esc(e.date)}" /></label>
        <label>From <small>(empty: all day)</small><input type="time" name="start" value="${esc(e.start)}" /></label>
        <label>To<input type="time" name="end" value="${esc(e.end)}" /></label>
      </div>
      <div class="row wrap">
        <label>Course<select name="courseId">${courseOptions(e.courseId)}</select></label>
        <label>Activity<select name="activityId"><option value="">None</option>${ofType('activity').map((a) => `<option value="${a.id}" ${a.id === e.activityId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label>Place<input name="place" value="${esc(e.place)}" placeholder="Room, building, online" /></label>
      </div>
      <div class="row wrap signup-only">
        <label>Sign-up status<select name="rsvp">${Object.entries(RSVP).map(([k, v]) => `<option value="${k}" ${k === (e.rsvp || '') ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Register by <small>(reminder until you're registered)</small><input type="date" name="registerBy" value="${esc(e.registerBy || '')}" /></label>
      </div>
      <label>Link <small>(sign-up page, Zoom, assignment…)</small><input name="link" type="url" value="${esc(e.link)}" placeholder="https://" /></label>
      <label>Notes<textarea name="notes" rows="3">${esc(e.notes)}</textarea></label>
      <div class="row wrap">
        <label class="check done-only"><input type="checkbox" name="done" ${e.done ? 'checked' : ''}/> Done</label>
        ${gc ? `<label class="check"><input type="checkbox" name="google" ${e.noGoogle ? '' : 'checked'}/> In Google Calendar</label>` : ''}
      </div>
      <div class="modal-foot">${isNew ? '' : `<button type="button" class="danger" id="evDel">Delete</button>`}${e.link ? `<a class="btn" href="${esc(e.link)}" target="_blank" rel="noopener">Open link ↗</a>` : ''}<span class="grow"></span>
        <button type="button" data-close>Cancel</button><button class="primary" type="submit">${isNew ? 'Add' : 'Save'}</button></div>
    </form>`);
  const form = $('#evForm');
  const kindUi = () => {
    const k = form.kind.value;
    form.querySelector('.signup-only').hidden = !['signup', 'event'].includes(k);
    form.querySelector('.done-only').hidden = !['deadline', 'reminder'].includes(k);
  };
  form.kind.onchange = kindUi;
  kindUi();
  form.onsubmit = async (x) => {
    x.preventDefault();
    const f = new FormData(form);
    const item = ev.id ? byId(ev.id) || ev : { ...e };
    Object.assign(item, {
      type: 'event',
      kind: f.get('kind'),
      title: f.get('title').trim(),
      date: f.get('date'),
      start: f.get('start'),
      end: f.get('start') ? f.get('end') : '',
      courseId: f.get('courseId'),
      activityId: f.get('activityId'),
      place: f.get('place').trim(),
      link: f.get('link').trim(),
      notes: f.get('notes').trim(),
      rsvp: f.get('rsvp') || '',
      registerBy: f.get('registerBy') || '',
      done: !!f.get('done'),
    });
    if (gc) item.noGoogle = !f.get('google');
    await saveItem(item);
    closeModal();
    toast(isNew ? `Added: ${item.title}` : 'Saved');
  };
  const del = $('#evDel');
  if (del)
    del.onclick = async () => {
      if (!confirm(`Delete "${e.title}"?${e.gcal?.id ? ' It is also removed from Google Calendar.' : ''}`)) return;
      await deleteItem(byId(ev.id) || ev);
      closeModal();
      toast('Deleted');
    };
}

/**
 * Turn a quick line like "Chem quiz Friday 2pm" or "Career fair Mar 14 10-3" into an event.
 * Returns the event fields (not saved).
 */
export function parseQuick(text) {
  const t = text.trim();
  const date = parseDue(t, ymd(new Date())) || new Date();
  const M = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  const DATE_RES = [
    new RegExp(`\\b(?:on\\s+)?${M}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?\\b`, 'gi'),
    new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}(?:\\s*\\d{4})?\\b`, 'gi'),
    /\b(?:on\s+)?the\s+\d{1,2}(?:st|nd|rd|th)\b/gi,
    /\b(?:on\s+)?(?:20\d\d-\d{1,2}-\d{1,2}|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)\b/g,
    /\b(?:on\s+|this\s+|next\s+)?(?:today|tonight|tomorrow|tmrw|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\b/gi,
  ];
  let rest = t;
  for (const re of DATE_RES) rest = rest.replace(re, ' ');
  // Times: "2pm", "2:30", "10-3", "10am–12", "at 3". Bare numbers only count after "at" or in a range.
  const TIME = /\b(at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?:\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?)?(?![\d/.:])/gi;
  let tm = null;
  for (const m of rest.matchAll(TIME)) {
    if (m[1] || m[3] || m[4] || m[5] || m[7]) {
      if (Number(m[2]) > 23 || (m[5] && Number(m[5]) > 23)) continue;
      tm = m;
      break;
    }
  }
  let start = '';
  let end = '';
  const to24 = (h, m, ap, refAp) => {
    h = Number(h);
    ap = (ap || refAp || '').toLowerCase().replace(/\./g, '');
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (!ap && h < 7) h += 12; // "3" in a student's day almost always means 3 pm
    return `${String(h).padStart(2, '0')}:${m || '00'}`;
  };
  if (tm) {
    // "10-3": the start takes the end's am/pm only when that keeps it before the end.
    start = to24(tm[2], tm[3], tm[4], tm[5] && Number(tm[2]) <= Number(tm[5]) ? tm[7] : '');
    if (tm[5]) end = to24(tm[5], tm[6], tm[7], tm[4]);
    if (end && end <= start) end = '';
    rest = rest.replace(tm[0], ' ');
  }
  const kind = /\b(exam|midterm|final|quiz|test)\b/i.test(t) ? 'exam' : /\b(due|deadline|submit|hand in)\b/i.test(t) ? 'deadline' : /\b(register|registration|sign[- ]?up|rsvp|apply)\b/i.test(t) ? 'signup' : 'event';
  const course = H.courses.find((c) => {
    const words = [c.code, ...c.name.toLowerCase().split(/[\s–—:-]+/)].filter((w) => w && w.length > 2);
    return words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t));
  });
  const title = rest.replace(/\s+(?:at|on|from|by)\s*$/i, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').replace(/[\s,;–-]+$/, '').trim() || t;
  return { type: 'event', kind, title: title[0].toUpperCase() + title.slice(1), date: ymd(date), start, end, courseId: course?.id || '' };
}

/** Click on anything in a list or the calendar. */
export function openOccurrence(o) {
  if (!o) return;
  if (o.kind === 'class') return openLecture(o.courseId);
  if (o.kind === 'activity') return activityDialog(o.owner);
  if (o.kind === 'feed') return import('./discover.js').then((m) => m.feedEventDialog(o.feedEvent));
  if (o.kind === 'google' || o.kind === 'canvas') {
    if (o.link || o.url) window.open(o.link || o.url, '_blank', 'noopener');
    return;
  }
  if (o.kind === 'todo' && o.noteTodo) return openLecture(o.noteTodo.note.courseId, o.noteTodo.note.id);
  if (o.kind === 'todo' && o.owner) return activityDialog(o.owner);
  if (o.item) return eventDialog(o.item);
  if (o.kind === 'exam' && o.courseId) return eventDialog({ kind: 'exam', title: o.title, date: ymd(o.start), courseId: o.courseId });
}

export async function toggleTodo(src, done) {
  await completeTodo(src, done);
  refreshHub();
}

export { atTime };
