// Syllabus import: Claude reads a syllabus (PDF, Word, text, or a file already in the course) and lists
// the class times, grading weights, exams, due dates and no-class days. The student ticks what to keep,
// and only that is saved.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { S } from '../main.js';
import { readSyllabus } from '../ai.js';
import { extractSections } from '../extract.js';
import { H, loadHub, ofType, saveItem, saveCourse, newMeeting, meetingText, term, ymd, atTime } from './data.js';
import { $, $$, esc, icon, courseOptions } from './ui.js';

const KIND = { exam: 'Exam', deadline: 'Due', event: 'Event', no_class: 'No class' };
const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(atTime(s));
const okTime = (t) => (/^\d{1,2}:\d{2}$/.test(t || '') ? t.padStart(5, '0') : '');
const dayText = (d) => atTime(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: atTime(d).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const base64 = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

let ctl = null;

/** Open the import dialog, optionally for one course. */
export async function syllabusDialog(courseId = S.course?.id) {
  if (!H.loaded) await loadHub();
  if (!H.courses.length) return toast('Add a course first (sidebar → New course).', { error: true });
  openModal(
    `<h2>${icon('file', 18)} Import a syllabus <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="sy-dlg">
      <p class="muted small">Claude reads it and lists the class times, grading weights, exams, due dates and days off. You choose what to add.</p>
      <label class="sy-course">Course <select id="syCourse">${courseOptions(courseId || '', { none: 'Choose a course' })}</select></label>
      <div class="sy-pick" id="syPick">
        <label class="btn primary">${icon('file', 14)} Choose the syllabus<input type="file" id="syFile" accept=".pdf,.docx,.txt,.md,.html,.htm,.rtf" hidden /></label>
        <span id="sySrcBox" hidden><span class="muted small">or one of this course's files</span> <select id="sySrc"></select> <button type="button" id="sySrcGo">Read</button></span>
        <details class="sy-paste"><summary class="small">Paste the text instead</summary><textarea id="syText" rows="6" placeholder="Paste the syllabus here"></textarea><button type="button" id="syPasteGo">Read</button></details>
      </div>
      <div id="syOut"></div>
    </div>
    <div class="modal-foot" id="syFoot"><span class="grow"></span><button type="button" data-close>Cancel</button></div>`,
    { wide: true },
  );
  const course = () => H.courses.find((c) => c.id === $('#syCourse').value);
  const fillSources = async () => {
    const c = course();
    const list = c ? (await store.byCourse('sources', c.id)).filter((s) => s.sections?.length) : [];
    list.sort((a, b) => Number(/syllab/i.test(b.name)) - Number(/syllab/i.test(a.name)) || a.name.localeCompare(b.name));
    $('#sySrcBox').hidden = !list.length;
    $('#sySrc').innerHTML = list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  };
  $('#syCourse').onchange = fillSources;
  fillSources();
  const need = () => {
    if (course()) return true;
    toast('Choose the course first.', { error: true });
    $('#syCourse').focus();
    return false;
  };
  $('#syFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !need()) return;
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      if (f.size > 25e6) return toast('That PDF is over 25 MB. Try a smaller file or paste the text.', { error: true });
      return run({ pdf: await base64(f), fileName: f.name });
    }
    try {
      const secs = await extractSections(await f.arrayBuffer(), { name: f.name, mimeType: f.type });
      const text = secs.map((x) => x.text).join('\n\n');
      if (!text.trim()) return toast('No text found in that file.', { error: true });
      run({ text, fileName: f.name });
    } catch (err) {
      toast(`Couldn't read that file: ${err.message}`, { error: true });
    }
  };
  $('#sySrcGo').onclick = async () => {
    if (!need()) return;
    const src = await store.get('sources', $('#sySrc').value);
    if (!src) return;
    const file = /\.pdf$/i.test(src.name) ? await store.get('files', src.id).catch(() => null) : null;
    if (file?.blob && file.blob.size < 25e6) return run({ pdf: await base64(file.blob), fileName: src.name });
    run({ text: src.sections.map((x) => x.text).join('\n\n'), fileName: src.name });
  };
  $('#syPasteGo').onclick = () => {
    const text = $('#syText').value.trim();
    if (!need()) return;
    if (text.length < 40) return toast('Paste the syllabus text first.', { error: true });
    run({ text, fileName: '' });
  };

  async function run(input) {
    const c = course();
    ctl?.abort();
    ctl = new AbortController();
    const my = ctl;
    $('#syPick').hidden = true;
    $('#syCourse').disabled = true;
    $('#syOut').innerHTML = `<div class="sy-wait"><span class="spinner"></span> Reading ${esc(input.fileName || 'the syllabus')}… <span class="muted small">usually 20–60 seconds</span></div>`;
    $('#syFoot').innerHTML = `<span class="grow"></span><button type="button" id="syStop">Stop</button>`;
    $('#syStop').onclick = () => my.abort();
    try {
      const res = await readSyllabus({ course: c, ...input, today: ymd(new Date()), term: term(), signal: my.signal });
      if (my.signal.aborted || !$('#syOut')) return;
      review(c, res, input.fileName);
    } catch (err) {
      if (!$('#syOut')) return;
      $('#syPick').hidden = false;
      $('#syCourse').disabled = false;
      $('#syOut').innerHTML = err.aborted ? '' : `<p class="warn small">${icon('warn', 13)} ${esc(err.message)}</p>`;
      $('#syFoot').innerHTML = `<span class="grow"></span><button type="button" data-close>Cancel</button>`;
      $('#syFoot [data-close]').onclick = () => closeModal();
    }
  }
}

