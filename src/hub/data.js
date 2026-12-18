// Student hub data: events, activities, registration plans and grades live in the 'hub' store
// (records with a `type`); class meeting times live on each course (`course.meetings`).
// This module has no UI: it turns all of that into calendar occurrences, to-dos and grade numbers.
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { parseDue } from '../app/deadlines.js';
import { S } from '../main.js';

export const H = {
  items: [], // every hub record
  notes: [], // every lecture, loaded when the hub needs them
  google: [], // Google Calendar events for the loaded range (read-only copies)
  canvas: [], // Canvas due dates and class events from the student's Canvas bridge (read-only copies)
  loaded: false,
};
// Courses are the app's own course objects, so a change made in the hub or in the notes is never lost
// to a stale copy.
Object.defineProperty(H, 'courses', { get: () => S.courses, enumerable: true });

export const DAY = 86400000;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const PALETTE = ['#0a84ff', '#34c759', '#ff9500', '#af52de', '#ff2d55', '#5ac8fa', '#a2845e', '#ffcc00', '#30b0c7', '#5856d6'];

// ---------- dates ----------

const pad = (n) => String(n).padStart(2, '0');
/** Local calendar date as YYYY-MM-DD. */
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Parse YYYY-MM-DD (+ optional HH:MM) as local time. */
export const atTime = (date, time = '00:00') => {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0);
};
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
export const startOfWeek = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7)); // weeks start on Monday
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => d.toLocaleDateString([], opts);
export const minutes = (t) => {
  const [h, m] = (t || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
};
export const daysUntil = (d) => Math.round((startOfDay(d) - startOfDay(new Date())) / DAY);
export function relDay(d) {
  const n = daysUntil(d);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n < 0) return `${-n} days ago`;
  if (n < 7) return fmtDay(d, { weekday: 'long' });
  return fmtDay(d);
}

// ---------- loading & saving ----------

export async function loadHub() {
  const items = await store.all('hub');
  H.items = items.filter((x) => !x.deleted || x.gcal?.id); // tombstones wait for Google to hear about them
  H.courses.forEach((c, i) => (c.color ||= PALETTE[i % PALETTE.length]));
  H.loaded = true;
  return H;
}
export async function loadNotes() {
  H.notes = await store.all('notes');
  return H.notes;
}

export const ofType = (type) => H.items.filter((x) => x.type === type && !x.deleted);
export const byId = (id) => H.items.find((x) => x.id === id);
export const courseById = (id) => H.courses.find((c) => c.id === id);

/** Save a hub record (sets updatedAt, so sync and Google Calendar know it changed). */
export async function saveItem(item) {
  item.id ||= uid();
  item.updatedAt = Date.now();
  await store.put('hub', item);
  const i = H.items.findIndex((x) => x.id === item.id);
  if (i >= 0) H.items[i] = item;
  else H.items.push(item);
  document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: item }));
  return item;
}
/** Delete a hub record. One that is also in Google Calendar stays as a tombstone until it is removed there. */
export async function deleteItem(item) {
  if (item.gcal?.id || item.gcalTrash?.length) {
    item.deleted = true;
    return saveItem(item);
  }
  await store.del('hub', item.id);
  H.items = H.items.filter((x) => x.id !== item.id);
  document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: item }));
}
export async function forgetItem(item) {
  await store.del('hub', item.id);
  H.items = H.items.filter((x) => x.id !== item.id);
}
export async function saveCourse(course) {
  course.updatedAt = Date.now();
  await store.put('courses', course);
  document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: course }));
}

// ---------- the term ----------

export function term() {
  const t = getSettings().term || {};
  return { name: t.name || '', start: t.start || '', end: t.end || '' };
}
/** "Week 5 of 15" for a date inside the term, else ''. */
export function termWeek(d = new Date()) {
  const t = term();
  if (!t.start || !t.end) return '';
  const s = startOfWeek(atTime(t.start));
  const e = atTime(t.end);
  if (d < atTime(t.start) || d > addDays(e, 1)) return '';
  const n = Math.floor((startOfDay(d) - s) / (7 * DAY)) + 1;
  const total = Math.floor((startOfDay(e) - s) / (7 * DAY)) + 1;
  return `Week ${n} of ${total}`;
}
const inTerm = (d) => {
  const t = term();
  if (t.start && d < atTime(t.start)) return false;
  if (t.end && d > addDays(atTime(t.end), 1)) return false;
  return true;
};

// ---------- occurrences: everything that happens at a time, for a date range ----------

