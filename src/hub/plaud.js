// Lecture Brain: Plaud (or any recorder's) transcripts in a Google Drive folder become lectures in the
// right course, each with the full transcript and Claude's notes (summary, key concepts, readings,
// likely exam topics). Ask Claude then searches them across the semester.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { S } from '../main.js';
import * as drive from '../drive.js';
import { lectureBrain } from '../ai.js';
import { H, loadHub, loadNotes, ymd, minutes } from './data.js';
import { $, $$, esc, icon, courseOptions } from './ui.js';

export const P = { fresh: null, checkedAt: 0, checking: null };
export const plaudFolder = () => getSettings().plaudFolder || null;

// ---------- reading the files ----------

/** When the recording was made, from the file name if it says, else when the file was created. */
export function recordedAt(file) {
  const name = file.name || '';
  let m = name.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?:[ T_-]+(\d{1,2})[:.h_-]?(\d{2}))?/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 12, m[5] ? +m[5] : 0);
    if (!isNaN(d) && +m[2] <= 12 && +m[3] <= 31) return { at: d, hasTime: !!m[4] };
  }
  m = name.match(/\b(\d{1,2})[-/.](\d{1,2})\b(?:[ _]+(\d{1,2})[:.](\d{2}))?/);
  if (m && +m[1] <= 12 && +m[2] <= 31) {
    const now = new Date();
    let d = new Date(now.getFullYear(), +m[1] - 1, +m[2], m[3] ? +m[3] : 12, m[4] ? +m[4] : 0);
    if (d - now > 7 * 864e5) d = new Date(now.getFullYear() - 1, +m[1] - 1, +m[2], d.getHours(), d.getMinutes());
    return { at: d, hasTime: !!m[3] };
  }
  const t = new Date(file.createdTime || file.modifiedTime || Date.now());
  return { at: t, hasTime: true, uploaded: true };
}

const STOP = new Set(['the', 'and', 'for', 'of', 'to', 'in', 'an', 'a', 'on', 'lecture', 'class', 'recording', 'meeting', 'note', 'notes', 'transcript', 'plaud']);
const words = (s) => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
const codeOf = (s) => {
  const m = (s || '').toUpperCase().match(/\b([A-Z]{2,5})[\s-]*(\d{3,4})/);
  return m ? m[1] + m[2] : '';
};

/** The course a recording probably belongs to: by name, then by which class was on (or just ended). */
export function guessCourse(file, when = recordedAt(file)) {
  const code = codeOf(file.name);
  const fw = new Set(words(file.name));
  for (const c of H.courses) {
    if (code && (codeOf(c.name) === code || codeOf(c.syllabus?.code) === code)) return { course: c, why: 'name' };
    const cw = words(c.name);
    if (cw.length && cw.filter((w) => fw.has(w)).length / cw.length >= 0.6) return { course: c, why: 'name' };
  }
  const d = when.at;
  const mins = d.getHours() * 60 + d.getMinutes();
  let best = null;
  for (const c of H.courses)
    for (const m of c.meetings || []) {
      if (!m.days?.includes(d.getDay())) continue;
      const s = minutes(m.start);
      const e = minutes(m.end || m.start);
      // A recording's name time is when it started; an upload time is after class ended.
      const ok = when.uploaded ? mins >= s && mins <= e + 6 * 60 : mins >= s - 30 && mins <= e;
      const dist = when.uploaded ? mins - e : Math.abs(mins - s);
      if (ok && (!best || dist < best.dist)) best = { course: c, dist };
    }
  if (best) return { course: best.course, why: 'time' };
  if (!when.hasTime) {
    const on = H.courses.filter((c) => (c.meetings || []).some((m) => m.days?.includes(d.getDay())));
    if (on.length === 1) return { course: on[0], why: 'day' };
  }
  return { course: null, why: '' };
}