/** The list of what was found, with a checkbox each. */
function review(course, res, fileName) {
  const items = [];
  const today = ymd(new Date());
  const meetings = (res.meetings || [])
    .map((m) => ({ days: [...new Set((m.days || []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))], start: okTime(m.start), end: okTime(m.end), place: m.place || '', label: m.label || '' }))
    .filter((m) => m.days.length && m.start);
  if (meetings.length) {
    const has = course.meetings?.length;
    items.push({
      group: 'Class times',
      on: !has,
      label: meetings.map((m) => `${m.label ? `${m.label}: ` : ''}${meetingText(m)}`).join(' · '),
      sub: has ? `Replaces your current times (${course.meetings.map(meetingText).join('; ')})` : 'Your schedule, and the right lecture opens when class starts',
      apply: () => (course.meetings = meetings.map((m) => newMeeting(m))),
    });
  }
  const cats = (res.grading || []).filter((g) => g.name && Number(g.weight) > 0);
  if (cats.length) {
    const old = course.grading?.categories || [];
    const total = cats.reduce((a, g) => a + Number(g.weight), 0);
    items.push({
      group: 'Grading',
      on: !old.length,
      label: cats.map((g) => `${g.name} ${+Number(g.weight).toFixed(2)}%`).join(' · '),
      sub: [Math.round(total) !== 100 ? `Adds up to ${+total.toFixed(2)}%` : '', old.length ? 'Replaces your current weights; grades you entered stay, matched by name' : 'For your running grade and "what do I need on the final"'].filter(Boolean).join(' · '),
      warn: Math.round(total) !== 100,
      apply: () => {
        const byName = new Map(old.map((k) => [k.name.trim().toLowerCase(), k]));
        course.grading = { ...(course.grading || {}), categories: cats.map((g) => ({ ...(byName.get(g.name.trim().toLowerCase()) || { id: uid() }), name: g.name.trim(), weight: +Number(g.weight).toFixed(2) })) };
      },
    });
  }
  const t = term();
  if (okDate(res.term?.start) && okDate(res.term?.end) && (!t.start || !t.end) && res.term.end > res.term.start) {
    items.push({ group: 'Term', on: true, label: `Classes ${dayText(res.term.start)} – ${dayText(res.term.end)}`, sub: 'Your class times repeat between these dates', apply: () => setSettings({ term: { ...getSettings().term, start: res.term.start, end: res.term.end } }) });
  }
  const existing = ofType('event').filter((e) => e.courseId === course.id);
  for (const d of res.dates || []) {
    if (!d.title || !okDate(d.date)) continue;
    const past = d.date < today;
    if (d.kind === 'no_class') {
      const dup = course.skipDates?.includes(d.date);
      items.push({ group: 'Dates', on: !dup && !past, kind: 'no_class', date: d.date, label: `No class: ${d.title}`, when: dayText(d.date), sub: dup ? 'Already marked' : past ? 'In the past' : 'Your timetable skips this day', apply: () => (course.skipDates = [...new Set([...(course.skipDates || []), d.date])]) });
      continue;
    }
    const kind = d.kind === 'exam' ? 'exam' : d.kind === 'deadline' ? 'deadline' : 'event';
    const title = d.title.trim();
    const dup = existing.some((e) => e.date === d.date && (e.title || '').trim().toLowerCase() === title.toLowerCase());
    const start = okTime(d.start);
    const end = start && okTime(d.end) > start ? okTime(d.end) : '';
    items.push({
      group: 'Dates',
      on: !dup && !past,
      kind,
      date: d.date,
      label: `${KIND[kind]}: ${title}`,
      when: `${dayText(d.date)}${start ? ` ${start}${end ? `–${end}` : ''}` : ''}`,
      sub: dup ? 'Already in your calendar' : past ? 'In the past' : [d.place, d.notes].filter(Boolean).join(' · '),
      event: { type: 'event', kind, title, date: d.date, start, end, place: d.place || '', notes: [d.notes, fileName ? `From the syllabus (${fileName})` : 'From the syllabus'].filter(Boolean).join('\n'), courseId: course.id, fromSyllabus: true },
    });
  }
  items.sort((a, b) => (a.group === 'Dates' && b.group === 'Dates' ? a.date.localeCompare(b.date) : 0));

  const out = $('#syOut');
  if (!items.length) {
    out.innerHTML = `<p class="muted">Nothing to add was found in it. ${res.caveats ? esc(res.caveats) : 'Is it the syllabus, with a schedule of dates?'}</p>`;
    $('#syFoot').innerHTML = `<span class="grow"></span><button type="button" data-close class="primary">Close</button>`;
    $('#syFoot [data-close]').onclick = () => closeModal();
    return;
  }
  const info = res.course || {};
  const groups = [...new Set(items.map((x) => x.group))];
  out.innerHTML = `
    <div class="sy-found"><b>${esc(course.name)}</b>${[info.code, info.instructor, info.office_hours ? `Office hours: ${info.office_hours}` : ''].filter(Boolean).map((x) => ` · <span class="muted">${esc(x)}</span>`).join('')}</div>
    ${res.caveats ? `<p class="small warn sy-caveat">${icon('warn', 12)} ${esc(res.caveats)}</p>` : ''}
    <div class="sy-list">${groups
      .map(
        (g) => `<div class="sy-group"><div class="sy-gh"><b>${esc(g)}</b>${g === 'Dates' ? ` <span class="muted small">${items.filter((x) => x.group === g).length}</span><span class="grow"></span><button type="button" class="link small" data-all="1">All</button><button type="button" class="link small" data-all="0">None</button>` : ''}</div>
        ${items
          .map((x, i) => (x.group !== g ? '' : `<label class="sy-item ${x.kind || ''}"><input type="checkbox" data-i="${i}" ${x.on ? 'checked' : ''} /><span><b>${esc(x.label)}</b>${x.when ? `<small class="sy-when">${esc(x.when)}</small>` : ''}${x.sub ? `<small class="${x.warn ? 'warn' : 'muted'}">${esc(x.sub)}</small>` : ''}</span></label>`))
          .join('')}</div>`,
      )
      .join('')}</div>`;
  const boxes = $$('input[data-i]', out);
  const btn = () => {
    const n = boxes.filter((b) => b.checked).length;
    $('#syAdd').disabled = !n;
    $('#syAdd').textContent = n ? `Add ${n} selected` : 'Nothing selected';
  };
  $('#syFoot').innerHTML = `<span class="muted small">Nothing is added until you click Add.</span><span class="grow"></span><button type="button" data-close>Cancel</button><button type="button" class="primary" id="syAdd"></button>`;
  $('#syFoot [data-close]').onclick = () => closeModal();
  $$('[data-all]', out).forEach((b) => (b.onclick = () => (boxes.forEach((x) => items[+x.dataset.i].group === 'Dates' && (x.checked = b.dataset.all === '1')), btn())));
  out.onchange = btn;
  btn();
  $('#syAdd').onclick = async () => {
    const pick = boxes.filter((b) => b.checked).map((b) => items[+b.dataset.i]);
    $('#syAdd').disabled = true;
    let events = 0;
    for (const x of pick) {
      if (x.event) {
        await saveItem({ ...x.event });
        events++;
      } else x.apply();
    }
    course.syllabus = { ...(course.syllabus || {}), code: info.code || '', instructor: info.instructor || '', officeHours: info.office_hours || '', place: info.place || '', file: fileName || '', importedAt: Date.now() };
    await saveCourse(course);
    document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: { type: 'syllabus' } }));
    closeModal();
    const parts = [events && `${events} date${events === 1 ? '' : 's'}`, pick.some((x) => x.group === 'Grading') && 'grading weights', pick.some((x) => x.group === 'Class times') && 'class times', pick.some((x) => x.kind === 'no_class') && 'days off', pick.some((x) => x.group === 'Term') && 'term dates'].filter(Boolean);
    toast(`Added ${parts.join(', ')} to ${course.name}.`, { ms: 6000 });
  };
}

