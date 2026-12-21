// Schedule: the term, the weekly timetable (classes and activities), and each course's class times.
import { getSettings, setSettings } from '../settings.js';
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { courseDialog } from '../app/lectures.js';
import { H, ofType, WEEKDAYS, PALETTE, minutes, clashes, meetingText, saveCourse, saveItem, term, termWeek } from './data.js';
import { $, $$, esc, icon, meetingsEditor, dot } from './ui.js';
import { openLecture, refreshHub } from './hub.js';
import { activityDialog } from './activities.js';
import { syncCalendar, removeTimetable, enabled as gcalOn } from './gcal.js';

const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** All weekly meetings with their owner (course or activity). */
export function allMeetings() {
  const list = [];
  for (const c of H.courses) for (const m of c.meetings || []) list.push({ owner: c, m, kind: 'class' });
  for (const a of ofType('activity')) for (const m of a.meetings || []) list.push({ owner: a, m, kind: 'activity' });
  return list;
}

/** A Mon–Fri (or –Sun) grid with a block per meeting. */
export function timetableHtml(list, { clashSet = new Set(), compact = false } = {}) {
  const days = ORDER.filter((d) => d >= 1 && d <= 5).concat(ORDER.filter((d) => (d === 6 || d === 0) && list.some((x) => x.m.days.includes(d))));
  let lo = 8 * 60;
  let hi = 18 * 60;
  for (const { m } of list) {
    lo = Math.min(lo, Math.floor(minutes(m.start) / 60) * 60);
    hi = Math.max(hi, Math.ceil(minutes(m.end || m.start) / 60) * 60);
  }
  const pxPerMin = compact ? 0.6 : 0.9;
  const hours = [];
  for (let t = lo; t <= hi; t += 60) hours.push(t);
  const today = new Date().getDay();
  return `<div class="tt" style="--days:${days.length};--h:${(hi - lo) * pxPerMin}px">
    <div class="tt-head"><span></span>${days.map((d) => `<span class="${d === today ? 'today' : ''}">${WEEKDAYS[d]}</span>`).join('')}</div>
    <div class="tt-body">
      <div class="tt-hours">${hours.map((t) => `<span style="top:${(t - lo) * pxPerMin}px">${new Date(2000, 0, 1, t / 60).toLocaleTimeString([], { hour: 'numeric' })}</span>`).join('')}</div>
      ${days
        .map(
          (d) => `<div class="tt-day ${d === today ? 'today' : ''}">${hours.map((t) => `<i style="top:${(t - lo) * pxPerMin}px"></i>`).join('')}${list
            .filter((x) => x.m.days.includes(d))
            .map((x) => {
              const top = (minutes(x.m.start) - lo) * pxPerMin;
              const hgt = Math.max(18, (minutes(x.m.end || x.m.start) - minutes(x.m.start)) * pxPerMin);
              return `<button class="tt-block ${x.kind} ${clashSet.has(x.m.id) ? 'clash' : ''}" style="top:${top}px;height:${hgt}px;--c:${esc(x.owner.color || '#8e8e93')}" data-owner="${x.owner.id}" data-kind="${x.kind}" title="${esc(`${x.owner.name}${x.m.label ? ` (${x.m.label})` : ''} · ${x.m.start}–${x.m.end}${x.m.place ? ` · ${x.m.place}` : ''}`)}"><b>${esc(x.owner.code || x.owner.name)}</b><small>${esc(x.m.start)}${x.m.place ? ` · ${esc(x.m.place)}` : ''}</small></button>`;
            })
            .join('')}</div>`,
        )
        .join('')}
    </div></div>`;
}