/** Turn a transcript file's text into the app's transcript lines. Keeps "[00:12:05]" / "00:12:05" stamps. */
export function transcriptLines(text, startAt) {
  const base = startAt.getTime();
  const out = [];
  const stamp = /^\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s*/;
  let cur = null;
  const push = () => {
    if (cur && cur.text.trim()) out.push(cur);
    cur = null;
  };
  const secs = (c) => c.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) {
      if (cur && cur.text.length > 300) push();
      continue;
    }
    // "Speaker 1 00:01:02" or "00:01:02 Speaker 1" header lines
    const head = line.match(/^(.{0,40}?)\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s*(.{0,40})$/);
    if (head && line.length < 70 && !/[.?!,]$/.test(line) && `${head[1]} ${head[3]}`.trim().split(/\s+/).filter(Boolean).length <= 4) {
      push();
      const who = (head[1] || head[3] || '').replace(/[:\-–]\s*$/, '').trim();
      cur = { clock: head[2], text: '', who, s: secs(head[2]) };
      continue;
    }
    const m = line.match(stamp);
    if (m) {
      push();
      cur = { clock: m[1], text: line.slice(m[0].length), s: secs(m[1]) };
      continue;
    }
    if (!cur) cur = { clock: '', text: '', s: out.length ? out.at(-1).s + 30 : 0 };
    cur.text += (cur.text ? ' ' : '') + line;
    if (cur.text.length > 900) {
      const prev = cur;
      push();
      cur = { clock: '', text: '', s: prev.s + 60 };
    }
  }
  push();
  return out.map((x, i) => {
    const s = Number.isFinite(x.s) ? x.s : i * 30;
    const at = base + s * 1000 + i; // strictly increasing
    return { at, start: at, clock: x.clock || '', text: `${x.who && !/^speaker\s*\d+$/i.test(x.who) ? `${x.who}: ` : ''}${x.text.trim()}` };
  });
}

/** Markdown for the AI notes page. */
export function brainMarkdown(r) {
  const sec = (title, items) => (items?.length ? `## ${title}\n${items.join('\n')}\n` : '');
  return [
    sec('Summary', (r.summary || []).map((x) => `- ${x}`)),
    sec('Key concepts', (r.key_concepts || []).map((x) => `- **${x.term}**: ${x.explanation}`)),
    sec('Readings and works mentioned', (r.readings || []).map((x) => `- ${x.title}${x.detail ? `: ${x.detail}` : ''}`)),
    sec('Likely exam topics', (r.exam_topics || []).map((x) => `- **${x.topic}**${x.why ? `: ${x.why}` : ''}`)),
    sec('Logistics mentioned', (r.logistics || []).map((x) => `- 📌 ${x}`)),
  ]
    .filter(Boolean)
    .join('\n')
    .trim();
}

// ---------- which files are new ----------

const importedIds = () => new Set(H.notes.filter((n) => n.plaud?.fileId).map((n) => n.plaud.fileId));

/** Readable files in the Plaud folder not imported or skipped yet, newest first. */
export async function newRecordings() {
  const f = plaudFolder();
  if (!f) return [];
  await loadNotes();
  const done = importedIds();
  const skipped = new Set(getSettings().plaudSkipped || []);
  const files = await drive.listFolderFiles(f.id);
  return files
    .filter((x) => !done.has(x.id) && !skipped.has(x.id) && !/\.(m4a|mp3|wav|ogg|webm)$/i.test(x.name))
    .map((x) => ({ ...x, when: recordedAt(x) }))
    .sort((a, b) => b.when.at - a.when.at);
}

/** Count new recordings in the background (only when already signed in to Google), at most every 20 min. */
export function checkPlaud({ force = false } = {}) {
  if (!plaudFolder() || !drive.isConnected()) return Promise.resolve(null);
  if (!force && P.checkedAt && Date.now() - P.checkedAt < 20 * 60000) return Promise.resolve(P.fresh);
  P.checking ||= newRecordings()
    .then((list) => {
      P.fresh = list;
      P.checkedAt = Date.now();
      document.dispatchEvent(new CustomEvent('cnt-plaud-state'));
      return list;
    })
    .catch(() => null)
    .finally(() => (P.checking = null));
  return P.checking;
}