/**
 * Every class, activity meeting, event, deadline, to-do and Google Calendar event between from and to.
 * Each: { key, kind, title, start, end, allDay, color, courseId?, activityId?, item?, place?, done? }.
 */
export function occurrences(from, to, { google = true, todos = true, canvas = true } = {}) {
  const out = [];
  const meetingsOf = (owner, kind) => {
    for (const m of owner.meetings || []) {
      for (let d = startOfDay(from); d < to; d = addDays(d, 1)) {
        if (!m.days?.includes(d.getDay()) || !inTerm(d)) continue;
        if (owner.skipDates?.includes(ymd(d))) continue;
        const start = atTime(ymd(d), m.start);
        const end = atTime(ymd(d), m.end || m.start);
        out.push({
          key: `${kind}:${owner.id}:${m.id}:${ymd(d)}`,
          kind,
          title: kind === 'class' ? owner.name : owner.name,
          sub: m.label || (kind === 'class' ? 'Class' : ACTIVITY_KINDS[owner.kind]?.label || 'Activity'),
          start,
          end,
          allDay: false,
          color: owner.color,
          courseId: kind === 'class' ? owner.id : undefined,
          activityId: kind === 'activity' ? owner.id : undefined,
          place: m.place || '',
          meeting: m,
          owner,
        });
      }
    }
  };
  for (const c of H.courses) meetingsOf(c, 'class');
  for (const a of ofType('activity')) meetingsOf(a, 'activity');
  for (const e of ofType('event')) {
    if (!e.date) continue;
    const start = atTime(e.date, e.start || '00:00');
    const end = e.end ? atTime(e.endDate || e.date, e.end) : e.start ? new Date(start.getTime() + 3600000) : addDays(atTime(e.endDate || e.date), 1);
    if (end <= from || start >= to) {
      // a register-by date can still fall in range
    } else {
      out.push({
        key: `event:${e.id}`,
        kind: e.kind || 'event',
        title: e.title || 'Untitled',
        sub: EVENT_KINDS[e.kind]?.label || 'Event',
        start,
        end,
        allDay: !e.start,
        color: (e.courseId && courseById(e.courseId)?.color) || (e.activityId && byId(e.activityId)?.color) || EVENT_KINDS[e.kind]?.color || '#8e8e93',
        courseId: e.courseId,
        activityId: e.activityId,
        place: e.place || '',
        done: !!e.done,
        item: e,
      });
    }
    if (e.registerBy && e.rsvp !== 'registered') {
      const rb = atTime(e.registerBy);
      if (rb >= startOfDay(from) && rb < to)
        out.push({ key: `regby:${e.id}`, kind: 'registerby', title: `Register: ${e.title}`, sub: 'Sign-up deadline', start: rb, end: addDays(rb, 1), allDay: true, color: '#ff9500', item: e });
    }
  }
  for (const a of ofType('activity'))
    for (const t of a.todos || []) {
      if (!t.due || t.done) continue;
      const d = atTime(t.due);
      if (d >= startOfDay(from) && d < to) out.push({ key: `atodo:${a.id}:${t.id}`, kind: 'todo', title: t.text, sub: a.name, start: d, end: addDays(d, 1), allDay: true, color: a.color, activityId: a.id, todo: t, owner: a });
    }
  if (todos)
    for (const t of noteTodos()) {
      if (!t.date || t.done || t.date < startOfDay(from) || t.date >= to) continue;
      out.push({ key: `ntodo:${t.key}`, kind: 'todo', title: t.text, sub: courseById(t.note.courseId)?.name || 'Lecture', start: t.date, end: addDays(t.date, 1), allDay: true, color: courseById(t.note.courseId)?.color, courseId: t.note.courseId, noteTodo: t });
    }
  for (const c of H.courses)
    if (c.examDate) {
      const d = atTime(c.examDate);
      if (d >= startOfDay(from) && d < to && !ofType('event').some((e) => e.kind === 'exam' && e.courseId === c.id && e.date === c.examDate))
        out.push({ key: `cexam:${c.id}`, kind: 'exam', title: `${c.name} exam`, sub: 'Exam', start: d, end: addDays(d, 1), allDay: true, color: c.color, courseId: c.id });
    }
  if (google)
    for (const g of H.google) {
      if (g.end <= from || g.start >= to) continue;
      out.push({ ...g, key: `g:${g.id}:${g.start.getTime()}`, kind: 'google', sub: g.calendar || 'Google Calendar', color: g.color || '#8e8e93' });
    }
  if (canvas) {
    const done = new Set(getSettings().canvasDone || []);
    for (const c of H.canvas) {
      if (c.end <= from || c.start >= to) continue;
      const finished = c.finished || done.has(c.id);
      out.push({ key: `cv:${c.id}`, kind: 'canvas', title: c.title, sub: c.course ? `${c.course} · ${c.sub}` : c.sub, start: c.start, end: c.end, allDay: c.allDay, color: c.color, courseId: c.courseId, done: c.task && finished, url: c.url, canvas: c });
    }
  }
  return out.sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title));
}

