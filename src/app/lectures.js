// Courses, lectures (open, save, list, move) and the class timer.
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { imageRegistry, imagesUsed } from '../diagrams.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { AI_MODES } from '../ai.js';
import { hasInk } from '../ink.js';
import { $, $$, S, driveAutoSave, els, h, ink, inkDirty, inkSave, scheduleLibSync, scheduleSave } from '../main.js';
import { fmtClock, toast, today } from './util.js';
import { micOn, renderTranscript, stopMic, toggleMic } from './transcript.js';
import { renderChat } from './chat.js';
import { renderReview } from './review.js';
import { renderSources } from './sources.js';
import { closeModal, openModal } from './modal.js';
import { renderDue } from './flashcards.js';
import { TEMPLATES, renderMode, renderSetup, welcome } from './dialogs.js';
import { renderInkBar } from './drawing.js';
import { linkTimestamps, loadAudio, renderRecordings } from './audio.js';
import { aiInline, renderAiNotes, renderAiPlace } from './ainotes.js';
import { renderLive } from './livesummary.js';
import { renderTodoCount } from './deadlines.js';
import { switchTab } from './panels.js';
import { renderCombined } from './combined.js';
import { finishLecture } from './finish.js';

// ---------- Courses ----------

export async function loadCourses() {
  S.courses = (await store.all('courses')).sort((a, b) => a.name.localeCompare(b.name));
}
export function renderCourses() {
  $('.course-row').hidden = !S.courses.length;
  const sel = $('#courseSelect');
  sel.innerHTML = S.courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  if (S.course) sel.value = S.course.id;
}
export async function selectCourse(id) {
  if (S.note) await saveNow();
  stopMic();
  S.course = S.courses.find((c) => c.id === id) || S.courses[0] || null;
  setSettings({ lastCourseId: S.course?.id || null });
  renderCourses();
  if (!S.course) return;
  S.notes = await store.byCourse('notes', S.course.id);
  S.sources = await store.byCourse('sources', S.course.id);
  S.cards = await store.byCourse('cards', S.course.id);
  sortNotes();
  renderNoteList();
  renderDue();
  const last = S.notes.find((n) => n.id === getSettings().lastNoteId) || S.notes[0];
  if (last) await openNote(last.id);
  else await newNote();
  renderSources();
}
export function courseDialog(course) {
  const isNew = !course;
  course = course || { id: uid(), name: '', instructions: '', driveFolders: [], createdAt: Date.now() };
  openModal(`
    <h2>${isNew ? 'New course' : 'Course settings'}</h2>
    <form class="form" id="courseForm">
      <label>Course name<input type="text" name="name" required value="${esc(course.name)}" placeholder="e.g. BIO 201 – Cell Biology" /></label>
      <label>About this course <small>Optional. Helps the assistant: lecturer, textbook, what the exam focuses on, your level…</small>
        <textarea name="instructions" rows="4" placeholder="Prof. Rivera. Textbook: Alberts, Molecular Biology of the Cell. Exams are mostly conceptual. I'm a second-year student.">${esc(course.instructions || '')}</textarea></label>
      <label>Assistant mode for this course <small>Closed: answers only from your course material and notes (good for exams and strict courses). Open: course material first, plus general knowledge${getSettings().webSearch ? ' and web search' : ''}. You can switch any time in the Ask panel.</small>
        <select name="aiMode">${Object.entries(AI_MODES).map(([k, m]) => `<option value="${k}" ${(course.aiMode || getSettings().aiMode) === k ? 'selected' : ''}>${m.label} – ${m.hint}</option>`).join('')}</select></label>
      <div class="row">
        <label style="flex:1">Template for new lectures<select name="template">${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}" ${(course.template || 'blank') === k ? 'selected' : ''}>${t.label}</option>`).join('')}</select></label>
        <label style="flex:1">Exam date <small>(optional, for the study plan)</small><input type="date" name="examDate" value="${esc(course.examDate || '')}" /></label>
      </div>
      <div class="modal-foot">
        ${isNew ? '' : '<button type="button" class="danger" id="delCourse">Delete course</button><span class="grow"></span>'}
        <button type="button" data-close>Cancel</button>
        <button class="primary" type="submit">${isNew ? 'Create course' : 'Save'}</button>
      </div>
    </form>`);
  $('#courseForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    course.name = f.get('name').trim();
    course.instructions = f.get('instructions').trim();
    course.aiMode = f.get('aiMode');
    course.template = f.get('template');
    course.examDate = f.get('examDate');
    await store.put('courses', course);
    closeModal();
    await loadCourses();
    if (isNew) {
      await selectCourse(course.id);
      switchTab('sources');
      toast('Course created. Link a Google Drive folder or upload files in the Sources tab.');
    } else {
      S.course = course;
      renderCourses();
      renderMode();
    }
  };
  const del = $('#delCourse');
  if (del)
    del.onclick = async () => {
      if (!confirm(`Delete "${course.name}" with all its lectures, sources and flashcards? This cannot be undone.\n\nTip: Settings → Export backup first.`)) return;
      for (const kind of ['notes', 'sources', 'cards', 'audio']) for (const x of await store.byCourse(kind, course.id)) await store.del(kind, x.id);
      await store.del('courses', course.id);
      closeModal();
      S.note = null;
      await loadCourses();
      if (!S.courses.length) return welcome();
      await selectCourse(S.courses[0].id);
    };
}
// ---------- Notes ----------


export function renderNoteList() {
  const q = $('#noteSearch').value.trim().toLowerCase();
  const list = $('#noteList');
  const items = S.notes.filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q) || (n.aiNotes || '').toLowerCase().includes(q));
  list.innerHTML = items.length
    ? ''
    : `<li class="note-empty">${q ? 'No lectures match.' : 'No lectures yet. Press <b>＋ New lecture</b>.'}</li>`;
  let lastGroup = '';
  for (const n of items) {
    const group = q ? '' : noteGroup(n);
    if (group && group !== lastGroup) {
      list.appendChild(h(`<li class="note-group">${esc(group)}</li>`));
      lastGroup = group;
    }
    const content = n.id === S.note?.id ? els.editor.value : n.content;
    let snip = '';
    if (q) {
      const text = `${content}\n${n.aiNotes || ''}`;
      const i = text.toLowerCase().indexOf(q);
      if (i >= 0) {
        const s = text.slice(Math.max(0, i - 30), i + q.length + 50).replace(/\n/g, ' ');
        snip = esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (m) => `<mark>${m}</mark>`);
      }
    } else snip = esc(previewLine(content || n.aiNotes || ''));
    const confused = (content.match(/❓/g) || []).length;
    const li = h(`<li class="${S.note?.id === n.id ? 'active' : ''}" data-id="${n.id}">
      <span class="t">${n.pinned && q ? `<span class="pin" title="Pinned">${icon('pin', 12)}</span>` : ''}${esc(n.title || 'Untitled lecture')}</span>
      ${snip ? `<span class="snip">${snip}</span>` : ''}
      <span class="d"><span>${esc(shortDate(n.date))}</span>${confused ? `<span title="Open questions">${icon('question', 12)}${confused}</span>` : ''}${n.hasAudio ? `<span title="Has recording">${icon('audio', 12)}</span>` : n.transcript?.length ? `<span title="Has transcript">${icon('mic', 12)}</span>` : ''}${hasInk(n.ink) ? `<span title="Has handwritten page">${icon('pencil', 12)}</span>` : ''}${n.aiNotes?.trim() ? `<span title="Has AI notes">${icon('sparkles', 12)}</span>` : ''}</span>
      <button class="note-more icon-btn" title="Pin, rename, duplicate, move, delete">⋯</button>
    </li>`);
    li.onclick = (e) => {
      if (e.target.closest('.note-more')) return noteMenu(n, e.target.closest('.note-more'));
      if (e.target.closest('input')) return;
      openNote(n.id);
    };
    li.oncontextmenu = (e) => {
      e.preventDefault();
      noteMenu(n, li.querySelector('.note-more'));
    };
    list.appendChild(li);
  }
  renderTodoCount();
  renderSetup();
}
export function previewLine(text) {
  text = text.replace(/```mermaid[\s\S]*?(```|$)/g, '\n').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  for (const raw of text.split('\n')) {
    const l = raw
      .replace(/^\s*(#+|[-*+]|\d+[.)]|>)\s*/, '')
      .replace(/^\[[ xX]\]\s*/, '')
      .replace(/^\[[\d:]+\]\s*/, '')
      .replace(/[*_`$]/g, '')
      .trim();
    if (l.length > 2) return l.slice(0, 90);
  }
  return '';
}
export function shortDate(d) {
  if (!d) return '';
  const date = new Date(`${d}T12:00:00`);
  if (isNaN(date)) return d;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
export function noteGroup(n) {
  if (n.pinned) return 'Pinned';
  if (!n.date) return 'No date';
  const d = new Date(`${n.date}T12:00:00`);
  const now = new Date();
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  if (d >= startOfWeek) return 'This week';
  if (d >= new Date(startOfWeek.getTime() - 7 * 86400000)) return 'Last week';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
export function sortNotes() {
  S.notes.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
}
/** Small menu for one lecture in the sidebar. */
export function noteMenu(n, anchor) {
  $('#noteMenu')?.remove();
  const others = S.courses.filter((c) => c.id !== n.courseId);
  const menu = h(`<div id="noteMenu" class="menu floating">
    <button data-a="pin">${icon('pin')} ${n.pinned ? 'Unpin' : 'Pin to top'}</button>
    <button data-a="rename">${icon('pencil')} Rename</button>
    <button data-a="dup">${icon('copy')} Duplicate</button>
    ${others.length ? `<div class="menu-label">Move to course</div>${others.map((c) => `<button data-move="${c.id}">${icon('folder')} ${esc(c.name)}</button>`).join('')}` : ''}
    <hr /><button data-a="del" class="danger">${icon('trash')} Delete</button></div>`);
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, window.innerWidth - 240)}px`;
  menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 10)}px`;
  const close = () => menu.remove();
  setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
  menu.onclick = async (e) => {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (!b) return;
    close();
    if (n.id === S.note?.id) await saveNow();
    if (b.dataset.move) return moveLecture(n, b.dataset.move);
    const a = b.dataset.a;
    if (a === 'pin') {
      n.pinned = !n.pinned;
      await store.put('notes', n);
      sortNotes();
      renderNoteList();
    } else if (a === 'rename') renameInline(n);
    else if (a === 'dup') duplicateLecture(n);
    else if (a === 'del') deleteLecture(n);
  };
}
export function renameInline(n) {
  const li = $(`#noteList li[data-id="${n.id}"]`);
  if (!li) return;
  const t = $('.t', li);
  t.innerHTML = `<input type="text" class="rename" value="${esc(n.title)}" />`;
  const input = $('input', t);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save && input.value.trim()) {
      n.title = input.value.trim();
      if (n.id === S.note?.id) els.title.value = n.title;
      n.updatedAt = Date.now();
      await store.put('notes', n);
    }
    renderNoteList();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  };
  input.onblur = () => finish(true);
}
export async function duplicateLecture(n, over = null) {
  const copy = {
    ...structuredClone(n),
    id: uid(),
    title: `${n.title} (copy)`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pinned: false,
    chat: [],
    transcript: [],
    hasAudio: false,
    liveSummaries: [],
    reviews: {},
    history: [],
    classElapsed: 0,
    classResumedAt: null,
    driveFileId: null,
    driveLink: null,
    ...(over ? { ...over, html: null, htmlMd: '' } : {}),
  };
  await store.put('notes', copy);
  S.notes.push(copy);
  sortNotes();
  await openNote(copy.id);
  toast(over ? 'Saved as a new lecture. The original is unchanged.' : 'Duplicated (without the recording, transcript and chat)');
  return copy;
}
export async function moveLecture(n, courseId) {
  const course = S.courses.find((c) => c.id === courseId);
  if (!course) return;
  if (n.id === S.note?.id) stopMic();
  n.courseId = courseId;
  n.focusIds = []; // sources belong to the old course
  await store.put('notes', n);
  for (const a of await store.byNote('audio', n.id)) await store.put('audio', { ...a, courseId });
  S.notes = S.notes.filter((x) => x.id !== n.id);
  toast(`Moved "${n.title}" to ${course.name}`, { action: { label: 'Open it', run: async () => (await selectCourse(courseId), openNote(n.id)) } });
  if (S.note?.id === n.id) {
    S.note = null;
    if (S.notes.length) await openNote(S.notes[0].id);
    else await newNote();
  } else renderNoteList();
}
/** Delete with a few seconds to undo; the recording is only erased once the undo window has passed. */
export async function deleteLecture(n) {
  if (n.id === S.note?.id) {
    stopMic();
    await saveNow();
  }
  const snapshot = structuredClone(n);
  await store.del('notes', n.id);
  S.notes = S.notes.filter((x) => x.id !== n.id);
  let undone = false;
  const eraseAudio = setTimeout(async () => {
    if (!undone) for (const a of await store.byNote('audio', n.id)) await store.del('audio', a.id);
  }, 12000);
  if (S.note?.id === n.id) {
    S.note = null;
    if (S.notes.length) await openNote(S.notes[0].id);
    else await newNote();
  } else renderNoteList();
  toast(`Deleted "${n.title}"`, {
    ms: 10000,
    action: {
      label: 'Undo',
      run: async () => {
        undone = true;
        clearTimeout(eraseAudio);
        await store.put('notes', snapshot);
        S.notes.push(snapshot);
        sortNotes();
        await openNote(snapshot.id);
        toast('Restored');
      },
    },
  });
}
export async function newNote() {
  if (!S.course) return;
  if (S.note) await saveNow();
  const count = S.notes.length + 1;
  const note = {
    id: uid(),
    courseId: S.course.id,
    title: `Lecture ${count}`,
    date: today(),
    content: TEMPLATES[S.course.template || 'blank']?.text || '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    classElapsed: 0,
    classResumedAt: null,
    transcript: [],
    chat: [],
    focusIds: [],
    reviews: {},
    history: [],
    liveSummaries: [],
    ink: null,
    aiNotes: '',
    aiNotesUntil: 0,
  };
  await store.put('notes', note);
  S.notes.unshift(note);
  sortNotes();
  await openNote(note.id);
  els.title.select();
  els.title.focus();
}
export async function openNote(id, { skipSave = false } = {}) {
  if (inkDirty && !skipSave) inkSave.flush();
  // Always save first: re-opening the current lecture must never reload an older copy.
  // (skipSave: the stored copy was just updated from Google Drive and is the newer one.)
  if (S.note && !skipSave) {
    rememberPos();
    await saveNow();
  }
  stopMic();
  const n = S.notes.find((x) => x.id === id);
  if (!n) return;
  S.note = n;
  n.transcript ||= [];
  n.chat ||= [];
  n.focusIds ||= [];
  n.reviews ||= {};
  n.history ||= [];
  n.liveSummaries ||= [];
  // A class left "running" from a previous session is paused at the last save.
  if (n.classResumedAt) {
    n.classElapsed += Math.max(0, (n.updatedAt || Date.now()) - n.classResumedAt);
    n.classResumedAt = null;
  }
  setSettings({ lastNoteId: id });
  els.title.value = n.title;
  els.date.value = n.date || '';
  for (const [id, src] of Object.entries(n.images || {})) imageRegistry.set(id, src);
  els.editor.load({ html: n.html && n.htmlMd === n.content ? n.html : null, md: n.content });
  if (n.aiPending?.trim()) {
    // AI notes written while this lecture wasn't open.
    els.editor.insertAiNotes(n.aiPending);
    n.aiPending = '';
  }
  renderNoteList();
  renderPreview();
  renderChat();
  renderTranscript();
  renderReview();
  renderSources();
  renderTimer();
  updateCounts();
  renderMode();
  renderLive();
  renderAiNotes();
  ink.load(n.ink ? structuredClone(n.ink) : null);
  renderInkBar();
  S.sketchCache = { key: null, url: null };
  S.audio = [];
  renderRecordings();
  loadAudio(n);
  if (window.innerWidth < 1100) els.app.classList.remove('show-sidebar');
  restorePos(n);
  if (!['preview', 'draw'].includes(getSettings().viewMode)) els.editor.focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent('cnt-note-opened', { detail: n }));
}
export async function saveNow() {
  const n = S.note;
  if (!n) return;
  const content = els.editor.value;
  const html = els.editor.html;
  const changed = content !== n.content || html !== n.html || els.title.value !== n.title || els.date.value !== n.date;
  if (!changed && $('#saveState').textContent === 'Saved') return;
  if (content !== n.content && Date.now() - S.lastSnapshotAt > 10 * 60000 && n.content.trim()) {
    n.history.push({ at: Date.now(), content: n.content, html: n.html });
    if (n.history.length > 20) n.history.shift();
    S.lastSnapshotAt = Date.now();
  }
  n.content = content;
  n.html = html; // full formatting (fonts, colours, alignment…)
  n.htmlMd = content; // the Markdown this HTML corresponds to
  n.images = imagesUsed(content); // pictures in the note (the Markdown refers to them as img:<id>)
  n.title = els.title.value.trim() || 'Untitled lecture';
  n.date = els.date.value;
  n.updatedAt = Date.now();
  await store.put('notes', n);
  $('#saveState').textContent = 'Saved';
  renderNoteList();
  if (getSettings().driveAutoSave && n.driveFileId) driveAutoSave();
  scheduleLibSync();
}
export const persistNote = () => S.note && store.put('notes', S.note);
export function onEdit() {
  $('#saveState').textContent = 'Editing…';
  scheduleSave();
  updateCounts();
}
export function updateCounts() {
  const words = (els.editor.value.match(/\S+/g) || []).length;
  $('#wordCount').textContent = `${words} words${words > 250 ? ` · ${Math.max(1, Math.round(words / 230))} min read` : ''}`;
  const n = S.note;
  if (!n) return;
  const rec = (S.audio || []).reduce((a, x) => a + (x.duration || 0), 0);
  const bits = [S.course?.name];
  if (rec) bits.push(`${fmtClock(rec)} recorded`);
  else if (n.transcript?.length) bits.push('Transcript');
  if (n.driveLink) bits.push('In Drive');
  $('#noteMeta').textContent = bits.filter(Boolean).join(' · ');
}
// Where you were in each lecture (cursor and scroll), so switching back puts you in the same place.
export const POS_KEY = 'cnt-pos';
export function rememberPos() {
  if (!S.note) return;
  try {
    const all = JSON.parse(localStorage.getItem(POS_KEY) || '{}');
    const sel = els.editor.getSelection();
    all[S.note.id] = { s: sel.from, e: sel.to, top: els.editor.scrollTop, at: Date.now() };
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(100)) delete all[k];
    localStorage.setItem(POS_KEY, JSON.stringify(all));
  } catch {}
}
export function restorePos(n) {
  let p = null;
  try {
    p = JSON.parse(localStorage.getItem(POS_KEY) || '{}')[n.id];
  } catch {}
  if (p) {
    els.editor.setSelection({ from: p.s, to: p.e });
    requestAnimationFrame(() => (els.editor.scrollTop = p.top));
  } else {
    // First time: the cursor is at the end, ready to keep writing.
    requestAnimationFrame(() => (els.editor.scrollTop = els.editor.scrollHeight));
  }
}
export let previewRaf;
export function renderPreviewSoon() {
  cancelAnimationFrame(previewRaf);
  previewRaf = requestAnimationFrame(renderPreview);
}
export function renderPreview() {
  els.preview.innerHTML = renderMarkdown(els.editor.value || '*Nothing here yet.*');
  if (S.audio.length) linkTimestamps(els.preview);
  // Make checkboxes in the preview toggle the source text.
  $$('input[type=checkbox]', els.preview).forEach((cb, i) => {
    cb.disabled = false;
    cb.onclick = () => {
      let k = -1;
      els.editor.value = els.editor.value.replace(/^(\s*[-*+]\s+)\[([ xX])\]/gm, (m, p, c) => {
        k++;
        return k === i ? `${p}[${c === ' ' ? 'x' : ' '}]` : m;
      });
      onEdit();
    };
  });
}
export function setView(mode) {
  if (mode === 'split' || mode === 'preview') mode = 'edit'; // older views: the editor is formatted now
  if (mode === 'ai' && aiInline()) {
    // Split view: from now on the AI writes in its own pane instead of into your page.
    setSettings({ aiNotesPlace: 'separate' });
    toast('Split view: the AI now writes its notes in the right-hand pane, and your page stays yours.', { ms: 5000 });
  }
  setSettings({ viewMode: mode });
  els.editorWrap.className = `editor-wrap ${mode}`;
  $$('.note-head .seg button').forEach((b) => b.classList.toggle('active', b.dataset.view === mode));
  $('#toolbar').hidden = mode === 'draw' || mode === 'combined';
  $('#tableBar').hidden = true;
  els.editorWrap.classList.toggle('ai-only', mode === 'ai' && !!getSettings().aiOnly);
  renderAiPlace();
  if (mode === 'ai') {
    $('.note-head [data-view=ai]').classList.remove('dot');
    // AI notes written into your own page earlier move to the right-hand pane, so Split shows mine | AI.
    if (S.note && els.editor.hasAiBlocks) $('#aiMoveIn').click();
    renderAiNotes();
  }
  if (mode === 'combined') {
    renderCombined({ auto: true });
    return;
  }
  if (mode === 'draw') {
    ink.layout();
    return;
  }
  if (!(mode === 'ai' && getSettings().aiOnly)) els.editor.focus({ preventScroll: true });
}
// ---------- Class timer ----------