export function renderSchedule(box) {
  const t = term();
  const s = getSettings();
  const list = allMeetings();
  const cl = clashes(list);
  const clashSet = new Set(cl.flatMap((x) => [x.a.m.id, x.b.m.id]));
  box.innerHTML = `
    <div class="hub-head"><h2>Schedule</h2><span class="muted">${esc(t.name || '')}${termWeek() ? ` · ${termWeek()}` : ''}</span><span class="grow"></span><button data-syllabus>${icon('file', 14)} Import a syllabus</button></div>
    <div class="hub-card term-card">
      <form id="termForm" class="row wrap">
        <label>Term<input name="name" value="${esc(t.name)}" placeholder="e.g. Spring 2027" /></label>
        <label>Classes start<input type="date" name="start" value="${esc(t.start)}" /></label>
        <label>Classes end<input type="date" name="end" value="${esc(t.end)}" /></label>
        ${gcalOn() ? `<label class="check"><input type="checkbox" name="gcalTimetable" ${s.gcalTimetable ? 'checked' : ''} /> Add my timetable to Google Calendar <small>(weekly until the term ends)</small></label>` : ''}
      </form>
      <p class="muted small">Class times repeat weekly between these dates.</p>
    </div>
    ${cl.length ? `<div class="hub-card warn-card">${icon('warn', 15)} <b>Time clash${cl.length > 1 ? 'es' : ''}:</b> ${cl.map((x) => `${esc(x.a.owner.name)} and ${esc(x.b.owner.name)} (${esc(meetingText(x.a.m))})`).join('; ')}</div>` : ''}
    ${list.length ? `<div class="hub-card">${timetableHtml(list, { clashSet })}</div>` : ''}
    <div class="hub-card"><h3>${icon('book', 15)} Courses</h3>
      <div class="course-times">${H.courses
        .map(
          (c) => `<div class="ct-row">${dot(c.color)}<div class="grow"><b>${esc(c.name)}</b>${c.code ? ` <span class="muted">${esc(c.code)}</span>` : ''}<div class="muted small">${(c.meetings || []).map((m) => esc(`${m.label ? m.label + ': ' : ''}${meetingText(m)}`)).join('<br>') || 'No class times'}</div></div>
            <button data-times="${c.id}">${icon('cal-clock', 14)} ${c.meetings?.length ? 'Edit times' : 'Add times'}</button><button class="icon-btn" data-open="${c.id}" title="Open this course's lectures">${icon('file', 15)}</button></div>`,
        )
        .join('')}</div>
      <div class="card-foot"><button class="link" data-add-course>${icon('plus', 13)} New course</button></div>
    </div>
    <div class="hub-card"><h3>${icon('users', 15)} Activities</h3>
      <div class="course-times">${ofType('activity')
        .map((a) => `<div class="ct-row">${dot(a.color)}<div class="grow"><b>${esc(a.name)}</b><div class="muted small">${(a.meetings || []).map((m) => esc(meetingText(m))).join('<br>') || 'No regular times'}</div></div><button data-act="${a.id}">Edit</button></div>`)
        .join('') || '<p class="muted">Clubs, sports, a job or volunteering: add them in Activities and their times show here.</p>'}</div>
    </div>`;
  box.querySelector('[data-syllabus]').onclick = () => import('./syllabus.js').then((m) => m.syllabusDialog());

  const form = $('#termForm', box);
  form.onchange = async () => {
    const f = new FormData(form);
    const before = getSettings().gcalTimetable;
    const next = { term: { name: f.get('name').trim(), start: f.get('start'), end: f.get('end') } };
    if (gcalOn()) next.gcalTimetable = !!f.get('gcalTimetable');
    if (next.term.start && next.term.end && next.term.end < next.term.start) return toast('The term ends before it starts.', { error: true });
    setSettings(next);
    if (gcalOn() && next.gcalTimetable && !next.term.end) toast('Add the date classes end, so the weekly events in Google Calendar stop at the end of term.', { ms: 7000 });
    if (gcalOn() && before && !next.gcalTimetable && confirm('Remove the weekly class events this app added to your Google Calendar?')) await removeTimetable();
    if (gcalOn()) syncCalendar();
    refreshHub();
  };
  $$('[data-times]', box).forEach((b) => (b.onclick = () => courseTimesDialog(H.courses.find((c) => c.id === b.dataset.times))));
  $$('[data-open]', box).forEach((b) => (b.onclick = () => openLecture(b.dataset.open)));
  $$('[data-act]', box).forEach((b) => (b.onclick = () => activityDialog(ofType('activity').find((a) => a.id === b.dataset.act))));
  $('[data-add-course]', box).onclick = () => courseDialog();
  $$('.tt-block', box).forEach(
    (b) =>
      (b.onclick = () =>
        b.dataset.kind === 'class' ? courseTimesDialog(H.courses.find((c) => c.id === b.dataset.owner)) : activityDialog(ofType('activity').find((a) => a.id === b.dataset.owner))),
  );
}

/** Edit a course's class times, short code and colour. */
export function courseTimesDialog(course) {
  if (!course) return;
  const ed = meetingsEditor(course.meetings || []);
  openModal(`<h2>${esc(course.name)}: class times <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="ctForm">
      <div class="row wrap">
        <label>Short name <small>(shown on the timetable)</small><input name="code" value="${esc(course.code || '')}" placeholder="e.g. BIO 201" /></label>
        <label>Colour<div class="color-pick">${PALETTE.map((c) => `<label><input type="radio" name="color" value="${c}" ${c === course.color ? 'checked' : ''}/><span style="background:${c}"></span></label>`).join('')}</div></label>
      </div>
      <div class="meet-slot"></div>
      <p class="muted small">Tick the days, then the times. Add one row per different time (e.g. lectures Mon/Wed 9:00, lab Fri 14:00).</p>
      <div class="modal-foot"><span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit">Save</button></div>
    </form>`);
  $('.meet-slot').replaceWith(ed.el);
  $('#ctForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    course.code = f.get('code').trim();
    course.color = f.get('color') || course.color;
    const gone = ed.removed().filter((m) => m.gcalId);
    if (gone.length) course.gcalTrash = [...(course.gcalTrash || []), ...gone.map((m) => m.gcalId)];
    course.meetings = ed.read();
    await saveCourse(course);
    closeModal();
    toast('Class times saved');
  };
}

export { saveItem };