export const EVENT_KINDS = {
  event: { label: 'Event', color: '#5ac8fa', icon: 'calendar' },
  exam: { label: 'Exam', color: '#ff3b30', icon: 'award' },
  deadline: { label: 'Deadline', color: '#ff9500', icon: 'deadlines' },
  signup: { label: 'Sign-up event', color: '#af52de', icon: 'ticket' },
  registration: { label: 'Registration date', color: '#ff2d55', icon: 'clipboard' },
  reminder: { label: 'Reminder', color: '#8e8e93', icon: 'bell' },
  study: { label: 'Study block', color: '#34c759', icon: 'study' },
};
export const ACTIVITY_KINDS = {
  club: { label: 'Club' },
  sport: { label: 'Sport' },
  job: { label: 'Job' },
  volunteer: { label: 'Volunteering' },
  other: { label: 'Activity' },
};
export const RSVP = { '': 'Not decided', interested: 'Interested', going: 'Going', registered: 'Registered', not: 'Not going' };

// ---------- to-dos from lecture notes (📌 lines and unchecked boxes), across every course ----------

export function noteTodos() {
  const items = [];
  for (const n of H.notes) {
    const course = courseById(n.courseId);
    const done = new Set(course?.doneTodos || []);
    for (const line of (n.content || '').split('\n')) {
      const pin = line.includes('📌');
      const box = /^\s*[-*+]\s+\[ \]\s+\S/.test(line);
      if (!pin && !box) continue;
      const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\[[\d:]+\]\s*/, '').replace(/📌\s*/, '').trim();
      if (!text) continue;
      const key = `${n.id}:${line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\[[\d:]+\]\s*/, '').trim()}`;
      items.push({ key, text, note: n, date: parseDue(text, n.date), done: done.has(key) });
    }
  }
  return items;
}

/** Everything still to do: lecture to-dos, activity to-dos and deadline/reminder events, soonest first. */
export function allTodos({ days = 7 } = {}) {
  const until = addDays(startOfDay(new Date()), days + 1);
  const out = [];
  for (const t of noteTodos()) if (!t.done) out.push({ key: `n:${t.key}`, text: t.text, date: t.date, where: courseById(t.note.courseId)?.name || '', color: courseById(t.note.courseId)?.color, src: { kind: 'note', t } });
  for (const a of ofType('activity')) for (const t of a.todos || []) if (!t.done) out.push({ key: `a:${a.id}:${t.id}`, text: t.text, date: t.due ? atTime(t.due) : null, where: a.name, color: a.color, src: { kind: 'activity', a, t } });
  const cvDone = new Set(getSettings().canvasDone || []);
  const cvFrom = Date.now() - 14 * DAY;
  for (const c of H.canvas)
    if (c.task && !c.finished && !cvDone.has(c.id) && c.due.getTime() >= cvFrom)
      out.push({ key: `c:${c.id}`, text: c.title, date: c.due, where: c.course || 'Canvas', color: c.color, url: c.url, canvas: c, src: { kind: 'canvas', c } });
  for (const e of ofType('event'))
    if ((e.kind === 'deadline' || e.kind === 'reminder') && !e.done) out.push({ key: `e:${e.id}`, text: e.title, date: e.date ? atTime(e.date, e.start || '23:59') : null, where: courseById(e.courseId)?.name || byId(e.activityId)?.name || EVENT_KINDS[e.kind].label, color: EVENT_KINDS[e.kind].color, src: { kind: 'event', e } });
  return out
    .filter((x) => !x.date || x.date < until)
    .sort((a, b) => (a.date ? a.date.getTime() : Infinity) - (b.date ? b.date.getTime() : Infinity));
}