export const elapsed = () => {
  const n = S.note;
  if (!n) return 0;
  return n.classElapsed + (n.classResumedAt ? Date.now() - n.classResumedAt : 0);
};
export const classStarted = () => S.note && (S.note.classResumedAt || S.note.classElapsed > 0);
export function getTimestamp() {
  if (classStarted()) return `[${fmtClock(elapsed())}]`;
  const d = new Date();
  return `[${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}]`;
}
export function toggleClass(force) {
  const n = S.note;
  if (!n) return;
  const running = !!n.classResumedAt;
  const start = force === undefined ? !running : force;
  if (start && !running) {
    n.classResumedAt = Date.now();
    if (!n.classElapsed && !els.editor.value.trim()) {
      // Fresh lecture: date it today.
      n.date = today();
      els.date.value = n.date;
    }
    // One button for class: the timer, the recording and the live transcript start together.
    if (getSettings().recordWithClass && !micOn()) toggleMic();
  } else if (!start && running) {
    n.classElapsed += Date.now() - n.classResumedAt;
    n.classResumedAt = null;
    stopMic();
    if (n.classElapsed > 15 * 60000 && !n.finishedAt && !S.finishAbort)
      setTimeout(() => toast('Class over? Wrap it up in one step.', { ms: 9000, action: { label: 'Finish lecture', run: () => finishLecture() } }), 600);
  }
  persistNote();
  renderTimer();
}
export function renderTimer() {
  const running = !!S.note?.classResumedAt;
  const rec = getSettings().recordWithClass;
  const btn = $('#classBtn');
  btn.classList.toggle('running', running);
  btn.classList.toggle('timer-only', !rec);
  $('#classLabel').textContent = running ? 'Pause' : classStarted() ? 'Resume' : rec ? 'Record class' : 'Start class';
  $('#timer').textContent = classStarted() ? fmtClock(elapsed()) : '';
  $('#micBtn').hidden = rec;
  btn.title = rec
    ? `${running ? 'Pause' : 'Start'} the class: timer, audio recording and live transcript together (Ctrl+Alt+S)`
    : `${running ? 'Pause' : 'Start'} the class timer (Ctrl+Alt+S). Recording is separate: use the microphone button.`;
}