// ---------- choosing the folder ----------

export async function choosePlaudFolder() {
  const { folderPicker } = await import('../app/sources.js');
  folderPicker({
    title: 'Your Plaud transcripts folder',
    action: 'Use this folder',
    onPick: (f) => {
      setSettings({ plaudFolder: { id: f.id, name: f.name } });
      P.checkedAt = 0;
      closeModal();
      toast(`Lecture Brain will read “${f.name}”.`);
      plaudDialog();
    },
  });
}

// ---------- the import dialog ----------

const fmtWhen = (w) => `${w.at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}${w.hasTime && !w.uploaded ? ` ${w.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`;

export async function plaudDialog() {
  if (!H.loaded) await loadHub();
  if (!H.courses.length) return toast('Add a course first (sidebar → New course).', { error: true });
  const f = plaudFolder();
  if (!f) return choosePlaudFolder();
  openModal(
    `<h2>${icon('audio', 18)} Lecture Brain <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="lb-dlg">
      <p class="muted small">New transcripts in <b>${esc(f.name)}</b> <button class="link small" id="lbFolder">change folder</button>. Each becomes a lecture in its course with the full transcript and Claude's notes: summary, key concepts, readings mentioned and likely exam topics.</p>
      <div id="lbList"><div class="sy-wait"><span class="spinner"></span> Looking in your Drive folder…</div></div>
    </div>
    <div class="modal-foot" id="lbFoot"><span class="grow"></span><button type="button" data-close>Close</button></div>`,
    { wide: true },
  );
  $('#lbFolder').onclick = () => (closeModal(), choosePlaudFolder());
  let list;
  try {
    if (!drive.isConnected()) await drive.connect();
    list = await newRecordings();
  } catch (e) {
    $('#lbList').innerHTML = `<p class="warn small">${icon('warn', 13)} ${esc(e.message)}</p>`;
    return;
  }
  P.fresh = list;
  P.checkedAt = Date.now();
  document.dispatchEvent(new CustomEvent('cnt-plaud-state'));
  const box = $('#lbList');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = '<p class="muted">No new transcripts. New ones show up here (and on Today) once Plaud puts them in the folder.</p>';
    return;
  }
  const MAX = 40;
  const rows = list.slice(0, MAX).map((file) => ({ file, guess: guessCourse(file, file.when) }));
  box.innerHTML = `${list.length > MAX ? `<p class="muted small">Showing the newest ${MAX} of ${list.length}. Import these, then open this again for the rest.</p>` : ''}
    <div class="lb-rows">${rows
      .map(
        (r, i) => `<div class="lb-row" data-i="${i}"><input type="checkbox" data-pick ${r.guess.course ? 'checked' : ''} aria-label="Import ${esc(r.file.name)}" />
          <span class="lb-name"><b>${esc(r.file.name)}</b><small class="muted">${esc(fmtWhen(r.file.when))}${r.guess.why === 'time' ? ' · matched by class time' : r.guess.why === 'day' ? ' · only class that day' : ''}</small></span>
          <select data-course aria-label="Course">${courseOptions(r.guess.course?.id || '', { none: 'Which course?' })}</select>
          <button type="button" class="link small" data-skip title="Don't show this file again">Skip</button>
          <span class="lb-state small muted"></span></div>`,
      )
      .join('')}</div>`;
  const count = () => $$('.lb-row', box).filter((r) => $('[data-pick]', r).checked && $('[data-course]', r).value).length;
  const foot = () => {
    const n = count();
    $('#lbFoot').innerHTML = `<span class="muted small">Uses your Anthropic key, about one request per lecture.</span><span class="grow"></span><button type="button" data-close>Close</button><button type="button" class="primary" id="lbGo" ${n ? '' : 'disabled'}>${n ? `Import ${n}` : 'Pick a course for each'}</button>`;
    $('#lbFoot [data-close]').onclick = () => closeModal();
    $('#lbGo').onclick = go;
  };
  box.onchange = (e) => {
    const row = e.target.closest('.lb-row');
    if (e.target.matches('[data-course]') && e.target.value) $('[data-pick]', row).checked = true;
    foot();
  };
  box.onclick = (e) => {
    const b = e.target.closest('[data-skip]');
    if (!b) return;
    const row = b.closest('.lb-row');
    setSettings({ plaudSkipped: [...new Set([...(getSettings().plaudSkipped || []), rows[+row.dataset.i].file.id])].slice(-1000) });
    row.remove();
    P.fresh = (P.fresh || []).filter((x) => x.id !== rows[+row.dataset.i].file.id);
    document.dispatchEvent(new CustomEvent('cnt-plaud-state'));
    foot();
  };
  foot();

  async function go() {
    const todo = $$('.lb-row', box).filter((r) => $('[data-pick]', r).checked && $('[data-course]', r).value);
    $('#lbGo').disabled = true;
    $$('input, select, [data-skip]', box).forEach((x) => (x.disabled = true));
    let ok = 0;
    const made = [];
    for (const row of todo) {
      const { file } = rows[+row.dataset.i];
      const course = H.courses.find((c) => c.id === $('[data-course]', row).value);
      const state = $('.lb-state', row);
      row.classList.add('busy');
      try {
        state.textContent = 'Reading…';
        const text = (await drive.fetchSections(file)).map((s) => s.text).join('\n\n');
        if (!text.trim()) throw new Error('no text in this file');
        state.textContent = 'Writing notes…';
        const r = await lectureBrain({ course, transcript: text, fileName: file.name, date: ymd(file.when.at) });
        const lines = transcriptLines(text, file.when.at);
        const note = {
          id: uid(),
          courseId: course.id,
          title: (r.title || file.name.replace(/\.[a-z0-9]+$/i, '')).slice(0, 120),
          date: ymd(file.when.at),
          content: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          classElapsed: 0,
          classResumedAt: null,
          transcript: lines,
          chat: [],
          focusIds: [],
          reviews: {},
          history: [],
          liveSummaries: [],
          ink: null,
          aiNotes: brainMarkdown(r),
          aiNotesUntil: lines.length ? lines.at(-1).at : Date.now(),
          plaud: { fileId: file.id, name: file.name, link: file.webViewLink || '', importedAt: Date.now() },
        };
        await store.put('notes', note);
        H.notes.push(note);
        if (S.course?.id === course.id) {
          S.notes.unshift(note);
          import('../app/lectures.js').then((m) => (m.sortNotes?.(), m.renderNoteList())).catch(() => {});
        }
        made.push(note);
        ok++;
        row.classList.remove('busy');
        row.classList.add('done');
        state.innerHTML = `${icon('check', 12)} <button type="button" class="link small" data-open="${note.id}" data-c="${course.id}">Open</button>`;
      } catch (e) {
        row.classList.remove('busy');
        row.classList.add('failed');
        state.innerHTML = `<span class="warn">${esc(e.aborted ? 'Stopped' : e.message)}</span>`;
        if (/API key|rejected/i.test(e.message)) break;
      }
    }
    P.fresh = (P.fresh || []).filter((x) => !made.some((n) => n.plaud.fileId === x.id));
    document.dispatchEvent(new CustomEvent('cnt-plaud-state'));
    document.dispatchEvent(new CustomEvent('cnt-library-changed'));
    $$('[data-open]', box).forEach(
      (b) =>
        (b.onclick = async () => {
          closeModal();
          const { openLecture } = await import('./hub.js');
          openLecture(b.dataset.c, b.dataset.open);
        }),
    );
    $('#lbFoot').innerHTML = `<span class="small">${ok} of ${todo.length} imported.</span><span class="grow"></span><button type="button" class="primary" data-close>Done</button>`;
    $('#lbFoot [data-close]').onclick = () => closeModal();
    if (ok) toast(`Imported ${ok} lecture${ok === 1 ? '' : 's'}. Ask Claude can now search ${ok === 1 ? 'it' : 'them'}.`, { ms: 6000 });
  }
}