/** Tick off any kind of to-do. */
export async function completeTodo(src, done = true) {
  if (src.kind === 'note') {
    const course = courseById(src.t.note.courseId);
    if (!course) return;
    const set = new Set(course.doneTodos || []);
    done ? set.add(src.t.key) : set.delete(src.t.key);
    course.doneTodos = [...set];
    await saveCourse(course);
  } else if (src.kind === 'activity') {
    src.t.done = done;
    await saveItem(src.a);
  } else if (src.kind === 'event') {
    src.e.done = done;
    await saveItem(src.e);
  } else if (src.kind === 'canvas') {
    // Only on this device: ticking it off here doesn't submit anything in Canvas.
    const set = new Set(getSettings().canvasDone || []);
    done ? set.add(src.c.id) : set.delete(src.c.id);
    setSettings({ canvasDone: [...set].slice(-500) });
  }
}

// ---------- clashes ----------

const overlap = (a, b) => a.days?.some((d) => b.days?.includes(d)) && minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end);
/** Pairs of weekly meetings that overlap: [{a:{owner,m}, b:{owner,m}}]. */
export function clashes(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].owner !== list[j].owner && overlap(list[i].m, list[j].m)) out.push({ a: list[i], b: list[j] });
  return out;
}
export const meetingText = (m) => `${(m.days || []).map((d) => WEEKDAYS[d]).join(' ')} ${m.start}–${m.end}${m.place ? ` · ${m.place}` : ''}`;

// ---------- grades ----------

const LETTERS = [
  [93, 'A', 4.0], [90, 'A-', 3.7], [87, 'B+', 3.3], [83, 'B', 3.0], [80, 'B-', 2.7], [77, 'C+', 2.3],
  [73, 'C', 2.0], [70, 'C-', 1.7], [67, 'D+', 1.3], [63, 'D', 1.0], [60, 'D-', 0.7], [0, 'F', 0],
];
export const letterFor = (pct) => (pct == null ? '' : LETTERS.find(([min]) => pct >= min)[1]);
export const pointsFor = (letter) => LETTERS.find(([, l]) => l === letter)?.[2] ?? null;
export const LETTER_LIST = LETTERS.map(([, l]) => l);

/**
 * A course's running grade from its graded items. With weighted categories, each category's average
 * counts by its weight (re-scaled over the categories that have grades so far); otherwise total points.
 */
export function courseGrade(course) {
  const grades = ofType('grade').filter((g) => g.courseId === course.id && g.score !== '' && g.score != null && Number(g.outOf) > 0);
  const cats = course.grading?.categories || [];
  if (!grades.length) return { pct: null, letter: course.grading?.final || '', count: 0, byCat: [] };
  let pct;
  const byCat = [];
  if (cats.length && cats.some((c) => Number(c.weight) > 0)) {
    let wsum = 0;
    let acc = 0;
    for (const c of cats) {
      const gs = grades.filter((g) => g.categoryId === c.id);
      if (!gs.length) {
        byCat.push({ cat: c, pct: null, n: 0 });
        continue;
      }
      const p = (gs.reduce((a, g) => a + Number(g.score), 0) / gs.reduce((a, g) => a + Number(g.outOf), 0)) * 100;
      byCat.push({ cat: c, pct: p, n: gs.length });
      wsum += Number(c.weight) || 0;
      acc += p * (Number(c.weight) || 0);
    }
    const loose = grades.filter((g) => !cats.some((c) => c.id === g.categoryId));
    pct = wsum ? acc / wsum : null;
    if (pct == null && loose.length) pct = (loose.reduce((a, g) => a + Number(g.score), 0) / loose.reduce((a, g) => a + Number(g.outOf), 0)) * 100;
  } else {
    pct = (grades.reduce((a, g) => a + Number(g.score), 0) / grades.reduce((a, g) => a + Number(g.outOf), 0)) * 100;
  }
  return { pct, letter: course.grading?.final || letterFor(pct), count: grades.length, byCat };
}

/** Term GPA from courses with credits and a (running or final) letter, and cumulative with any earlier GPA. */
export function gpa() {
  let pts = 0;
  let cr = 0;
  for (const c of H.courses) {
    const credits = Number(c.grading?.credits) || 0;
    if (!credits) continue;
    const p = pointsFor(courseGrade(c).letter);
    if (p == null) continue;
    pts += p * credits;
    cr += credits;
  }
  const s = getSettings();
  const pg = Number(s.priorGpa);
  const pc = Number(s.priorCredits);
  const termGpa = cr ? pts / cr : null;
  const cum = pg >= 0 && pc > 0 ? (pg * pc + pts) / (pc + cr) : termGpa;
  return { term: termGpa, credits: cr, cumulative: s.priorGpa !== '' && pc > 0 ? cum : null };
}

export const newMeeting = (over = {}) => ({ id: uid(), days: [1], start: '09:00', end: '10:00', place: '', label: '', ...over });
