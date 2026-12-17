import './styles.css';
import { store, uid, exportAll, importAll } from './store.js';
import { getSettings, setSettings, MODELS } from './settings.js';
import { createRichEditor } from './richeditor.js';
import { renderDiagram, watchDiagramPlaceholders, redrawDiagrams, imageRegistry, imagesUsed, imageFileToDataUrl, DIAGRAM_TEMPLATES, chartFromRows } from './diagrams.js';
import { icon, hydrateIcons } from './icons.js';
import { renderMarkdown, plainWithCites, esc } from './render.js';
import { ask, runTool, TOOLS, makeFlashcards, contextMode, testKey, liveSummary, liveNotes, studyTool, STUDY, practiceTest, readHandwriting, AI_MODES, makeDiagram, mergeNotes, rewriteNotes, REWRITE_STYLES, webState } from './ai.js';
import { LiveTranscriber, speechSupported, browserSpeechLikelyWorks } from './speech.js';
import { OnDeviceTranscriber, MODELS as STT_MODELS } from './ondevice.js';
import { AudioRecorder, recordingSupported, openMic } from './recorder.js';
import { InkCanvas, hasInk, fileToDataUrl } from './ink.js';
import { sourceChars } from './retrieval.js';
import { extractSections, canExtract, textToSections, renderPdfInto } from './extract.js';
import * as drive from './drive.js';
import { syncLibrary, lastSync, folderLink } from './sync.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

const S = {
  courses: [],
  course: null,
  notes: [],
  note: null,
  sources: [],
  cards: [],
  transcriber: null,
  recorder: null,
  audio: [], // recording segments of the open lecture
  liveBusy: false,
  abort: null,
  askSelection: '',
  busy: false,
  syncing: false,
};

hydrateIcons();

const els = {
  app: $('#app'),
  editor: null, // the rich editor (created below)
  preview: $('#preview'),
  editorWrap: $('#editorWrap'),
  title: $('#noteTitle'),
  date: $('#noteDate'),
  chat: $('#chat'),
  askInput: $('#askInput'),
  askForm: $('#askForm'),
  askSend: $('#askSend'),
  modal: $('#modal'),
  modalBody: $('#modalBody'),
  toast: $('#toast'),
  citePop: $('#citePop'),
};

els.editor = createRichEditor($('#editor'), {
  placeholder: 'Start typing. Type / for headings, lists, checklists, tables and equations.',
  getSettings,
  onChange: () => onEdit(),
  onMathClick: (...a) => onMathClick(...a),
  onDiagramEdit: ({ code, pos }) => openDiagramEditor({ code, pos }),
  onImageFiles: (files, pos) => addNoteImages(files, pos),
  keys: {
    'Mod-e': () => explainHere(),
    'Mod-k': () => fmtCmd('ask'),
    'Mod-;': () => fmtCmd('time'),
    'Mod-m': () => fmtCmd('math'),
    'Alt-i': () => fmtCmd('star'),
    'Alt-q': () => fmtCmd('confused'),
    'Alt-a': () => fmtCmd('todo-pin'),
    'Alt-d': () => fmtCmd('def'),
    // "Timestamp every new paragraph" (Settings): add one when Enter starts a new top-level paragraph.
    Enter: () => {
      if (!getSettings().autoTimestamp) return false;
      const ed = els.editor.editor;
      const { $from } = ed.state.selection;
      if ($from.depth !== 1 || $from.parent.type.name !== 'paragraph' || !$from.parent.textContent.trim()) return false;
      return ed.chain().splitBlock().insertContent(`${getTimestamp()} `).run();
    },
  },
});

// ---------- Small utilities ----------

let toastTimer;
/** Short message at the bottom. Pass action: {label, run} for a button such as Undo. Click to dismiss. */
function toast(msg, { error = false, ms = 3200, action = null } = {}) {
  els.toast.innerHTML = '';
  els.toast.append(document.createTextNode(msg));
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.onclick = (e) => {
      e.stopPropagation();
      els.toast.hidden = true;
      action.run();
    };
    els.toast.append(b);
  }
  els.toast.className = 'toast' + (error ? ' error' : '');
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), Math.max(ms, action ? 6000 : 0, msg.length * 55));
}

const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  return `${Math.round(hr / 24)} d ago`;
};
const kChars = (n) => (n > 999999 ? (n / 1e6).toFixed(1) + 'M' : n > 999 ? Math.round(n / 1000) + 'k' : String(n));
const debounce = (fn, ms) => {
  let t;
  const d = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  d.flush = (...a) => {
    clearTimeout(t);
    fn(...a);
  };
  return d;
};
function download(name, text, type = 'text/markdown') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = (s) => (s || 'notes').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);

// ---------- Theme & appearance ----------

function applyAppearance() {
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
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyAppearance);

// ---------- Courses ----------

async function loadCourses() {
  S.courses = (await store.all('courses')).sort((a, b) => a.name.localeCompare(b.name));
}

function renderCourses() {
  $('.course-row').hidden = !S.courses.length;
  const sel = $('#courseSelect');
  sel.innerHTML = S.courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  if (S.course) sel.value = S.course.id;
}

async function selectCourse(id) {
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

function courseDialog(course) {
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


function renderNoteList() {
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

function previewLine(text) {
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

function shortDate(d) {
  if (!d) return '';
  const date = new Date(`${d}T12:00:00`);
  if (isNaN(date)) return d;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

function noteGroup(n) {
  if (n.pinned) return 'Pinned';
  if (!n.date) return 'No date';
  const d = new Date(`${n.date}T12:00:00`);
  const now = new Date();
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  if (d >= startOfWeek) return 'This week';
  if (d >= new Date(startOfWeek.getTime() - 7 * 86400000)) return 'Last week';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function sortNotes() {
  S.notes.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
}

/** Small menu for one lecture in the sidebar. */
function noteMenu(n, anchor) {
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

function renameInline(n) {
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

async function duplicateLecture(n, over = null) {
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

async function moveLecture(n, courseId) {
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
async function deleteLecture(n) {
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

async function newNote() {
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

async function openNote(id, { skipSave = false } = {}) {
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
  sketchCache = { key: null, url: null };
  S.audio = [];
  renderRecordings();
  loadAudio(n);
  if (window.innerWidth < 1100) els.app.classList.remove('show-sidebar');
  restorePos(n);
  if (!['preview', 'draw'].includes(getSettings().viewMode)) els.editor.focus({ preventScroll: true });
}

const scheduleSave = debounce(() => saveNow(), 500);
let lastSnapshotAt = 0;

async function saveNow() {
  const n = S.note;
  if (!n) return;
  const content = els.editor.value;
  const html = els.editor.html;
  const changed = content !== n.content || html !== n.html || els.title.value !== n.title || els.date.value !== n.date;
  if (!changed && $('#saveState').textContent === 'Saved') return;
  if (content !== n.content && Date.now() - lastSnapshotAt > 10 * 60000 && n.content.trim()) {
    n.history.push({ at: Date.now(), content: n.content, html: n.html });
    if (n.history.length > 20) n.history.shift();
    lastSnapshotAt = Date.now();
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
const persistNote = () => S.note && store.put('notes', S.note);

const driveAutoSave = debounce(() => saveToDrive({ quiet: true }), 60000);

function onEdit() {
  $('#saveState').textContent = 'Editing…';
  scheduleSave();
  updateCounts();
}

function updateCounts() {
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
const POS_KEY = 'cnt-pos';
function rememberPos() {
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
function restorePos(n) {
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

let previewRaf;
function renderPreviewSoon() {
  cancelAnimationFrame(previewRaf);
  previewRaf = requestAnimationFrame(renderPreview);
}
function renderPreview() {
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

function setView(mode) {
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

const elapsed = () => {
  const n = S.note;
  if (!n) return 0;
  return n.classElapsed + (n.classResumedAt ? Date.now() - n.classResumedAt : 0);
};
const classStarted = () => S.note && (S.note.classResumedAt || S.note.classElapsed > 0);
function getTimestamp() {
  if (classStarted()) return `[${fmtClock(elapsed())}]`;
  const d = new Date();
  return `[${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}]`;
}

function toggleClass(force) {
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
  }
  persistNote();
  renderTimer();
}

function renderTimer() {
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
setInterval(() => S.note?.classResumedAt && renderTimer(), 1000);

// ---------- Live transcript ----------

function micOn() {
  return !!(S.micActive || S.transcriber || S.recorder);
}

/** Which live-transcription engine to use. 'auto' picks the browser's own speech service only where it really works. */
function sttEngine() {
  const pref = getSettings().sttEngine || 'auto';
  if (pref === 'browser' && speechSupported) return 'browser';
  if (pref === 'ondevice') return 'ondevice';
  return browserSpeechLikelyWorks ? 'browser' : 'ondevice';
}

function setSttStatus(text, kind = '') {
  const el = $('#sttStatus');
  el.textContent = text;
  el.className = `stt-status ${kind}`;
  el.hidden = !text;
}

function toggleMic() {
  if (micOn()) return stopMic();
  if (!S.note) return toast('Open or create a lecture first.');
  const note = S.note;
  S.micActive = true;
  S.micNote = note;
  // Start the class timer too (its own "start recording" step is skipped: we're already starting it).
  if (!note.classResumedAt) toggleClass(true);
  renderMicState(true);
  startMic(note);
}

/** Open the microphone once and share it between the live transcript and the recording. */
async function startMic(note) {
  let stream = null;
  try {
    stream = recordingSupported ? await openMic() : null;
  } catch {
    /* each part will ask for the microphone itself and report the problem */
  }
  if (!S.micActive || S.micNote !== note || S.micStream || S.transcriber) return stream?.getTracks().forEach((t) => t.stop());
  S.micStream = stream;
  startTranscriber(note, sttEngine());
  // Start the recorder a moment later so the two don't start at the same instant
  // (on some computers that made the browser's live transcription fail).
  if (getSettings().recordAudio && recordingSupported) setTimeout(() => S.micActive && S.micNote === note && !S.recorder && startRecorder(note), 700);
}

function startTranscriber(note, engine) {
  const s = getSettings();
  const handlers = {
    onFinal: (text, meta = {}) => {
      if (t !== S.transcriber && !(t && !S.transcriber)) return; // a replaced engine: ignore
      const start = meta.startedAt || Date.now() - 3000;
      const last = note.transcript[note.transcript.length - 1];
      const norm = (x) => String(x).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
      if (last && Date.now() - last.at < 20000 && (norm(last.text) === norm(text) || (norm(text).length > 24 && norm(last.text).endsWith(norm(text))))) return;
      note.transcript.push({ at: Date.now(), start, clock: fmtClock(Math.max(0, elapsed() - (Date.now() - start))), text });
      persistNote();
      if (S.note === note) appendTranscriptLine(note.transcript[note.transcript.length - 1]);
      $('#liveCaption').textContent = text;
    },
    onInterim: (t) => {
      $('#interim').textContent = t;
      if (t) $('#liveCaption').textContent = t;
    },
  };
  let t;
  handlers.onState = (state, detail) => onSttState(t, note, engine, state, detail);
  // Chrome's speech service opens the microphone itself: handing it the shared track made Chrome end
  // that track at every session restart, which also stopped the recording.
  if (engine === 'browser') t = new LiveTranscriber({ lang: s.speechLang, ...handlers });
  else {
    t = new OnDeviceTranscriber({
      lang: s.speechLang,
      stream: S.micStream,
      model: s.sttModel,
      ...handlers,
      onProgress: (f, total) => t === S.transcriber && setSttStatus(`⬇️ Downloading the speech model: ${Math.round(f * 100)}% of ${Math.round(total / 1e6)} MB (first time only; recording already running)`, 'busy'),
    });
  }
  S.transcriber = t;
  S.sttEngineUsed = engine;
  S.sttStartedAt = Date.now();
  S.soundTicks = 0;
  setSttStatus(engine === 'browser' ? 'Live transcript: starting…' : 'Live transcript: starting the on-device speech model…', 'busy');
  try {
    const r = t.start();
    if (r?.catch) r.catch((e) => onSttState(t, note, engine, 'unavailable', e.message));
  } catch (e) {
    onSttState(t, note, engine, 'unavailable', e.message);
  }
}

function onSttState(t, note, engine, state, detail) {
  if (t && S.transcriber !== t) return; // an engine we already replaced
  if (state === 'on') {
    setSttStatus(engine === 'browser' ? 'Live transcript on (browser speech service)' : `Live transcript on (on-device${detail === 'webgpu' ? ', using your GPU' : ''}; a few seconds behind)`, 'ok');
  } else if (state === 'error') {
    console.warn('Transcription error', detail);
    setSttStatus(engine === 'browser' && detail === 'network' ? 'Speech service connection problem, retrying… (recording continues)' : `Transcription problem: ${detail}. Retrying…`, 'warn');
  } else if (state === 'unavailable') {
    const why = { 'not-allowed': 'the browser blocked its speech service', 'service-not-allowed': 'the browser blocked its speech service', 'audio-capture': 'it could not get the microphone', 'no-response': 'its speech service is not responding', 'no-transcript': 'it heard sound but returned no text', network: 'its speech service is unreachable' }[detail] ||
      (/fetch|network|load|404|connect/i.test(detail || '') ? "the speech model couldn't be downloaded (it needs the internet the first time, and huggingface.co must not be blocked, e.g. by school Wi-Fi)" : detail);
    const recNote = getSettings().recordAudio && recordingSupported ? ' The audio recording continues.' : '';
    if (engine === 'browser' && getSettings().sttEngine !== 'browser' && S.micActive) {
      toast(`The browser's live transcription isn't working here (${why}). Switching to on-device transcription; the recording continues.`, { ms: 7000 });
      startTranscriber(note, 'ondevice');
    } else {
      S.transcriber = null;
      setSttStatus(`Live transcript unavailable: ${why}.${recNote} You can change the engine in Settings → Live transcription engine.`, 'error');
      toast(`Live transcription unavailable: ${why}.${recNote}`, { error: true, ms: 8000 });
      if (!S.recorder && !S.micActive) renderMicState(false);
    }
  } else if (state === 'loading') {
    setSttStatus('Live transcript: loading the on-device speech model…', 'busy');
  }
}

/** If the browser engine stays silent while the microphone clearly hears someone talking, switch engines. */
function sttWatchdog() {
  const t = S.transcriber;
  if (!t || S.sttEngineUsed !== 'browser' || t.heardAnything) return;
  if (Date.now() - S.sttStartedAt > 20000 && S.soundTicks > 40) onSttState(t, S.micNote, 'browser', 'unavailable', 'no-transcript');
}

function stopMic() {
  if (!micOn()) return;
  const note = S.micNote || S.note;
  const hadTranscript = !!S.transcriber;
  S.micActive = false;
  S.transcriber?.stop();
  S.transcriber = null;
  // Write up whatever the lecturer said since the last AI-notes update.
  if (hadTranscript && note && getSettings().aiNotesAuto) setTimeout(() => runAiNotes({ note, minWords: 5 }), 1500);
  const stream = S.micStream;
  S.micStream = null;
  // Close the shared microphone once the recording has written its last piece.
  Promise.resolve(stopRecorder()).finally(() => stream?.getTracks().forEach((t) => t.stop()));
  renderMicState(false);
  setSttStatus('');
  $('#interim').textContent = '';
  $('#liveCaption').textContent = '';
}
function renderMicState(on) {
  $('#micBtn').classList.toggle('on', on);
  $('#micBtn2').classList.toggle('on', on);
  $('#micBtn2').textContent = on ? 'Stop' : 'Record and transcribe';
}

/** Tidy a speech-recognition phrase for reading: capital first letter, no stutters ("the the"), end punctuation. */
function tidyPhrase(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim().replace(/\b(\w+)(?: \1\b)+/gi, '$1');
  if (!s) return s;
  if (/^en/i.test(getSettings().speechLang || 'en')) s = s.replace(/\bi\b/g, 'I').replace(/\bi'(m|ve|ll|d)\b/g, "I'$1");
  s = s[0].toUpperCase() + s.slice(1);
  if (!/[.?!…:;,]$/.test(s)) s += '.';
  return s;
}

// The transcript reads as paragraphs: phrases that follow each other closely share one paragraph and one time.
const PARA = { gap: 12000, chars: 520, span: 80000 };

function appendTranscriptLine(t) {
  const box = $('#transcript');
  box.querySelector('p.muted')?.remove();
  $('#speechHint').hidden = true;
  const sc = $('#transcriptScroll');
  const nearBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
  const when = t.start || t.at;
  let p = box.lastElementChild?.classList.contains('para') ? box.lastElementChild : null;
  if (p && (when - p._last > PARA.gap || p._chars > PARA.chars || when - p._first > PARA.span)) p = null;
  if (!p) {
    p = h(`<div class="para"><button class="ts" title="Play the recording from here">${esc(t.clock)}</button><p></p></div>`);
    p._first = when;
    p._chars = 0;
    $('.ts', p).onclick = () => {
      if (!playWall(t.start ? t.start - 1500 : t.at - 6000)) toast('No recording covers this moment.');
    };
    box.appendChild(p);
  }
  p._last = t.at;
  p._chars += t.text.length;
  const ph = h(`<span class="ph" title="${esc(t.clock)} · click to add this to your notes">${esc(tidyPhrase(t.text))}</span>`);
  ph.onclick = () => {
    if (String(getSelection() || '').trim()) return; // selecting text to copy, not adding
    editor.insertBlock(`> [${t.clock}] ${tidyPhrase(t.text)}`);
    ph.classList.add('added');
    toast('Added to notes');
  };
  p.lastElementChild.append(ph, ' ');
  box._words = (box._words || 0) + countWords(t.text);
  $('#trCount').textContent = `${box._words.toLocaleString()} words`;
  if (S.trQuery) markTranscriptHits();
  if (nearBottom) sc.scrollTop = sc.scrollHeight;
  else $('#toLatest').hidden = false;
}
function renderTranscript() {
  $('#transcript').innerHTML = '';
  $('#transcript')._words = 0;
  $('#trCount').textContent = '';
  $('#speechHint').textContent = `Press Record to record the lecture and transcribe it live (${sttEngine() === 'browser' ? 'browser speech service, switching to on-device if it fails' : 'on-device: the first time, the speech model downloads once'}). Click a sentence to add it to your notes, or a time to replay the audio from there.`;
  (S.note?.transcript || []).forEach(appendTranscriptLine);
  $('#speechHint').hidden = !!S.note?.transcript?.length;
  if (!S.note?.transcript?.length) $('#transcript').innerHTML = '<p class="muted">No transcript yet.</p>';
  markTranscriptHits();
}
function countWords(s) {
  return (String(s).match(/\S+/g) || []).length;
}

/** Search the transcript: show only the paragraphs that mention the words, highlighted. */
function markTranscriptHits() {
  const q = (S.trQuery || '').trim().toLowerCase();
  let hits = 0;
  for (const p of $$('#transcript .para')) {
    let any = false;
    for (const ph of $$('.ph', p)) {
      const hit = !!q && ph.textContent.toLowerCase().includes(q);
      ph.classList.toggle('hit', hit);
      if (hit) (any = true), hits++;
    }
    p.hidden = !!q && !any;
  }
  const info = $('#trHits');
  info.textContent = q ? (hits ? `${hits} found` : 'Not found') : '';
  $('#trSearchClear').hidden = !q;
}

// ---------- Ask (chat) ----------

const editor = els.editor;

function renderChat() {
  const thread = S.note?.chat || [];
  els.chat.innerHTML = '';
  if (!thread.length) {
    const noKey = !getSettings().anthropicKey;
    els.chat.innerHTML = `<div class="chat-empty">
      <h3>Ask anything about ${esc(S.course?.name || 'your course')}</h3>
      ${noKey ? '<p><b>First:</b> add your Anthropic API key in <button class="link" data-open-settings>Settings</button>.</p>' : ''}
      <p>Answers come from your course sources, with numbered citations you can click.</p>
      <ul>
        <li><kbd>Ctrl K</kbd> jump here from your notes (selected text comes along); <kbd>Esc</kbd> jump back.</li>
        <li><kbd>Ctrl E</kbd> explain the line you're on, without leaving your notes.</li>
        <li><kbd>Ctrl Shift U</kbd> "catch me up" on the last few minutes (needs the transcript).</li>
        <li><b>Quick</b> keeps answers short for class; <b>Deep</b> is for studying.</li>
      </ul></div>`;
    return;
  }
  for (const m of thread) els.chat.appendChild(messageEl(m));
  els.chat.scrollTop = els.chat.scrollHeight;
}

function messageEl(m) {
  if (m.role === 'user') {
    return h(`<div class="msg user">${m.selection ? `<span class="sel">“${esc(m.selection.slice(0, 140))}”</span>` : ''}${esc(m.display)}</div>`);
  }
  if (m.role === 'error') return h(`<div class="msg error">${esc(m.display)}</div>`);
  const el = h(`<div class="msg assistant"><div class="md body"></div><div class="actions">
      <button data-a="insert" title="Insert into notes at the cursor">Insert in notes</button>
      <button data-a="copy">Copy</button>
      <button data-a="card" title="Turn into a flashcard">Flashcard</button>
      <button data-a="deeper" title="Ask again in depth">Go deeper</button>
    </div></div>`);
  $('.body', el).innerHTML = renderMarkdown(m.display, { cites: m.cites });
  bindCites(el, m.cites);
  el.querySelector('.actions').onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    const thread = S.note.chat;
    const q = thread[thread.indexOf(m) - 1]?.display || '';
    const plain = plainWithCites(m.display, m.cites);
    if (a === 'insert') {
      editor.insertBlock(`> **${q.replace(/\n/g, ' ')}**\n` + plain.split('\n').map((l) => `> ${l}`).join('\n'));
      toast('Inserted into notes');
    } else if (a === 'copy') {
      navigator.clipboard.writeText(plain).then(() => toast('Copied'));
    } else if (a === 'card') {
      cardEditor([{ front: q, back: plain.slice(0, 600) }]);
    } else if (a === 'deeper') {
      sendQuestion(q, { style: 'deep', selection: thread[thread.indexOf(m) - 1]?.selection });
    }
  };
  return el;
}

function bindCites(root, cites = []) {
  $$('.cite', root).forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const c = cites.find((x) => x.n === Number(b.dataset.cite));
      if (c) showCite(c, b);
    };
  });
}

function showCite(c, anchor) {
  const pop = els.citePop;
  // Dialogs sit in the browser's top layer, so the popup must live inside the dialog to show above it.
  const host = els.modal.open ? els.modal : document.body;
  if (pop.parentElement !== host) host.appendChild(pop);
  if (c.web) {
    pop.innerHTML = `<div class="src">${icon('globe', 14)} ${esc(c.name || 'Web page')}</div><div class="where">${esc(c.where || '')} · from the web, not your course material</div>
      ${c.quote ? `<blockquote>${esc(c.quote.slice(0, 900))}</blockquote>` : ''}<div class="row"><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Open page ↗</a></div>`;
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = Math.min(380, window.innerWidth - 20);
    pop.style.left = `${Math.max(10, Math.min(r.left - w / 2, window.innerWidth - w - 10))}px`;
    pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 260)}px`;
    return;
  }
  const src = S.sources.find((s) => s.id === c.sourceId);
  const quote = (c.quote || '').replace(/^\[[^\]\n]+\]\n/, '').trim();
  pop.innerHTML = `<div class="src">${esc(c.name || 'Source')}</div>
    <div class="where">${esc(c.where || '')}</div>
    ${quote ? `<blockquote>${esc(quote.slice(0, 900))}${quote.length > 900 ? '…' : ''}</blockquote>` : ''}
    <div class="row">${src ? '<button data-open>Open source</button>' : c.driveId ? '<span class="muted">From your Google Drive</span>' : '<span class="muted">Source no longer in this course.</span>'}
    ${src?.link || c.link ? `<a href="${esc(src?.link || c.link)}" target="_blank" rel="noopener">Open in Drive ↗</a>` : ''}
    ${!src && c.driveId ? `<button data-adddrive>Add to course sources</button>` : ''}</div>`;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 20);
  pop.style.left = `${Math.max(10, Math.min(r.left - w / 2, window.innerWidth - w - 10))}px`;
  pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 260)}px`;
  const open = $('[data-open]', pop);
  if (open) open.onclick = () => viewSource(src, quote);
  const add = $('[data-adddrive]', pop);
  if (add) add.onclick = () => ((pop.hidden = true), addDriveFile(c.driveId));
}

/** The Google Drive tools the assistant may use (only once Drive is set up in Settings). */
function driveForChat() {
  if (!getSettings().googleClientId) return null;
  return {
    search: async (q) => {
      await driveReady();
      return drive.searchFiles(q);
    },
    read: async (ref) => {
      await driveReady();
      const id = drive.parseFileId(ref);
      if (!id) throw new Error('That is not a Google Drive file id or link.');
      const file = await drive.getFile(id);
      return { file, sections: await drive.fetchSections(file) };
    },
  };
}
/** Drive needs a sign-in now and then; ask once, from a button, since browsers block pop-ups that weren't clicked. */
async function driveReady() {
  if (drive.isConnected()) return;
  try {
    await drive.connect({ silent: true });
  } catch {
    toast('Sign in to Google Drive so the assistant can read your files.', { ms: 12000, action: { label: 'Sign in', run: () => drive.connect().then(() => toast('Google Drive connected. Ask again.')).catch((e) => toast(e.message, { error: true })) } });
    throw new Error("Google Drive isn't signed in right now. Tell the student to press Sign in on the message at the bottom of the screen, then ask again.");
  }
}

/** Add one Drive file (by id or link) to this course's sources. */
async function addDriveFile(ref) {
  const course = S.course;
  try {
    await driveReady();
    const id = drive.parseFileId(ref) || drive.parseFolderId(ref);
    if (!id) return toast('Paste a Google Docs, Slides, Sheets or Drive file link.', { error: true });
    const f = await drive.getFile(id);
    if (f.mimeType === 'application/vnd.google-apps.folder') return linkFolder({ id: f.id, name: f.name });
    if (!drive.isUsable(f)) return toast(`${f.name} can't be read as text.`, { error: true });
    toast(`Reading ${f.name} from Drive…`, { ms: 20000 });
    const sections = await drive.fetchSections(f);
    const prev = S.sources.find((s) => s.driveId === f.id);
    const src = { id: prev?.id || uid(), courseId: course.id, name: f.name, path: '', origin: 'drive', driveId: f.id, single: true, mimeType: f.mimeType, modifiedTime: f.modifiedTime, link: f.webViewLink, sections, error: sections.length ? '' : 'No text found', addedAt: prev?.addedAt || Date.now(), updatedAt: Date.now() };
    await store.put('sources', src);
    course.driveFiles = [...new Set([...(course.driveFiles || []), f.id])];
    await store.put('courses', course);
    if (S.course === course) S.sources = S.sources.filter((s) => s.id !== src.id).concat(src);
    renderSources();
    toast(`Added ${f.name} to this course's sources`);
  } catch (e) {
    toast(e.message, { error: true, ms: 7000 });
  }
}
document.addEventListener('click', (e) => {
  if (!els.citePop.hidden && !els.citePop.contains(e.target)) els.citePop.hidden = true;
});

const QUICK = {
  explain: (s) => (s ? `Explain this: "${s}"` : 'Explain what is being discussed right now.'),
  example: (s) => (s ? `Give me a concrete example of: "${s}"` : 'Give me a concrete example of what is being discussed right now.'),
  simpler: (s) => (s ? `Explain this more simply, like I'm new to it: "${s}"` : 'Explain the current topic more simply.'),
  why: (s) => (s ? `Why is this true / why does it matter? "${s}"` : 'Why does the current topic matter?'),
  connect: (s) => (s ? `How does this connect to earlier material in the course? "${s}"` : 'How does the current topic connect to earlier material in the course?'),
};

function setAskSelection(text) {
  S.askSelection = (text || '').trim().slice(0, 4000);
  const chip = $('#selChip');
  chip.hidden = !S.askSelection;
  $('span', chip).textContent = S.askSelection ? `About: “${S.askSelection.replace(/\s+/g, ' ')}”` : '';
}

function setStyle(style) {
  setSettings({ answerStyle: style });
  $$('#styleSeg button').forEach((b) => b.classList.toggle('active', b.dataset.style === style));
}

function setBusy(busy) {
  S.busy = busy;
  els.askSend.innerHTML = icon(busy ? 'stop' : 'send', busy ? 13 : 17);
  els.askSend.title = busy ? 'Stop' : 'Send';
  els.askSend.classList.toggle('stop', busy);
}

async function sendQuestion(question, { style, selection, sketch: sketchOverride } = {}) {
  question = question.trim();
  if (!question || !S.note) return;
  if (S.busy) return toast('Still answering… press ■ to stop it first.');
  const note = S.note;
  selection = selection ?? S.askSelection;
  setAskSelection('');
  switchTab('ask');
  if (!note.chat.length) els.chat.innerHTML = '';
  els.chat.appendChild(messageEl({ role: 'user', display: question, selection }));
  const live = h(`<div class="msg assistant"><div class="md body"></div><div class="status-line">Reading your sources…</div></div>`);
  els.chat.appendChild(live);
  els.chat.scrollTop = els.chat.scrollHeight;
  setBusy(true);
  S.abort = new AbortController();
  await saveNow();
  let raf;
  try {
    const res = await ask({
      course: S.course,
      sources: S.sources,
      note: { ...note, content: els.editor.value },
      transcript: note.transcript,
      thread: note.chat.filter((m) => m.role !== 'error'),
      question,
      selection,
      focusIds: note.focusIds,
      style,
      aiMode: askMode(),
      sketch: sketchOverride ?? (getSettings().viewMode === 'draw' ? await sketchImage() : null),
      drive: driveForChat(),
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const stick = els.chat.scrollHeight - els.chat.scrollTop - els.chat.clientHeight < 60;
          $('.body', live).innerHTML = renderMarkdown(text, { cites });
          $('.body', live).classList.toggle('typing', status !== 'done');
          $('.status-line', live).textContent = { searching: 'Searching the web…', 'searching-drive': 'Searching your Google Drive…', 'reading-drive': 'Reading a file from your Google Drive…' }[status] || (status === 'thinking' && !text ? 'Thinking…' : '');
          bindCites(live, cites);
          if (stick) els.chat.scrollTop = els.chat.scrollHeight;
        });
      },
    });
    cancelAnimationFrame(raf);
    note.chat = note.chat.filter((m) => m.role !== 'error');
    if (res.fresh) {
      // The old thread couldn't be continued: start a new one from this question.
      note.chatArchive = [...(note.chatArchive || []), ...note.chat];
      note.chat = [];
      toast('Started a fresh conversation (the earlier one could not be continued). Your old messages are kept in the note backup.', { ms: 7000 });
    }
    note.chat.push(res.userMsg, res.assistantMsg);
    if (getSettings().webSearch && webState.unavailable && !S.webWarned) {
      S.webWarned = true;
      toast("Web search isn't switched on for your Anthropic account, so this answer was written without it. An admin can turn on web search in the Anthropic Console (organization settings).", { ms: 10000 });
    }
    await persistNote();
    if (S.note === note && res.fresh) renderChat();
    else if (S.note === note) {
      live.replaceWith(messageEl(res.assistantMsg));
      els.chat.scrollTop = els.chat.scrollHeight;
    }
  } catch (e) {
    cancelAnimationFrame(raf);
    live.remove();
    if (!e.aborted) {
      els.chat.appendChild(messageEl({ role: 'error', display: e.message }));
      if (note.chat.length) els.chat.appendChild(h(`<div class="msg error-help">If this keeps happening, <button class="link" data-newchat>start a new chat</button>.</div>`));
      $('[data-newchat]', els.chat)?.addEventListener('click', () => $('#newChatBtn').click());
      els.chat.scrollTop = els.chat.scrollHeight;
    } else toast('Stopped');
  } finally {
    setBusy(false);
    S.abort = null;
  }
}

function focusAsk() {
  if (els.editor.hasFocus && els.editor.selectedText()) setAskSelection(els.editor.selectedText());
  switchTab('ask');
  els.askInput.focus();
}

function explainHere() {
  const sel = els.editor.selectedText();
  const target = sel || els.editor.currentLine().replace(/^\[[\d:]+\]\s*/, '');
  if (!target.trim()) return toast('Put the cursor on a line (or select text) to explain it.');
  sendQuestion(QUICK.explain(target.trim()), { selection: '' });
  els.editor.focus();
}

// ---------- Review tools ----------

const TOOL_META = {
  catchup: { icon: 'rewind', desc: 'What was said in the last few minutes (needs the transcript)' },
  summary: { icon: 'file', desc: 'A clean study summary of the lecture' },
  gaps: { icon: 'search', desc: "Important points you didn't write down" },
  confusions: { icon: 'question', desc: 'Answers to every line you marked as confusing' },
  quiz: { icon: 'check', desc: 'Six practice questions, answers hidden' },
  cleanup: { icon: 'wand', desc: 'Rewrite in one standard format (preview first)' },
};

function renderReview() {
  const grid = $('#toolGrid');
  grid.innerHTML = '';
  for (const [key, t] of Object.entries(TOOLS)) {
    const m = TOOL_META[key] || { icon: 'brain', desc: '' };
    const b = h(`<button data-tool="${key}" class="tool-card ${S.note?.reviews?.[key] ? 'done' : ''}" title="${esc(m.desc)}"><span class="tc-t">${icon(m.icon, 15)} ${esc(t.label)}</span><span class="tc-d">${esc(m.desc)}</span></button>`);
    b.onclick = () => (key === 'cleanup' ? openRewrite() : runReview(key));
    grid.appendChild(b);
  }
  const out = $('#reviewOut');
  out.innerHTML = '';
  const reviews = S.note?.reviews || {};
  const order = Object.entries(reviews).sort((a, b) => b[1].at - a[1].at);
  if (!order.length) out.innerHTML = '<p class="hint">Run a tool above during or after class. Results are saved with this lecture.</p>';
  for (const [key, r] of order) out.appendChild(resultEl(key, r));
}

function resultEl(key, r, liveEl) {
  const el =
    liveEl ||
    h(`<div class="result" data-key="${key}"><h4>${esc(TOOLS[key]?.label || key)} <span class="muted" style="font-weight:400;font-size:12px">${r ? ago(r.at) : ''}</span></h4><div class="md body"></div><div class="actions"></div></div>`);
  if (r) {
    $('.body', el).innerHTML = renderMarkdown(r.text, { cites: r.cites });
    bindCites(el, r.cites);
    const actions = $('.actions', el);
    actions.innerHTML = `<button data-a="insert">Insert in notes</button><button data-a="copy">Copy</button>${
      key === 'cleanup' ? '<button data-a="replace" class="primary">Replace my notes with this</button>' : '<button data-a="newnote">Save as new note</button>'
    }<button data-a="again">Run again</button><button data-a="del" class="icon-btn" title="Remove">${icon('trash')}</button>`;
    actions.onclick = async (e) => {
      const a = e.target.closest('button')?.dataset.a;
      const plain = plainWithCites(r.text, r.cites);
      if (a === 'insert') {
        editor.insertBlock(`## ${TOOLS[key]?.label || 'AI'}\n${plain}`);
        toast('Inserted into notes');
      } else if (a === 'copy') navigator.clipboard.writeText(plain).then(() => toast('Copied'));
      else if (a === 'replace') {
        if (!confirm('Replace this lecture\'s notes with the cleaned-up version? Your current version is kept in "Restore earlier version".')) return;
        S.note.history.push({ at: Date.now(), content: els.editor.value });
        els.editor.value = plain;
        onEdit();
        await saveNow();
        toast('Notes replaced. ⋯ → Restore earlier version to undo.');
      } else if (a === 'newnote') {
        const n = { title: `${S.note.title} – ${TOOLS[key].label}`, content: plain };
        await newNote();
        els.title.value = n.title;
        els.editor.value = n.content;
        onEdit();
        await saveNow();
      } else if (a === 'again') runReview(key);
      else if (a === 'del') {
        delete S.note.reviews[key];
        persistNote();
        renderReview();
      }
    };
  }
  return el;
}

async function runReview(key) {
  if (S.busy) return toast('The assistant is busy; wait for it to finish or stop it.');
  const note = S.note;
  if (key === 'catchup' && !note.transcript.length) {
    return toast('Catch-up needs the live transcript. Press Record to start it.', { error: true, ms: 4500 });
  }
  if (key !== 'catchup' && !els.editor.value.trim() && !note.transcript.length && !hasInk(note.ink)) return toast('Write some notes first.');
  await saveNow();
  switchTab('review');
  const out = $('#reviewOut');
  $('.hint', out)?.remove();
  out.querySelector(`[data-key="${key}"]`)?.remove();
  const live = h(`<div class="result" data-key="${key}"><h4>${esc(TOOLS[key].label)}</h4><div class="md body typing"></div><div class="status-line muted">Working…</div><div class="actions"><button data-stop>■ Stop</button></div></div>`);
  out.prepend(live);
  setBusy(true);
  S.abort = new AbortController();
  $('[data-stop]', live).onclick = () => S.abort?.abort();
  let raf;
  try {
    const r = await runTool({
      tool: key,
      course: S.course,
      sources: S.sources,
      note: { ...note, content: els.editor.value },
      transcript: note.transcript,
      focusIds: note.focusIds,
      aiMode: aiMode(),
      sketch: key === 'catchup' ? null : await sketchImage(),
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          $('.body', live).innerHTML = renderMarkdown(text, { cites });
          $('.status-line', live).textContent = status === 'thinking' && !text ? 'Thinking…' : '';
        });
      },
    });
    cancelAnimationFrame(raf);
    note.reviews[key] = { text: r.text, cites: r.cites, at: Date.now() };
    await persistNote();
    if (S.note === note) {
      const fresh = resultEl(key, note.reviews[key]);
      live.replaceWith(fresh);
    }
  } catch (e) {
    cancelAnimationFrame(raf);
    live.remove();
    if (!e.aborted) toast(e.message, { error: true, ms: 6000 });
  } finally {
    setBusy(false);
    S.abort = null;
  }
}

// ---------- Sources ----------

function renderSources() {
  const v = $('#sourcesView');
  if (!S.course) return (v.innerHTML = '');
  const total = S.sources.reduce((a, s) => a + sourceChars(s), 0);
  const mode = contextMode(S.sources);
  $('#ctxMode').textContent = S.sources.length
    ? `${S.sources.length} sources · ${mode === 'full' ? 'all sent to the assistant' : 'smart search'}`
    : 'No sources yet';
  const folders = S.course.driveFolders || [];
  const focus = new Set(S.note?.focusIds || []);
  const sorted = [...S.sources].sort((a, b) => Number(focus.has(b.id)) - Number(focus.has(a.id)) || (a.path || '').localeCompare(b.path || '') || a.name.localeCompare(b.name));
  v.innerHTML = `
    <div class="box">
      <h4>Google Drive <span><button class="link" id="addDriveFileBtn">＋ Add a file</button> <button class="link" id="addFolderBtn">＋ Link folder</button></span></h4>
      ${folders.length ? folders.map((f) => `<div class="row"><span>${icon('folder', 14)} ${esc(f.name)}</span><span class="grow"></span><button class="icon-btn" data-unlink="${f.id}" title="Unlink">✕</button></div>`).join('') : '<p class="hint">Link the Drive folder where you keep this course\'s files. Every file inside it is read, sub-folders included, and new files are picked up when you sync.</p>'}
      ${(S.course.driveFiles || []).length ? `<p class="hint">${S.course.driveFiles.length} single file${S.course.driveFiles.length === 1 ? '' : 's'} added from Drive.</p>` : ''}
      ${folders.length || (S.course.driveFiles || []).length ? `<div class="row"><button class="primary" id="syncBtn" ${S.syncing ? 'disabled' : ''}>${S.syncing ? 'Syncing…' : '⟳ Sync now'}</button><span class="muted">Last sync: ${ago(S.course.lastSync)}</span></div><div class="progress" id="syncProg" ${S.syncing ? '' : 'hidden'}><div style="width:0"></div></div><div class="hint" id="syncMsg"></div>` : ''}
    </div>
    <div class="box">
      <h4>Add from this computer <button class="link" id="pasteSrcBtn">Paste text</button></h4>
      <div class="drop-zone" id="dropZone">Drop files or whole folders here.<br />
        <span class="row" style="justify-content:center;margin-top:8px">
          <label class="btn">${icon('folder', 14)} Choose folder<input type="file" id="dirInput" webkitdirectory multiple hidden /></label>
          <label class="btn">${icon('file', 14)} Choose files<input type="file" id="fileInput" multiple hidden accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.html,.htm,.tex,.json" /></label>
        </span>
        <span class="hint">Every PDF, Word, PowerPoint and text file inside is read, sub-folders included.</span></div>
    </div>
    <div class="box">
      <h4>${S.sources.length} sources · ${kChars(total)} characters</h4>
      <p class="hint">Star the material for <b>this lecture</b> (today's slides, the reading). Starred sources are prioritized in answers and used for "What did I miss?". ${mode === 'retrieval' ? 'Your course is large, so the assistant searches for the most relevant passages for each question.' : 'Your course is small enough that the assistant reads every source for each question (cached, so it stays fast and cheap).'}</p>
      <input type="search" id="srcFilter" placeholder="Filter sources…" />
      <div class="src-list" id="srcList">
        ${sorted
          .map(
            (s) => `<div class="src-item" data-id="${s.id}">
          <button class="star ${focus.has(s.id) ? 'on' : ''}" data-star="${s.id}" title="Material for this lecture">${icon('star', 15)}</button>
          <span class="name" data-view="${s.id}" title="${esc((s.path || '') + s.name)}">${s.path ? `<span class="path">${esc(s.path)}</span>` : ''}${esc(s.name)}</span>
          ${s.error ? `<span class="warn" title="${esc(s.error)}">${icon('warn', 14)}</span>` : ''}
          <span class="size">${s.sections?.length ? kChars(sourceChars(s)) : 'no text'}</span>
          <button class="icon-btn" data-view="${s.id}" title="View this source in a window">${icon('eye', 14)}</button>
          <button class="icon-btn" data-del="${s.id}" title="Remove">${icon('x', 14)}</button>
        </div>`,
          )
          .join('')}
      </div>
    </div>`;

  $('#addFolderBtn').onclick = folderPicker;
  $('#addDriveFileBtn').onclick = () => {
    const link = prompt('Paste the link to a Google Doc, Slides, Sheet or Drive file (a folder link works too):');
    if (link?.trim()) addDriveFile(link.trim());
  };
  $$('[data-unlink]', v).forEach(
    (b) =>
      (b.onclick = async () => {
        const id = b.dataset.unlink;
        if (!confirm('Unlink this folder? Its files will be removed from this course\'s sources.')) return;
        S.course.driveFolders = S.course.driveFolders.filter((f) => f.id !== id);
        for (const s of S.sources.filter((s) => s.folderId === id)) await store.del('sources', s.id);
        S.sources = S.sources.filter((s) => s.folderId !== id);
        await store.put('courses', S.course);
        renderSources();
      }),
  );
  const sync = $('#syncBtn');
  if (sync) sync.onclick = () => syncDrive();
  $('#pasteSrcBtn').onclick = pasteSource;
  const dz = $('#dropZone');
  const fi = $('#fileInput');
  fi.onchange = () => addFiles([...fi.files]);
  const di = $('#dirInput');
  di.onchange = () => addFiles([...di.files]);
  dz.ondragover = (e) => {
    e.preventDefault();
    dz.classList.add('over');
  };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    droppedFiles(e.dataTransfer).then(addFiles);
  };
  $('#srcFilter').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('.src-item', v).forEach((row) => (row.hidden = q && !row.textContent.toLowerCase().includes(q)));
  };
  $('#srcList').onclick = async (e) => {
    const star = e.target.closest('[data-star]');
    const view = e.target.closest('[data-view]');
    const del = e.target.closest('[data-del]');
    if (star) {
      const id = star.dataset.star;
      const f = S.note.focusIds;
      S.note.focusIds = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
      persistNote();
      star.classList.toggle('on');
    } else if (view) viewSource(S.sources.find((s) => s.id === view.dataset.view));
    else if (del) {
      const s = S.sources.find((x) => x.id === del.dataset.del);
      if (!confirm(`Remove "${s.name}" from this course?${s.origin === 'drive' ? ' (It will come back on the next sync unless you remove it from the Drive folder.)' : ''}`)) return;
      await store.del('sources', s.id);
      store.del('files', s.id).catch(() => {});
      if (s.single && S.course.driveFiles?.includes(s.driveId)) {
        S.course.driveFiles = S.course.driveFiles.filter((x) => x !== s.driveId);
        await store.put('courses', S.course);
      }
      S.sources = S.sources.filter((x) => x.id !== s.id);
      if (S.srcWin?.id === s.id) closeSourceWindow();
      renderSources();
    }
  };
}

// Each item is a File, or { file, path } when it came from a chosen/dropped folder.
async function addFiles(items) {
  const course = S.course;
  const entries = items.map((x) => (x instanceof File ? { file: x, path: relDir(x) } : x));
  const usable = [];
  let gdocs = 0;
  let skipped = 0;
  for (const e of entries) {
    const n = e.file.name;
    if (n.startsWith('.') || n.startsWith('~$') || n === 'desktop.ini') continue; // system / lock files
    if (/\.(gdoc|gslides|gsheet)$/i.test(n)) gdocs++;
    else if (!canExtract(n, e.file.type)) skipped++;
    else usable.push(e);
  }
  if (!usable.length) {
    toast(gdocs ? 'Google Docs, Slides and Sheets on your computer are only shortcuts. Link the folder from Google Drive instead (Link folder, above) so they can be read.' : 'No readable files found. Supported: PDF, Word, PowerPoint, text, Markdown, CSV, HTML.', { error: true, ms: 9000 });
    return;
  }
  const many = usable.length > 1;
  let added = 0;
  let failed = 0;
  let done = 0;
  const progress = () => many && toast(`Reading ${done + 1} of ${usable.length}: ${usable[Math.min(done, usable.length - 1)].file.name}`, { ms: 60000 });
  const queue = [...usable];
  const worker = async () => {
    while (queue.length) {
      const { file, path } = queue.shift();
      if (!many) toast(`Reading ${file.name}…`, { ms: 20000 });
      else progress();
      try {
        const sections = await extractSections(await file.arrayBuffer(), { name: file.name, mimeType: file.type });
        const existing = S.sources.find((s) => s.origin === 'upload' && s.name === file.name && (s.path || '') === path);
        const src = {
          id: existing?.id || uid(),
          courseId: course.id,
          name: file.name,
          path,
          origin: 'upload',
          mimeType: file.type,
          sections,
          addedAt: existing?.addedAt || Date.now(),
          updatedAt: Date.now(),
          error: sections.length ? '' : 'No text found (scanned PDF or image-only file?)',
        };
        await store.put('sources', src);
        // The file itself, so it can be viewed as it looks (PDF pages, images). Skipped if storage is full.
        if (file.size < 60e6) await store.put('files', { id: src.id, courseId: course.id, name: file.name, type: file.type, blob: file }).catch(() => {});
        if (S.course === course) S.sources = S.sources.filter((s) => s.id !== src.id).concat(src);
        added++;
      } catch (e) {
        console.error(e);
        failed++;
        if (!many) toast(`Could not read ${file.name}: ${e.message}`, { error: true });
      }
      done++;
      if (many && done % 5 === 0 && S.course === course) renderSources();
    }
  };
  await Promise.all([worker(), worker()]);
  if (S.course === course) renderSources();
  const extra = [skipped && `${skipped} skipped (unsupported type)`, failed && `${failed} could not be read`, gdocs && `${gdocs} Google Docs shortcuts skipped (link the Drive folder to read those)`].filter(Boolean);
  toast(`Added ${added} file${added === 1 ? '' : 's'}${extra.length ? ` · ${extra.join(' · ')}` : ''}`, { ms: extra.length ? 8000 : 4000 });
}

/** Folder part of a file chosen through the folder picker ("Biology/Week 2/"). */
function relDir(file) {
  const p = file.webkitRelativePath || '';
  return p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
}

/** Every file in a drag-and-drop, opening dropped folders (and their sub-folders). */
async function droppedFiles(dt) {
  const roots = [...(dt.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.length) return [...dt.files];
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej)).catch(() => null);
      if (file) out.push({ file, path });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej)).catch(() => []);
        for (const child of batch) await walk(child, `${path}${entry.name}/`);
      } while (batch.length);
    }
  };
  for (const r of roots) await walk(r, '');
  return out;
}

function pasteSource() {
  openModal(`<h2>Paste text as a source</h2>
    <form class="form" id="pasteForm">
      <label>Name<input type="text" name="name" required placeholder="e.g. Syllabus, Lecture 4 handout" /></label>
      <label>Text<textarea name="text" rows="12" required placeholder="Paste text from the e-class page, an email, a handout…"></textarea></label>
      <div class="modal-foot"><button type="button" data-close>Cancel</button><button class="primary">Add source</button></div>
    </form>`);
  $('#pasteForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const src = { id: uid(), courseId: S.course.id, name: f.get('name').trim(), path: '', origin: 'paste', sections: textToSections(f.get('text')), addedAt: Date.now(), updatedAt: Date.now() };
    await store.put('sources', src);
    S.sources.push(src);
    closeModal();
    renderSources();
  };
}

/**
 * Show a source in a floating window you can move and resize while you keep writing.
 * Uploaded PDFs and images show as they look; Drive files use Drive's preview; everything else as text.
 * `highlight` (a cited passage) opens the text view scrolled to that passage.
 */
async function viewSource(src, highlight = '') {
  if (!src) return;
  els.citePop.hidden = true;
  closeSourceWindow();
  const rec = src.origin === 'upload' ? await store.get('files', src.id).catch(() => null) : null;
  const type = rec?.type || src.mimeType || '';
  const name = src.name || '';
  const isPdf = /pdf/i.test(type) || /\.pdf$/i.test(name);
  const isImg = /^image\//.test(type);
  const url = rec?.blob ? URL.createObjectURL(rec.blob) : '';
  const drivePreview = src.driveId ? `https://drive.google.com/file/d/${encodeURIComponent(src.driveId)}/preview` : '';
  const original = url && (isPdf || isImg) ? (isPdf ? `<div class="pdf-pages"><p class="muted">Loading the PDF…</p></div>` : `<img src="${url}" alt="${esc(name)}" />`) : drivePreview ? `<iframe src="${drivePreview}" title="${esc(name)}" allow="autoplay"></iframe>` : '';
  const text = (src.sections || []).map((x) => `${x.label ? `<span class="sec-label">${esc(x.label)}</span>` : ''}${esc(x.text)}`).join('\n\n');
  const win = h(`<div class="src-win" role="dialog" aria-label="${esc(name)}">
    <div class="src-win-head">
      <span class="src-win-title" title="${esc((src.path || '') + name)}">${icon('file', 14)} ${esc(name)}</span>
      <div class="seg small" id="srcWinSeg">
        <button data-sv="orig" ${original ? '' : 'disabled title="Only the text is available for this file. Re-add it from your computer to see it as it looks."'}>Original</button>
        <button data-sv="text">Text</button>
      </div>
      ${url ? `<a class="icon-btn" href="${url}" target="_blank" rel="noopener" title="Open in a new tab">${icon('external', 14)}</a>` : src.link ? `<a class="icon-btn" href="${esc(src.link)}" target="_blank" rel="noopener" title="Open in Google Drive">${icon('external', 14)}</a>` : ''}
      <button class="icon-btn" data-sw="max" title="Bigger / smaller">${icon('focus', 14)}</button>
      <button class="icon-btn" data-sw="close" title="Close (Esc)">${icon('x', 14)}</button>
    </div>
    <div class="src-win-body">
      <div class="src-orig">${original}</div>
      <div class="source-view src-text">${text || '<p class="muted">No text could be extracted from this file.</p>'}</div>
    </div>
  </div>`);
  document.body.appendChild(win);
  S.srcWin = { id: src.id, el: win, url };
  if (url && isPdf) {
    renderPdfInto($('.pdf-pages', win), rec.blob)
      .then((r) => (S.srcWin?.el === win ? (S.srcWin.stop = r.stop) : r.stop()))
      .catch((e) => ($('.pdf-pages', win).innerHTML = `<p class="muted">This PDF couldn't be shown (${esc(e.message)}). <a href="${url}" target="_blank" rel="noopener">Open it in a new tab</a>.</p>`));
  }
  // Where and how big it was last time.
  try {
    const g = JSON.parse(localStorage.getItem('cnt-src-win') || 'null');
    if (g) Object.assign(win.style, { left: `${Math.min(g.x, innerWidth - 120)}px`, top: `${Math.min(Math.max(0, g.y), innerHeight - 60)}px`, width: `${g.w}px`, height: `${g.h}px` });
  } catch {}
  const show = (v) => {
    win.dataset.view = v;
    $$('#srcWinSeg button', win).forEach((x) => x.classList.toggle('active', x.dataset.sv === v));
  };
  show(original && !highlight ? 'orig' : 'text');
  $$('#srcWinSeg button', win).forEach((x) => (x.onclick = () => show(x.dataset.sv)));
  win.querySelector('[data-sw=close]').onclick = closeSourceWindow;
  win.querySelector('[data-sw=max]').onclick = () => win.classList.toggle('max');
  const save = () => {
    if (win.classList.contains('max')) return;
    const r = win.getBoundingClientRect();
    try { localStorage.setItem('cnt-src-win', JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) })); } catch {}
  };
  new ResizeObserver(save).observe(win);
  // Drag by the title bar.
  const head = $('.src-win-head', win);
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a') || win.classList.contains('max')) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const r = win.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    document.body.classList.add('dragging-win');
    const move = (ev) => {
      win.style.left = `${Math.min(Math.max(ev.clientX - dx, 60 - r.width), innerWidth - 60)}px`;
      win.style.top = `${Math.min(Math.max(ev.clientY - dy, 0), innerHeight - 40)}px`;
      win.style.right = 'auto';
      win.style.bottom = 'auto';
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', () => {
      head.removeEventListener('pointermove', move);
      document.body.classList.remove('dragging-win');
      save();
    }, { once: true });
  });
  if (highlight) {
    const needle = highlight.replace(/^\[[^\]\n]+\]\n/, '').trim().slice(0, 160);
    const view = $('.src-text', win);
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    const probe = needle.slice(0, 60);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const i = node.nodeValue.indexOf(probe);
      if (i >= 0) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, Math.min(node.nodeValue.length, i + needle.length));
        const mark = document.createElement('mark');
        range.surroundContents(mark);
        setTimeout(() => mark.scrollIntoView({ block: 'center' }), 50);
        break;
      }
    }
  }
}
function closeSourceWindow() {
  if (!S.srcWin) return;
  S.srcWin.el.remove();
  try { S.srcWin.stop?.(); } catch {}
  const u = S.srcWin.url;
  S.srcWin = null;
  if (u) URL.revokeObjectURL(u);
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.srcWin && !els.modal.open && !document.activeElement?.closest?.('.rich, textarea, input, select')) closeSourceWindow();
});
document.addEventListener('cnt-db-blocked', () => toast('The app is also open in another tab with an older version. Close that tab so this one can finish updating.', { ms: 15000 }));

async function syncDrive() {
  if (S.syncing) return;
  const course = S.course;
  S.syncing = true;
  renderSources();
  const setProg = (done, total, msg) => {
    const bar = $('#syncProg');
    if (bar && S.course === course) {
      bar.hidden = false;
      bar.firstElementChild.style.width = `${total ? Math.round((done / total) * 100) : 5}%`;
      $('#syncMsg').textContent = msg;
    }
  };
  try {
    setProg(0, 0, 'Listing files…');
    const existing = await store.byCourse('sources', course.id);
    const byDrive = new Map(existing.filter((s) => s.driveId).map((s) => [s.driveId, s]));
    const files = [];
    const skipped = [];
    for (const folder of course.driveFolders || []) {
      setProg(0, 0, `Listing files in ${folder.name}…`);
      for (const f of await drive.listFolderFiles(folder.id, '', 0, new Set(), skipped)) files.push({ ...f, folderId: folder.id, path: `${folder.name}/${f.path}` });
    }
    for (const id of course.driveFiles || []) {
      try {
        const f = await drive.getFile(id);
        files.push({ ...f, folderId: null, path: '' });
      } catch {
        /* no longer shared with you or deleted: keep the last copy */
        const prev = existing.find((s) => s.driveId === id);
        if (prev) files.push({ id, name: prev.name, mimeType: prev.mimeType, modifiedTime: prev.modifiedTime, webViewLink: prev.link, folderId: null, path: '' });
      }
    }
    const todo = files.filter((f) => byDrive.get(f.id)?.modifiedTime !== f.modifiedTime);
    let done = 0;
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      while (queue.length) {
        const f = queue.shift();
        setProg(done, todo.length, `Reading ${f.name}… (${done + 1}/${todo.length})`);
        const prev = byDrive.get(f.id);
        const src = {
          id: prev?.id || uid(),
          courseId: course.id,
          name: f.name,
          path: f.path,
          origin: 'drive',
          driveId: f.id,
          folderId: f.folderId,
          mimeType: f.mimeType,
          modifiedTime: f.modifiedTime,
          link: f.webViewLink,
          addedAt: prev?.addedAt || Date.now(),
          updatedAt: Date.now(),
        };
        try {
          src.sections = await drive.fetchSections(f);
          src.error = src.sections.length ? '' : 'No text found (scanned PDF or image-only file?)';
        } catch (e) {
          failed++;
          src.sections = prev?.sections || [];
          src.error = e.message;
          src.modifiedTime = prev?.modifiedTime || '';
        }
        await store.put('sources', src);
        done++;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // Remove files that were deleted from Drive.
    const live = new Set(files.map((f) => f.id));
    let removed = 0;
    for (const s of existing) {
      if (s.origin === 'drive' && !live.has(s.driveId)) {
        await store.del('sources', s.id);
        removed++;
      }
    }
    course.lastSync = Date.now();
    await store.put('courses', course);
    if (S.course === course) S.sources = await store.byCourse('sources', course.id);
    toast(`Sync done: ${todo.length - failed} updated, ${files.length - todo.length} unchanged${removed ? `, ${removed} removed` : ''}${failed ? `, ${failed} failed (marked with a warning)` : ''}${skipped.length ? `, ${skipped.length} skipped (not text: ${[...new Set(skipped.map((f) => (f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : 'other')))].slice(0, 4).join(', ')})` : ''}.`, { ms: skipped.length ? 9000 : 5000 });
  } catch (e) {
    toast(e.message, { error: true, ms: 7000 });
  } finally {
    S.syncing = false;
    if (S.course === course) renderSources();
  }
}

async function folderPicker() {
  try {
    if (!drive.isConnected()) await drive.connect();
  } catch (e) {
    return toast(e.message, { error: true, ms: 7000 });
  }
  const crumbs = [{ id: 'root', name: 'My Drive' }];
  openModal(`<h2>Link a Google Drive folder <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="row"><input type="search" id="folderSearch" placeholder="Search folders by name, or paste a folder link" style="flex:1" /><button id="folderGo">Search</button></div>
    <div class="row"><button class="link" data-root="root">My Drive</button> · <button class="link" data-root="shared">Shared with me</button></div>
    <div class="crumbs" id="crumbs"></div>
    <div class="folder-list" id="folderList"><div class="muted">Loading…</div></div>
    <div class="modal-foot"><button data-close>Cancel</button><button class="primary" id="linkHere">Link this folder</button></div>`);
  const list = $('#folderList');
  const show = async (folders, files = []) => {
    list.innerHTML = folders.length || files.length ? '' : '<div class="muted">This folder is empty.</div>';
    for (const f of folders) {
      const row = h(`<div>${icon('folder', 15)} <span>${esc(f.name)}</span><button class="open link">Link</button></div>`);
      row.onclick = (e) => {
        if (e.target.closest('.open')) return linkFolder(f);
        crumbs.push({ id: f.id, name: f.name });
        load();
      };
      list.appendChild(row);
    }
    const readable = files.filter(drive.isUsable);
    for (const f of readable.slice(0, 50)) list.appendChild(h(`<div class="file-row">${icon('file', 14)} <span>${esc(f.name)}</span></div>`));
    if (readable.length > 50) list.appendChild(h(`<div class="file-row muted">…and ${readable.length - 50} more</div>`));
    const n = readable.length;
    $('#linkHere').textContent = ['root', 'shared'].includes(crumbs[crumbs.length - 1].id) || crumbs[0].name.startsWith('Search') ? 'Link this folder' : `Link this folder${n ? ` (${n} file${n === 1 ? '' : 's'} here${folders.length ? ' + sub-folders' : ''})` : ''}`;
  };
  const renderCrumbs = () => {
    $('#crumbs').innerHTML = crumbs.map((c, i) => `<button data-i="${i}">${esc(c.name)}</button>`).join(' › ');
    $$('#crumbs button').forEach((b) => (b.onclick = () => {
      crumbs.splice(Number(b.dataset.i) + 1);
      load();
    }));
    $('#linkHere').disabled = ['root', 'shared'].includes(crumbs[crumbs.length - 1].id);
  };
  const load = async () => {
    renderCrumbs();
    list.innerHTML = '<div class="muted">Loading…</div>';
    try {
      const id = crumbs[crumbs.length - 1].id;
      if (['root', 'shared'].includes(id)) show(await drive.listFolders(id));
      else {
        const all = await drive.listChildren(id);
        show(all.filter((f) => f.mimeType === 'application/vnd.google-apps.folder'), all.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder'));
      }
    } catch (e) {
      list.innerHTML = `<div class="danger">${esc(e.message)}</div>`;
    }
  };
  const search = async () => {
    const q = $('#folderSearch').value.trim();
    if (!q) return;
    const id = drive.parseFolderId(q);
    try {
      if (id && /drive\.google|^[\w-]{20,}$/.test(q)) {
        const f = await drive.getFile(id);
        return linkFolder(f);
      }
      crumbs.splice(1);
      crumbs[0] = { id: 'root', name: `Search: ${q}` };
      renderCrumbs();
      show(await drive.searchFolders(q));
    } catch (e) {
      list.innerHTML = `<div class="danger">${esc(e.message)}</div>`;
    }
  };
  $('#folderGo').onclick = search;
  $('#folderSearch').onkeydown = (e) => e.key === 'Enter' && search();
  $$('[data-root]', els.modalBody).forEach((b) => (b.onclick = () => {
    crumbs.splice(0, crumbs.length, { id: b.dataset.root, name: b.textContent });
    load();
  }));
  $('#linkHere').onclick = () => linkFolder(crumbs[crumbs.length - 1]);
  load();
}

async function linkFolder(f) {
  S.course.driveFolders ||= [];
  if (!S.course.driveFolders.some((x) => x.id === f.id)) S.course.driveFolders.push({ id: f.id, name: f.name });
  await store.put('courses', S.course);
  closeModal();
  renderSources();
  syncDrive();
}

async function saveToDrive({ quiet = false } = {}) {
  const n = S.note;
  if (!n) return;
  try {
    if (!drive.isConnected()) {
      if (quiet) return;
      await drive.connect();
    }
    await saveNow();
    const args = { title: `${n.date || ''} ${n.title}`.trim(), markdown: fullMarkdown(n), courseName: S.course.name, fileId: n.driveFileId };
    let r;
    try {
      r = await drive.saveNoteToDrive(args);
    } catch (e) {
      if (!args.fileId || !/not found|404/i.test(e.message)) throw e;
      r = await drive.saveNoteToDrive({ ...args, fileId: null }); // the Drive copy was deleted: create a new one
    }
    n.driveFileId = r.id;
    n.driveLink = r.webViewLink;
    await persistNote();
    if (!quiet) toast('Saved to Google Drive → Class Notes/' + S.course.name);
  } catch (e) {
    if (!quiet) toast(e.message, { error: true, ms: 6000 });
    else console.warn('Drive autosave failed', e);
  }
}

// ---------- Modal helpers ----------

function openModal(html, { wide = false } = {}) {
  modalCleanup();
  els.modalBody.innerHTML = html;
  els.modal.classList.toggle('wide', wide);
  if (!els.modal.open) els.modal.showModal();
  $$('[data-close]', els.modalBody).forEach((b) => (b.onclick = closeModal));
}
function modalCleanup() {
  if (S.reviewKeyHandler) {
    document.removeEventListener('keydown', S.reviewKeyHandler);
    S.reviewKeyHandler = null;
  }
}
function closeModal() {
  modalCleanup();
  if (els.modal.open) els.modal.close();
  els.modalBody.innerHTML = '';
}
// The close event fires asynchronously (e.g. after Esc); don't wipe a dialog that was reopened since.
els.modal.addEventListener('close', () => {
  if (els.modal.open) return;
  modalCleanup();
  els.modalBody.innerHTML = '';
});
els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) closeModal();
});

// ---------- Settings ----------

// Settings: a section list on the left, one section at a time on the right. Every change saves at once.
const SETTING_SECTIONS = [
  ['assistant', 'sparkles', 'Assistant'],
  ['recording', 'mic', 'Recording & transcript'],
  ['ainotes', 'notebook', 'AI notes'],
  ['look', 'palette', 'Appearance & layout'],
  ['writing', 'pencil', 'Writing'],
  ['drive', 'cloud', 'Google Drive'],
  ['data', 'database', 'Your data'],
];
const REC_COLORS = [
  ['', 'Red (default)', '#ff3b30'],
  ['#ff9500', 'Orange'],
  ['#ffcc00', 'Yellow'],
  ['#34c759', 'Green'],
  ['#00c7be', 'Teal'],
  ['#0a84ff', 'Blue'],
  ['#5e5ce6', 'Indigo'],
  ['#af52de', 'Purple'],
  ['#ff2d55', 'Pink'],
  ['#8e8e93', 'Graphite'],
];
const ACCENT_COLORS = [
  ['', 'Blue (default)', '#0071e3'],
  ['#5e5ce6', 'Indigo'],
  ['#af52de', 'Purple'],
  ['#ff2d55', 'Pink'],
  ['#ff3b30', 'Red'],
  ['#ff9500', 'Orange'],
  ['#28a745', 'Green'],
  ['#00a3a3', 'Teal'],
  ['#6e6e73', 'Graphite'],
];

function settingsDialog(section) {
  const s = getSettings();
  const sec = section || S.settingsSec || 'assistant';
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const sw = (name, on, title, hint = '', attrs = '') => `<label class="sw-row"><span class="sw-text"><b>${title}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="switch" name="${name}" ${on ? 'checked' : ''} ${attrs} /></label>`;
  const swatches = (name, list, cur) => {
    const known = list.some(([v]) => v === (cur || ''));
    return `<div class="swatches" role="radiogroup">${list
      .map(([v, label, shown]) => `<label class="swatch" title="${esc(label)}"><input type="radio" name="${name}" value="${v}" ${v === (cur || '') ? 'checked' : ''} /><span style="background:${shown || v}"></span></label>`)
      .join('')}<label class="swatch custom" title="Any colour"><input type="radio" name="${name}" value="custom" ${known ? '' : 'checked'} /><input type="color" name="${name}Custom" value="${known ? '#888888' : esc(cur)}" /></label></div>`;
  };
  const seg = (name, list, cur) => `<div class="seg set-seg">${list.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(cur) ? 'checked' : ''} /><span>${label}</span></label>`).join('')}</div>`;

  openModal(
    `<div class="settings">
      <nav class="set-nav">
        <h2>Settings</h2>
        <input type="search" id="setSearch" placeholder="Find a setting" autocomplete="off" />
        ${SETTING_SECTIONS.map(([id, ic, label]) => `<button type="button" data-sec="${id}">${icon(ic, 15)}<span>${label}</span></button>`).join('')}
        <span class="grow"></span>
        <span class="set-saved muted" id="setSaved">Changes save automatically</span>
      </nav>
      <form class="form set-body" id="settingsForm" autocomplete="off">
        <button type="button" class="icon-btn set-close" data-close title="Close (Esc)">${icon('x')}</button>

        <section data-sec="assistant"><h3>Assistant</h3>
          <div class="set-card">
            <label>Anthropic API key <small>Stored only in this browser. Get one at console.anthropic.com.</small>
              <div class="row"><input type="password" name="anthropicKey" value="${esc(s.anthropicKey)}" placeholder="sk-ant-…" style="flex:1" autocomplete="off" /><button type="button" id="testKeyBtn">Test</button></div></label>
            <label>Model<select name="model">${MODELS.map((m) => opt(m.id, m.label, s.model)).join('')}</select></label>
          </div>
          <div class="set-card">
            <label>Default mode for new courses <small>Each course can override this.</small>
              ${seg('aiMode', Object.entries(AI_MODES).map(([k, m]) => [k, `${m.label}<small>${m.hint}</small>`]), s.aiMode)}</label>
            ${sw('webSearch', s.webSearch, 'Web search', 'The assistant can look things up online and cite the pages (small extra cost per search). Also the globe button in the Assistant.')}
          </div>
          <div class="set-card">
            <label>Lecture transcript the assistant sees <small>Minutes of the most recent transcript sent with each question.</small>
              <input type="number" name="transcriptMinutes" min="1" max="120" value="${s.transcriptMinutes}" class="num" /></label>
            <label>Send every source when the course has fewer than <small>Characters (about 4 per token). Bigger courses use a smart search for each question.</small>
              <input type="number" name="fullContextChars" min="0" step="50000" value="${s.fullContextChars}" class="num wide" /></label>
          </div>
        </section>

        <section data-sec="recording"><h3>Recording &amp; transcript</h3>
          <div class="set-card">
            ${sw('recordWithClass', s.recordWithClass, 'Record starts the live transcript', 'Off: the Record button only runs the timer, with a separate microphone button.')}
            ${sw('recordAudio', s.recordAudio, 'Save the lecture audio', 'Kept on this device so you can replay from any timestamp.', recordingSupported ? '' : 'disabled')}
          </div>
          <div class="set-card">
            <label>Transcription engine <small>Auto uses Chrome/Edge's speech service where it works and the on-device engine elsewhere, switching if one fails.</small>
              <select name="sttEngine">${opt('auto', 'Auto (recommended)', s.sttEngine || 'auto')}${opt('ondevice', 'On-device (Whisper: any browser, private, a few seconds behind)', s.sttEngine)}<option value="browser" ${s.sttEngine === 'browser' ? 'selected' : ''} ${speechSupported ? '' : 'disabled'}>Browser speech service (Chrome / Edge, fastest)</option></select></label>
            <label>On-device model <small>Downloaded once, then works offline. Bigger is more accurate but slower.</small>
              <select name="sttModel">${Object.entries(STT_MODELS).map(([k, m]) => opt(k, m.label, s.sttModel || 'base')).join('')}</select></label>
            <label>Language<input type="text" name="speechLang" value="${esc(s.speechLang)}" placeholder="en-US, en-GB, el-GR, fr-FR…" class="num wide" /></label>
          </div>
          <p class="hint">Only record where you're allowed to: check your school's and lecturer's rules on recording.</p>
        </section>

        <section data-sec="ainotes"><h3>AI notes</h3>
          <div class="set-card">
            ${sw('aiNotesAuto', s.aiNotesAuto, 'The AI writes notes while you record', 'Formatted notes from the transcript as the lecture happens.')}
            <label>How much the AI writes
              ${seg('aiNotesDetail', [['brief', 'Brief<small>Main points only</small>'], ['balanced', 'Balanced<small>Points and key details</small>'], ['detailed', 'Detailed<small>Everything said</small>']], s.aiNotesDetail || 'brief')}</label>
            <label>Where they go
              ${seg('aiNotesPlace', [['separate', 'Their own pane<small>Split view, next to yours</small>'], ['inline', 'Into my notes<small>Marked with a blue bar</small>']], s.aiNotesPlace === 'inline' ? 'inline' : 'separate')}</label>
            <label>Update every <small>Seconds. Shorter is more real-time but makes more requests.</small>
              <span class="row"><input type="range" name="aiNotesEvery" min="20" max="180" step="5" value="${s.aiNotesEvery}" /><output id="aiEveryOut">${s.aiNotesEvery}s</output></span></label>
          </div>
          <div class="set-card">
            <label>Live summary every <small>Minutes while recording (0 = only when you press Summarize).</small>
              <input type="number" name="liveSummaryMinutes" min="0" max="60" value="${s.liveSummaryMinutes}" class="num" /></label>
          </div>
        </section>

        <section data-sec="look"><h3>Appearance &amp; layout</h3>
          <div class="set-card">
            <label>Theme ${seg('theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], s.theme)}</label>
            <label>Record button colour ${swatches('recColor', REC_COLORS, s.recColor)}</label>
            <label>Accent colour <small>Buttons, links and highlights.</small> ${swatches('accentColor', ACCENT_COLORS, s.accentColor)}</label>
          </div>
          <div class="set-card">
            <label>Notes font ${seg('editorFont', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']], s.editorFont)}</label>
            <label>Notes text size <span class="row"><input type="range" name="fontSize" min="12" max="26" value="${s.fontSize}" /><output id="fontOut">${s.fontSize}px</output></span></label>
            <label>Page width ${seg('pageWidth', [['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full width']], s.pageWidth || 'normal')}</label>
            <label>Transcript text size <span class="row"><input type="range" name="transcriptSize" min="11" max="20" step="0.5" value="${s.transcriptSize || 13.5}" /><output id="trOut">${s.transcriptSize || 13.5}px</output></span></label>
          </div>
          <div class="set-card">
            <div class="sw-row"><span class="sw-text"><b>Pane sizes</b><small>Drag the edges of the sidebar, the assistant panel, the split view and the Lecture tab to resize them. Double-click an edge to reset it.</small></span><button type="button" id="resetLayoutBtn">Reset all</button></div>
          </div>
        </section>

        <section data-sec="writing"><h3>Writing</h3>
          <div class="set-card">
            ${sw('smartSymbols', s.smartSymbols, 'Smart symbols', '-&gt; becomes →, != becomes ≠, &gt;= becomes ≥ …')}
            ${sw('autoTimestamp', s.autoTimestamp, 'Timestamp every new paragraph')}
            ${sw('penOnly', s.penOnly, 'Drawing: pen only', 'Fingers scroll; only a stylus draws.')}
          </div>
          <div class="set-card">
            <div class="row"><label>Focus timer <small>minutes</small><input type="number" name="pomodoroWork" min="5" max="120" value="${s.pomodoroWork}" class="num" /></label><label>Break <small>minutes</small><input type="number" name="pomodoroBreak" min="1" max="60" value="${s.pomodoroBreak}" class="num" /></label></div>
          </div>
        </section>

        <section data-sec="drive"><h3>Google Drive</h3>
          <div class="set-card">
            <label>OAuth Client ID <small>One-time setup, about 5 minutes (README → "Google Drive setup"). This address must be an authorized JavaScript origin: <code>${esc(location.origin)}</code></small>
              <input type="text" name="googleClientId" value="${esc(s.googleClientId)}" placeholder="1234-abc.apps.googleusercontent.com" /></label>
            <div class="row"><button type="button" id="driveConnectBtn">${drive.isConnected() ? '✓ Connected' : 'Connect Google Drive'}</button></div>
          </div>
          <div class="set-card">
            ${sw('driveAutoSave', s.driveAutoSave, 'Keep notes saved to Drive up to date', 'Every minute while you type.')}
            ${sw('driveSync', s.driveSync, 'Keep my library in Google Drive', 'Syncs courses, lectures, course files and flashcards across your devices (Class Notes/App library). Your API key and settings stay on each device.')}
            ${sw('driveSyncAudio', s.driveSyncAudio !== false, 'Include audio recordings', 'Uses more Drive space.')}
            <div class="row"><button type="button" id="libSyncNow">Sync now</button><span class="hint" id="libSyncInfo">${lastSync() ? `Last synced ${ago(lastSync())}.` : 'Not synced yet.'}${folderLink() ? ` <a href="${folderLink()}" target="_blank" rel="noopener">Open in Drive</a>` : ''}</span></div>
          </div>
        </section>

        <section data-sec="data"><h3>Your data</h3>
          <div class="set-card">
            <p class="hint" style="margin:0">Everything is stored in this browser. Export a backup regularly, or save notes to Google Drive.</p>
            <div class="row"><button type="button" id="exportBtn">${icon('download', 14)} Export backup</button><label class="btn">${icon('folder', 14)} Import backup<input type="file" id="importInput" accept=".json" hidden /></label></div>
          </div>
        </section>
        <p class="hint set-nohit" hidden>No setting matches.</p>
      </form>
    </div>`,
    { wide: true },
  );
  els.modal.classList.add('settings-modal');
  const form = $('#settingsForm');
  const box = $('.settings', els.modalBody);
  const showSec = (id) => {
    S.settingsSec = id;
    box.classList.remove('searching');
    $$('.set-card, .set-card > *', box).forEach((x) => (x.hidden = false));
    $('.set-nohit', box).hidden = true;
    $$('.set-nav [data-sec]', box).forEach((b) => b.classList.toggle('active', b.dataset.sec === id));
    $$('.set-body > section', box).forEach((x) => (x.hidden = x.dataset.sec !== id));
    $('.set-body', box).scrollTop = 0;
  };
  showSec(sec);
  $$('.set-nav [data-sec]', box).forEach((b) => (b.onclick = () => ((($('#setSearch').value = '')), showSec(b.dataset.sec))));
  // Find a setting: show every section, only the matching rows.
  $('#setSearch').oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) return showSec(S.settingsSec);
    box.classList.add('searching');
    let any = false;
    $$('.set-body > section', box).forEach((x) => {
      let hit = 0;
      $$('.set-card > label, .set-card > .sw-row, .set-card > .row, .set-card > div', x).forEach((row) => {
        const m = row.textContent.toLowerCase().includes(q);
        row.hidden = !m;
        hit += m;
      });
      x.hidden = !hit;
      $$('.set-card', x).forEach((c) => (c.hidden = ![...c.children].some((r) => !r.hidden)));
      any ||= !!hit;
    });
    $('.set-nohit', box).hidden = any;
  };

  const pick = (f, name) => (f.get(name) === 'custom' ? f.get(`${name}Custom`) : f.get(name) || '');
  const read = () => {
    const f = new FormData(form);
    return {
      anthropicKey: f.get('anthropicKey').trim(),
      model: f.get('model'),
      fullContextChars: Number(f.get('fullContextChars')) || 0,
      transcriptMinutes: Number(f.get('transcriptMinutes')) || 10,
      googleClientId: f.get('googleClientId').trim(),
      driveAutoSave: f.get('driveAutoSave') === 'on',
      driveSync: f.get('driveSync') === 'on',
      driveSyncAudio: f.get('driveSyncAudio') === 'on',
      theme: f.get('theme'),
      editorFont: f.get('editorFont'),
      fontSize: Number(f.get('fontSize')) || 16,
      smartSymbols: f.get('smartSymbols') === 'on',
      autoTimestamp: f.get('autoTimestamp') === 'on',
      speechLang: f.get('speechLang').trim() || 'en-US',
      aiMode: f.get('aiMode'),
      webSearch: f.get('webSearch') === 'on',
      recordAudio: f.get('recordAudio') === 'on' || (!recordingSupported && getSettings().recordAudio),
      liveSummaryMinutes: Math.max(0, Number(f.get('liveSummaryMinutes')) || 0),
      aiNotesAuto: f.get('aiNotesAuto') === 'on',
      aiNotesPlace: f.get('aiNotesPlace') === 'inline' ? 'inline' : 'separate',
      aiNotesDetail: f.get('aiNotesDetail') || 'brief',
      recordWithClass: f.get('recordWithClass') === 'on',
      sttEngine: f.get('sttEngine'),
      sttModel: f.get('sttModel'),
      aiNotesEvery: Math.max(20, Number(f.get('aiNotesEvery')) || 30),
      penOnly: f.get('penOnly') === 'on',
      pomodoroWork: Number(f.get('pomodoroWork')) || 25,
      pomodoroBreak: Number(f.get('pomodoroBreak')) || 5,
      recColor: pick(f, 'recColor'),
      accentColor: pick(f, 'accentColor'),
      pageWidth: f.get('pageWidth') || 'normal',
      transcriptSize: Number(f.get('transcriptSize')) || 13.5,
    };
  };
  let timer;
  const apply = () => {
    const before = getSettings();
    const next = read();
    setSettings(next);
    applyAppearance();
    renderInkBar();
    renderLive();
    renderAiNotes();
    renderSetup();
    renderTimer();
    renderMode();
    renderAiRow();
    pomo.render();
    ink.redraw();
    renderSources();
    if (!S.note?.chat.length) renderChat();
    if (before.aiNotesPlace !== next.aiNotesPlace) renderAiPlace?.();
    const saved = $('#setSaved');
    if (saved) {
      saved.textContent = '✓ Saved';
      saved.classList.add('ok');
      clearTimeout(S.savedT);
      S.savedT = setTimeout(() => saved.isConnected && ((saved.textContent = 'Changes save automatically'), saved.classList.remove('ok')), 1500);
    }
  };
  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(apply, ms);
  };
  form.addEventListener('input', (e) => {
    if (e.target.name === 'aiNotesEvery') $('#aiEveryOut').textContent = `${e.target.value}s`;
    if (e.target.name === 'fontSize') $('#fontOut').textContent = `${e.target.value}px`;
    if (e.target.name === 'transcriptSize') $('#trOut').textContent = `${e.target.value}px`;
    // Picking a custom colour selects the custom swatch.
    if (/Custom$/.test(e.target.name)) $(`input[name=${e.target.name.replace(/Custom$/, '')}][value=custom]`, form).checked = true;
    later(e.target.type === 'text' || e.target.type === 'password' || e.target.type === 'number' ? 600 : 80);
  });
  form.addEventListener('change', () => later(50));
  form.onsubmit = (e) => (e.preventDefault(), apply());
  els.modal.addEventListener('close', () => {
    clearTimeout(timer);
    els.modal.classList.remove('settings-modal');
  }, { once: true });
  // Save anything still pending when the dialog closes.
  $$('[data-close]', els.modalBody).forEach((b) => b.addEventListener('click', () => timer && apply(), { capture: true }));

  $('#resetLayoutBtn').onclick = () => {
    resetLayout();
    toast('Pane sizes reset');
  };
  $('#testKeyBtn').onclick = async (e) => {
    setSettings({ anthropicKey: read().anthropicKey, model: read().model });
    e.target.textContent = '…';
    try {
      await testKey();
      e.target.textContent = '✓ Works';
      flashOk(e.target);
    } catch (err) {
      e.target.textContent = 'Test';
      toast(err.status === 401 ? 'That API key was rejected.' : err.message, { error: true, ms: 6000 });
    }
  };
  $('#driveConnectBtn').onclick = async (e) => {
    setSettings({ googleClientId: read().googleClientId });
    try {
      await drive.connect();
      e.target.textContent = '✓ Connected';
    } catch (err) {
      toast(err.message, { error: true, ms: 7000 });
    }
  };
  $('#libSyncNow').onclick = () => {
    setSettings({ googleClientId: read().googleClientId, driveSync: true, driveSyncAudio: $('[name=driveSyncAudio]', els.modalBody).checked });
    $('[name=driveSync]', els.modalBody).checked = true;
    syncNow({ manual: true });
  };
  $('#exportBtn').onclick = async () => download(`class-notes-backup-${today()}.json`, JSON.stringify(await exportAll()), 'application/json');
  $('#importInput').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const replace = confirm('Replace everything with this backup?\n\nOK = replace all data\nCancel = merge it with what is here');
      await importAll(data, { replace });
      closeModal();
      await loadCourses();
      await selectCourse(S.courses[0]?.id);
      toast('Backup imported');
    } catch (err) {
      toast(err.message, { error: true });
    }
  };
}

// ---------- Flashcards ----------

const DAY = 86400000;
function renderDue() {
  const due = S.cards.filter((c) => c.due <= Date.now()).length;
  $('#dueCount').textContent = due ? String(due) : '';
}

function schedule(card, grade) {
  // Simplified SM-2. grade: 1 again, 2 hard, 3 good, 4 easy
  card.ease ||= 2.5;
  card.interval ||= 0;
  card.reps ||= 0;
  if (grade === 1) {
    card.reps = 0;
    card.lapses = (card.lapses || 0) + 1;
    card.ease = Math.max(1.3, card.ease - 0.2);
    card.interval = 0;
    card.due = Date.now() + 60000;
  } else {
    if (grade === 2) card.interval = Math.max(1, card.interval * 1.2);
    else if (card.reps === 0) card.interval = grade === 4 ? 4 : 1;
    else if (card.reps === 1) card.interval = grade === 4 ? 6 : 3;
    else card.interval = card.interval * card.ease * (grade === 4 ? 1.3 : 1);
    card.ease = Math.max(1.3, card.ease + (grade === 2 ? -0.15 : grade === 4 ? 0.15 : 0));
    card.reps++;
    card.due = Date.now() + Math.round(card.interval * DAY);
  }
  return card;
}

async function addCards(list) {
  for (const c of list) {
    const card = { id: uid(), courseId: S.course.id, noteId: S.note?.id, front: c.front.trim(), back: c.back.trim(), due: Date.now(), interval: 0, ease: 2.5, reps: 0, createdAt: Date.now() };
    await store.put('cards', card);
    S.cards.push(card);
  }
  renderDue();
}

function cardEditor(list, { title = 'New flashcards' } = {}) {
  openModal(`<h2>${esc(title)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p class="hint">Edit anything before adding. Untick cards you don't want. Markdown and $math$ work.</p>
    <div class="fc-list" id="fcNew">${list
      .map(
        (c, i) => `<div class="fc-row"><input type="checkbox" checked data-i="${i}" /><textarea data-f="front">${esc(c.front)}</textarea><textarea data-f="back">${esc(c.back)}</textarea><span></span></div>`,
      )
      .join('')}</div>
    <div class="modal-foot"><button data-close>Cancel</button><button class="primary" id="fcAdd">Add cards</button></div>`);
  $('#fcAdd').onclick = async () => {
    const picked = $$('#fcNew .fc-row')
      .filter((r) => $('input', r).checked)
      .map((r) => ({ front: $('[data-f=front]', r).value, back: $('[data-f=back]', r).value }))
      .filter((c) => c.front.trim() && c.back.trim());
    await addCards(picked);
    closeModal();
    toast(`Added ${picked.length} card${picked.length === 1 ? '' : 's'} · 🃏 Flashcards to review`);
  };
}

async function generateCards() {
  if (!els.editor.value.trim() && !hasInk(S.note?.ink)) return toast('Write some notes first.');
  const btn = $('#genCardsBtn');
  btn.disabled = true;
  btn.textContent = '🃏 Making flashcards…';
  try {
    await saveNow();
    const cards = await makeFlashcards({ course: S.course, sources: S.sources, note: S.note, focusIds: S.note.focusIds, sketch: await sketchImage() });
    if (!cards.length) toast('No flashcards suggested for these notes.');
    else cardEditor(cards, { title: `${cards.length} suggested flashcards` });
  } catch (e) {
    toast(e.message, { error: true, ms: 6000 });
  } finally {
    btn.disabled = false;
    btn.textContent = '🃏 Make flashcards from this lecture';
  }
}

function extractDefCards() {
  const re = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[\d:]+\]\s*)?(?:[⭐❓📌]\s*)?(.+?)\s+::\s+(.+)$/gmu;
  const have = new Set(S.cards.map((c) => c.front.toLowerCase()));
  const list = [];
  for (const m of `${els.editor.value}\n${S.note?.aiNotes || ''}`.matchAll(re)) {
    const front = m[1].replace(/\*\*/g, '').trim();
    if (!have.has(front.toLowerCase())) list.push({ front, back: m[2].trim() });
  }
  if (!list.length) return toast('No new "term :: definition" lines found. Write one like:  mitosis :: cell division into two identical cells');
  cardEditor(list, { title: `${list.length} cards from your notes` });
}

function flashcardsDialog() {
  const due = S.cards.filter((c) => c.due <= Date.now()).sort((a, b) => a.due - b.due);
  openModal(
    `<h2>Flashcards · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="row"><b>${due.length}</b> due · ${S.cards.length} total
       <span class="grow"></span>
       <button class="primary" id="fcStart" ${due.length ? '' : 'disabled'}>Review ${due.length ? due.length : ''} due</button>
       <button id="fcAll" ${S.cards.length ? '' : 'disabled'}>Cram all</button>
       <button id="fcNewBtn">＋ New card</button></div>
     <div id="fcBody"></div>`,
    { wide: true },
  );
  const body = $('#fcBody');
  const listView = () => {
    body.innerHTML = S.cards.length
      ? `<input type="search" id="fcFilter" placeholder="Filter cards…" style="width:100%" />
         <div class="fc-list">${S.cards
           .slice()
           .sort((a, b) => b.createdAt - a.createdAt)
           .map(
             (c) => `<div class="fc-row" data-id="${c.id}"><span class="muted" style="font-size:11px">${c.due <= Date.now() ? 'due' : 'in ' + Math.max(1, Math.round((c.due - Date.now()) / DAY)) + 'd'}</span><div class="md">${renderMarkdown(c.front)}</div><div class="md">${renderMarkdown(c.back)}</div><button class="icon-btn" data-del="${c.id}">🗑️</button></div>`,
           )
           .join('')}</div>`
      : '<p class="hint">No cards yet. In Assistant → Study tools, make cards from a lecture, or write lines like <code>term :: definition</code> in your notes.</p>';
    $('#fcFilter')?.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      $$('.fc-row', body).forEach((r) => (r.hidden = q && !r.textContent.toLowerCase().includes(q)));
    });
    $$('[data-del]', body).forEach(
      (b) =>
        (b.onclick = async () => {
          await store.del('cards', b.dataset.del);
          S.cards = S.cards.filter((c) => c.id !== b.dataset.del);
          renderDue();
          b.closest('.fc-row').remove();
        }),
    );
  };
  listView();
  $('#fcStart').onclick = () => reviewSession(due);
  $('#fcAll').onclick = () => reviewSession([...S.cards].sort(() => Math.random() - 0.5), { cram: true });
  $('#fcNewBtn').onclick = () => cardEditor([{ front: '', back: '' }], { title: 'New flashcard' });
}

function reviewSession(queue, { cram = false } = {}) {
  queue = queue.slice(0, 100);
  let i = 0;
  let flipped = false;
  let reviewed = 0;
  const body = $('#fcBody');
  const show = () => {
    if (!els.modal.open || !body.isConnected || !$('#fcBody')) return; // dialog was closed mid-review
    if (i >= queue.length) {
      body.innerHTML = `<div class="fc-stage"><h3>Done. ${reviewed} card${reviewed === 1 ? '' : 's'} reviewed.</h3><button data-close class="primary">Close</button></div>`;
      $('[data-close]', body).onclick = closeModal;
      renderDue();
      return;
    }
    const c = queue[i];
    body.innerHTML = `<div class="fc-stage">
      <div class="muted">${i + 1} / ${queue.length}${cram ? ' · cram (no scheduling)' : ''}</div>
      <div class="fc-card" id="fcCard"><div class="md">${renderMarkdown(c.front)}</div>${flipped ? `<div class="back md">${renderMarkdown(c.back)}</div>` : '<div class="muted" style="font-size:13px;margin-top:14px">Space / click to show answer</div>'}</div>
      ${flipped ? `<div class="fc-rate"><button data-g="1">1 · Again</button><button data-g="2">2 · Hard</button><button data-g="3" class="primary">3 · Good</button><button data-g="4">4 · Easy</button></div>` : ''}
    </div>`;
    $('#fcCard').onclick = () => {
      flipped = true;
      show();
    };
    $$('[data-g]', body).forEach((b) => (b.onclick = () => rate(Number(b.dataset.g))));
  };
  const rate = async (g) => {
    const c = queue[i];
    if (!cram) {
      schedule(c, g);
      await store.put('cards', c);
      if (g === 1) queue.push(c);
    }
    reviewed++;
    i++;
    flipped = false;
    show();
  };
  S.reviewKeyHandler = (e) => {
    if (!els.modal.open) return;
    if (e.key === ' ' && !flipped) {
      e.preventDefault();
      flipped = true;
      show();
    } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) rate(Number(e.key));
  };
  document.addEventListener('keydown', S.reviewKeyHandler);
  show();
}

// ---------- Misc dialogs ----------

function historyDialog() {
  const hist = [...(S.note.history || [])].reverse();
  openModal(`<h2>Earlier versions <button class="icon-btn" data-close>${icon('x')}</button></h2>
    ${hist.length ? '' : '<p class="hint">No earlier versions yet. A snapshot is kept every 10 minutes while you write, and before notes are replaced.</p>'}
    <div class="fc-list">${hist
      .map((v, i) => `<div class="row" style="border-bottom:1px solid var(--border);padding:6px 0"><span>${new Date(v.at).toLocaleString()}</span><span class="muted">${(v.content.match(/\S+/g) || []).length} words</span><span class="grow"></span><button data-i="${i}">Restore</button></div>`)
      .join('')}</div>`);
  $$('[data-i]', els.modalBody).forEach(
    (b) =>
      (b.onclick = async () => {
        const v = hist[Number(b.dataset.i)];
        S.note.history.push({ at: Date.now(), content: els.editor.value, html: els.editor.html });
        if (v.html) els.editor.load({ html: v.html });
        else els.editor.value = v.content;
        onEdit();
        await saveNow();
        closeModal();
        toast('Version restored (your previous text was saved as a version too).');
      }),
  );
}

function shortcutsDialog() {
  const rows = [
    ['Ctrl P', 'Command palette: run any command, open any lecture, search inside notes'],
    ['/', 'At the start of a line: insert a heading, checkbox, definition, table, math…'],
    ['Ctrl K', 'Ask the assistant (selected text comes along)'],
    ['Esc', 'Back to your notes from the Ask box'],
    ['Ctrl E', 'Explain the current line / selection'],
    ['Ctrl Shift U', 'Catch me up on the last few minutes'],
    ['Ctrl Shift D', 'Toggle Quick / Deep answers'],
    ['Ctrl ;', 'Insert timestamp'],
    ['Alt I · Alt Q · Alt A', 'Mark line ⭐ important · ❓ confusing · 📌 assignment/exam'],
    ['Alt D', 'Turn line into "term :: definition" (flashcard)'],
    ['Ctrl B · Ctrl I · Ctrl M', 'Bold · italic · math $…$'],
    ['Ctrl Alt 1/2/3', 'Heading level'],
    ['Tab · Shift Tab', 'Indent · outdent'],
    ['Ctrl Alt S', 'Start / pause class timer'],
    ['Ctrl Alt M', 'Start / stop recording + live transcript'],
    ['Ctrl Alt P', 'Play the recording at the timestamp on this line'],
    ['Ctrl Alt L', 'Live summary now'],
    ['Ctrl Alt I', 'Update the AI live notes now'],
    ['Ctrl Alt O', 'Switch assistant: Closed ⇄ Open'],
    ['Ctrl Alt D', 'Draw view (freehand) ⇄ back'],
    ['P · H · E · V', 'In Draw view: pen · highlighter · eraser · move images'],
    ['Ctrl Alt N', 'New lecture'],
    ['Ctrl Shift P', 'Cycle Write / Split / Read / Draw view'],
    ['Ctrl \\', 'Focus mode (hide everything but notes)'],
    ['Ctrl Alt B', 'Toggle sidebar'],
    ['Ctrl Alt J', 'Show / hide the assistant panel'],
    ['Ctrl Alt T', 'Dark mode on / off'],
    ['Ctrl Shift F', 'Search notes'],
    ['Alt 1 / 2 / 3', 'Switch panel tab: Assistant, Lecture, Sources'],
    ['Ctrl S', 'Save now (and to Drive if linked)'],
  ];
  openModal(`<h2>Keyboard shortcuts <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p class="hint">On a Mac, use ⌘ for Ctrl and ⌥ for Alt.</p>
    <div class="shortcuts">${rows.map(([k, d]) => `<span>${k.split(' · ').map((x) => x.split(' ').map((y) => `<kbd>${esc(y)}</kbd>`).join(' ')).join(' · ')}</span><span>${esc(d)}</span>`).join('')}</div>`);
}

function welcome() {
  $('.course-row').hidden = true;
  openModal(`<div class="welcome">
    <div class="welcome-mark">${icon('notebook', 30)}</div>
    <h2 style="justify-content:center">Welcome to Class Notes</h2>
    <p class="muted" style="text-align:center;margin:0">Notes, recordings and an assistant that knows your course, in one place.</p>
    <ol class="welcome-steps">
      <li><b>Create a course</b> and add its material from Google Drive or files.</li>
      <li><b>Press Record</b> in class. The lecture is recorded, transcribed and summarized as you go.</li>
      <li><b>Write</b> with full formatting, or switch to <b>Draw</b> to handwrite.</li>
      <li><b>Study</b> with flashcards, practice tests and a study plan before exams.</li>
    </ol></div>
    <div class="modal-foot"><button class="primary" id="welcomeGo">Create my first course</button></div>`);
  $('#welcomeGo').onclick = () => courseDialog();
}

// ---------- Getting-started checklist ----------

function setupSteps() {
  const s = getSettings();
  return [
    { done: !!s.anthropicKey, label: 'Add your Anthropic API key', run: () => settingsDialog() },
    { done: S.sources.length > 0 || (S.course?.driveFolders || []).length > 0, label: 'Add course material (Drive or files)', run: () => switchTab('sources') },
    { done: S.notes.some((n) => n.transcript?.length || n.hasAudio), label: 'Record a class', run: () => toast('Press Record at the top when the lecture starts.', { ms: 5000 }) },
    { done: S.notes.some((n) => n.chat?.length), label: 'Ask the assistant something (Ctrl+K)', run: focusAsk },
    { done: S.cards.length > 0, label: 'Make your first flashcards', run: () => switchTab('review') },
  ];
}

function renderSetup() {
  const card = $('#setupCard');
  const steps = setupSteps();
  const done = steps.filter((x) => x.done).length;
  if (!S.course || getSettings().setupDismissed || done === steps.length) return (card.hidden = true);
  card.hidden = false;
  card.innerHTML = `<div class="sc-head">Getting started <span class="muted" style="font-weight:400;margin-left:6px">${done}/${steps.length}</span><span class="grow"></span><button class="icon-btn" data-dismiss title="Hide this checklist">${icon('x', 14)}</button></div>
    <div class="sc-bar"><div style="width:${(done / steps.length) * 100}%"></div></div>
    ${steps.map((x, i) => `<button class="step ${x.done ? 'done' : ''}" data-i="${i}"><span class="dot">${x.done ? icon('check', 10) : ''}</span>${esc(x.label)}</button>`).join('')}`;
  card.onclick = (e) => {
    if (e.target.closest('[data-dismiss]')) {
      setSettings({ setupDismissed: true });
      return renderSetup();
    }
    const i = e.target.closest('[data-i]')?.dataset.i;
    if (i !== undefined) steps[Number(i)].run();
  };
}

// ---------- Lecture templates ----------

const TEMPLATES = {
  blank: { label: 'Blank', text: '' },
  cornell: { label: 'Cornell notes', text: '## Cues and questions\n- \n\n## Notes\n- \n\n## Summary (after class, in 3 sentences)\n' },
  outline: { label: 'Outline', text: '## Topic 1\n- \n\n## Topic 2\n- \n\n## Key terms\n- term :: definition\n\n## To review\n- [ ] \n' },
  lab: { label: 'Lab / practical', text: '## Aim\n\n## Method\n1. \n\n## Observations\n- \n\n## Results\n\n## Conclusion\n' },
  problems: { label: 'Problem class / math', text: '## Problem 1\n**Given:** \n**Find:** \n**Solution:**\n$$\n\n$$\n**Takeaway:** \n' },
  reading: { label: 'Reading / seminar', text: '**Source:** \n\n## Main argument\n\n## Key points\n- \n\n## Quotes (with page)\n> \n\n## My questions\n- ❓ \n' },
};

// ---------- Closed / Open assistant mode ----------

const aiMode = () => S.course?.aiMode || getSettings().aiMode || 'open';

async function setAiMode(mode) {
  if (!S.course || !AI_MODES[mode]) return;
  S.course.aiMode = mode;
  await store.put('courses', S.course);
  renderMode();
}

/** The mode for questions you ask: switching Web on lets answers go beyond the course material. */
const askMode = () => (getSettings().webSearch ? 'open' : aiMode());

function renderMode() {
  const m = aiMode();
  const web = !!getSettings().webSearch;
  $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  $('#webBtn').classList.toggle('on', web);
  $('#webBtn').setAttribute('aria-pressed', String(web));
  $('#askHint').textContent = web ? 'Course material + general knowledge + web search' : m === 'closed' ? 'Closed: course material only' : 'Open: course material + general knowledge';
  els.askInput.placeholder = m === 'closed' ? 'Ask about your course material…' : 'Ask about the course…';
}

// ---------- Freehand drawing ----------

const INK_COLORS = ['#1b1d24', '#d92d4f', '#2563eb', '#16a34a', '#facc15', '#7c3aed'];
let sketchCache = { key: null, url: null };
let inkVersion = 0;
let inkDirty = null;
const inkSave = debounce(() => {
  const n = inkDirty;
  inkDirty = null;
  if (n) store.put('notes', n).then(() => S.note === n && renderNoteList());
}, 700);

const ink = new InkCanvas($('#inkScroll'), {
  onChange: (data) => {
    if (!S.note) return;
    S.note.ink = data;
    S.note.updatedAt = Date.now();
    inkVersion++;
    inkDirty = S.note;
    inkSave();
  },
  getPenOnly: () => getSettings().penOnly,
});
ink.onSelect = (it) => ($('#inkDelImg').hidden = !it);

/** The current lecture's sketch page as a JPEG data URL (cached until it changes), or null. */
async function sketchImage() {
  if (!S.note || !hasInk(S.note.ink)) return null;
  const key = `${S.note.id}:${inkVersion}`;
  if (sketchCache.key !== key) sketchCache = { key, url: await ink.exportImage() };
  return sketchCache.url;
}

function renderInkBar() {
  const s = getSettings();
  ink.setTool(s.inkTool);
  // The highlighter keeps its own color (yellow by default) so it never comes out as a grey smear.
  const color = s.inkTool === 'hl' ? s.inkHlColor : s.inkColor;
  ink.color = color;
  ink.width = s.inkWidth;
  $$('#inkTools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === s.inkTool));
  $$('#inkColors button').forEach((b) => b.classList.toggle('active', b.dataset.color === color));
  $('#inkWidth').value = s.inkWidth;
  $('#inkPenOnly').classList.toggle('on', !!s.penOnly);
  $('#inkBg').value = ink.data.bg || 'lined';
  ink.applyTouchMode();
}

async function addInkImage(file) {
  if (!file?.type?.startsWith('image/')) return;
  try {
    ink.setTool('move');
    setSettings({ inkTool: 'move' });
    renderInkBar();
    ink.selected = await ink.addImage(await fileToDataUrl(file));
    ink.drawLive();
    $('#inkDelImg').hidden = false;
    toast('Image added. Drag to move, drag the corner to resize, then pick the pen to annotate.');
  } catch (e) {
    toast(e.message, { error: true });
  }
}

async function inkToText() {
  const img = await sketchImage();
  if (!img) return toast('Nothing drawn on this page yet.');
  openModal(
    `<h2>Handwriting to text <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="md" id="htOut"><p class="muted">Reading your handwriting…</p></div>
     <div class="modal-foot"><button data-close>Close</button><button class="primary" id="htInsert" disabled>↳ Add to my typed notes</button></div>`,
    { wide: true },
  );
  const out = $('#htOut');
  try {
    const r = await readHandwriting({ course: S.course, image: img, onUpdate: ({ text }) => out.isConnected && (out.innerHTML = renderMarkdown(text || '…')) });
    const btn = $('#htInsert');
    if (!btn) return;
    btn.disabled = false;
    btn.onclick = () => {
      closeModal();
      setView('edit');
      els.editor.appendBlock(`## From my handwritten page\n${r.text.trim()}`);
      toast('Added to your typed notes');
    };
  } catch (e) {
    if (out.isConnected) out.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
  }
}

function inkKeys(e, mod, k) {
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable]')) return false;
  if (mod && k === 'z') ink[e.shiftKey ? 'redo' : 'undo']();
  else if (mod && k === 'y') ink.redo();
  else if (!mod && !e.altKey && { p: 'pen', h: 'hl', e: 'eraser', v: 'move' }[k]) {
    setSettings({ inkTool: { p: 'pen', h: 'hl', e: 'eraser', v: 'move' }[k] });
    renderInkBar();
  } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && ink.selected) {
    ink.deleteSelected();
    $('#inkDelImg').hidden = true;
  } else return false;
  e.preventDefault();
  return true;
}

function wireInk() {
  $('#inkColors').innerHTML = INK_COLORS.map((c) => `<button data-color="${c}" style="--c:${c}" title="${c}"></button>`).join('');
  $('#inkTools').onclick = (e) => {
    const t = e.target.closest('button')?.dataset.tool;
    if (!t) return;
    setSettings({ inkTool: t });
    renderInkBar();
  };
  $('#inkColors').onclick = (e) => {
    const c = e.target.closest('button')?.dataset.color;
    if (!c) return;
    const tool = getSettings().inkTool;
    const patch = tool === 'hl' ? { inkHlColor: c } : { inkColor: c };
    if (!['pen', 'hl'].includes(tool)) patch.inkTool = 'pen';
    setSettings(patch);
    renderInkBar();
  };
  $('#inkWidth').oninput = (e) => {
    setSettings({ inkWidth: Number(e.target.value) });
    ink.width = Number(e.target.value);
  };
  $('#inkUndo').onclick = () => ink.undo();
  $('#inkRedo').onclick = () => ink.redo();
  $('#inkBg').onchange = (e) => ink.setBackground(e.target.value);
  $('#inkImage').onchange = (e) => {
    addInkImage(e.target.files[0]);
    e.target.value = '';
  };
  $('#inkDelImg').onclick = () => {
    ink.deleteSelected();
    $('#inkDelImg').hidden = true;
  };
  $('#inkToText').onclick = inkToText;
  $('#inkAsk').onclick = () => {
    if (!hasInk(S.note?.ink)) return toast('Draw or write something first.');
    setAskSelection('');
    switchTab('ask');
    els.askInput.placeholder = 'Ask about your sketch page… (it is sent along while you are in Draw view)';
    els.askInput.focus();
  };
  $('#inkPenOnly').onclick = () => {
    setSettings({ penOnly: !getSettings().penOnly });
    renderInkBar();
    toast(getSettings().penOnly ? 'Pen-only: only a stylus draws, fingers scroll.' : 'Fingers and mouse draw too.');
  };
  $('#inkExport').onclick = async () => {
    const url = await ink.exportImage({ type: 'image/png', maxSide: 3000 });
    if (!url) return toast('Nothing drawn yet.');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName(`${S.note.date} ${S.note.title}`)} sketch.png`;
    a.click();
  };
  $('#inkClear').onclick = () => {
    if (!hasInk(ink.data)) return;
    if (confirm('Clear this page? (You can undo with Ctrl+Z.)')) ink.clear();
  };
  document.addEventListener('paste', (e) => {
    if (getSettings().viewMode !== 'draw' || els.modal.open) return;
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      addInkImage(file);
    }
  });
  const sc = $('#inkScroll');
  sc.addEventListener('dragover', (e) => e.preventDefault());
  sc.addEventListener('drop', (e) => {
    e.preventDefault();
    addInkImage([...e.dataTransfer.files].find((f) => f.type.startsWith('image/')));
  });
  renderInkBar();
}

// ---------- Audio recording & playback ----------

async function startRecorder(note) {
  if (S.recorder) return; // never two recordings at once
  const rec = new AudioRecorder({
    onSave: async (seg) => {
      if (S.discardedAudio?.has(seg.id)) return;
      await store.put('audio', seg);
      if (S.discardedAudio?.has(seg.id)) return;
      if (!note.hasAudio) {
        note.hasAudio = true;
        await store.put('notes', note);
        if (S.note === note) renderNoteList();
      }
      if (S.note === note) {
        S.audio = S.audio.filter((a) => a.id !== seg.id).concat(seg).sort((a, b) => a.startedAt - b.startedAt);
        renderRecordings();
        // The player holds a saved copy of the recording so far: swap in the longer one while it is paused.
        const p = $('#player');
        if (S.playerSeg?.id === seg.id && p.paused) {
          const at = p.currentTime;
          const ended = p.ended;
          loadSeg(seg).then((pl) => { if (!ended) pl.currentTime = at; }).catch(() => {});
        }
      }
    },
    onLevel: (v) => {
      $('#recLevel').style.width = `${Math.round(v * 100)}%`;
      if (v > 0.2) S.soundTicks = (S.soundTicks || 0) + 1;
    },
  });
  S.recorder = rec;
  $('#recState').hidden = false;
  renderMicState(true);
  try {
    await rec.start({ id: uid(), courseId: note.courseId, noteId: note.id, startElapsed: elapsed() }, S.micStream);
    // If the microphone feed ever drops (device change, the browser ending it), keep recording on a fresh one.
    rec.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (S.recorder !== rec || !S.micActive || S.micNote !== note) return;
      S.micStream = null;
      Promise.resolve(stopRecorder()).finally(() => S.micActive && S.micNote === note && startRecorder(note));
      toast('The microphone feed dropped; recording continues in a new part.');
    });
  } catch (e) {
    if (S.recorder === rec) S.recorder = null;
    $('#recState').hidden = true;
    if (!micOn()) renderMicState(false);
    toast(/denied|NotAllowed/i.test(`${e.name} ${e.message}`) ? 'Microphone access was blocked, so the lecture is not being recorded.' : `Could not start recording: ${e.message}`, { error: true, ms: 6000 });
  }
}

function stopRecorder() {
  const r = S.recorder;
  S.recorder = null;
  $('#recState').hidden = true;
  // Accidental taps make useless 1-second parts: drop anything shorter than 3 seconds.
  return r?.stop().then(async (seg) => {
    if (!seg || seg.duration >= 3000) return;
    (S.discardedAudio ||= new Set()).add(seg.id);
    await store.del('audio', seg.id);
    S.audio = S.audio.filter((a) => a.id !== seg.id);
    renderRecordings();
  });
}

async function loadAudio(note) {
  const list = (await store.byNote('audio', note.id)).sort((a, b) => a.startedAt - b.startedAt);
  if (S.note !== note) return;
  S.audio = list;
  renderRecordings();
  if (list.length && getSettings().viewMode !== 'edit') renderPreview();
}

function renderRecordings() {
  updateCounts();
  const box = $('#recBox');
  box.hidden = !S.audio.length;
  if (!S.audio.length) {
    $('#player').removeAttribute('src');
    S.playerSeg = null;
    return;
  }
  const total = S.audio.reduce((a, x) => a + (x.duration || 0), 0);
  $('#recTotal').textContent = S.audio.length > 1 ? `${S.audio.length} · ${fmtClock(total)} total` : `${fmtClock(total)}`;
  $('#recList').innerHTML = S.audio
    .map(
      (a, i) => `<div class="row rec-item ${S.playerSeg?.id === a.id ? 'active' : ''}"><button class="link" data-play="${i}" title="Each time you start recording (or resume the class) a new recording begins. Playback continues into the next one automatically.">▶ ${new Date(a.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</button><span class="muted">${fmtClock(a.duration || 0)} long · class time ${fmtClock(a.startElapsed || 0)}</span><span class="grow"></span><button class="icon-btn" data-delrec="${i}" title="Delete this recording">🗑️</button></div>`,
    )
    .join('');
}

const waitFor = (el, ev, ms = 4000) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    el.addEventListener(ev, () => (clearTimeout(t), resolve()), { once: true });
  });

async function loadSeg(seg) {
  const p = $('#player');
  if (S.playerSeg?.id === seg.id && S.playerSegDur === seg.duration) return p;
  if (S.audioUrl) URL.revokeObjectURL(S.audioUrl);
  S.audioUrl = URL.createObjectURL(seg.blob);
  S.playerSeg = seg;
  S.playerSegDur = seg.duration;
  p.src = S.audioUrl;
  await waitFor(p, 'loadedmetadata');
  // Recordings from MediaRecorder have no duration header; this makes the browser index the file so seeking works.
  if (!isFinite(p.duration)) {
    p.currentTime = 1e101;
    await waitFor(p, 'durationchange', 3000);
    p.currentTime = 0;
  }
  renderRecordings();
  return p;
}

async function playSeg(seg, offsetSec) {
  $('#recBox').open = true;
  const p = await loadSeg(seg);
  p.currentTime = Math.max(0, offsetSec);
  p.play().catch(() => {});
  if (getSettings().rightTab !== 'transcript') switchTab('transcript');
}

/** Play from a class-timer position (ms). Returns false if no recording covers it. */
function playAt(ms) {
  const seg = S.audio.find((a) => ms >= (a.startElapsed || 0) - 2000 && ms <= (a.startElapsed || 0) + (a.duration || 0));
  if (!seg) return false;
  playSeg(seg, (ms - (seg.startElapsed || 0)) / 1000 - 2);
  return true;
}

/** Play from a wall-clock time (transcript lines). */
function playWall(at) {
  const seg = S.audio.find((a) => at >= a.startedAt - 8000 && at <= a.startedAt + (a.duration || 0));
  if (!seg) return false;
  playSeg(seg, (at - seg.startedAt) / 1000);
  return true;
}

const TS_RE = /\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]/g;
const clockToMs = (h, m, s) => ((Number(h) || 0) * 3600 + Number(m) * 60 + Number(s)) * 1000;

/** In the Read view, make [mm:ss] timestamps clickable to replay the lecture from there. */
function linkTimestamps(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('code, pre, .katex') ? NodeFilter.FILTER_REJECT : TS_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    TS_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of node.nodeValue.matchAll(TS_RE)) {
      frag.append(node.nodeValue.slice(last, m.index));
      const b = document.createElement('button');
      b.className = 'ts-link';
      b.textContent = `▶ ${m[0].slice(1, -1)}`;
      b.title = 'Play the recording from here';
      b.dataset.ms = clockToMs(m[1], m[2], m[3]);
      frag.append(b);
      last = m.index + m[0].length;
    }
    frag.append(node.nodeValue.slice(last));
    node.replaceWith(frag);
  }
  TS_RE.lastIndex = 0;
}

function playCurrentLine() {
  if (!S.audio.length) return toast('No recording for this lecture yet. Press Record in class.');
  const before = `${els.editor.textBeforeCursor()} ${els.editor.currentLine()}`;
  const all = [...before.matchAll(TS_RE)];
  TS_RE.lastIndex = 0;
  const m = all[all.length - 1];
  if (!m) return toast('No [mm:ss] timestamp on or above this line.');
  if (!playAt(clockToMs(m[1], m[2], m[3]))) toast('No recording covers that timestamp.');
}

function wireRecordings() {
  $('#recList').onclick = async (e) => {
    const play = e.target.closest('[data-play]');
    const del = e.target.closest('[data-delrec]');
    if (play) playSeg(S.audio[Number(play.dataset.play)], 0);
    else if (del) {
      const seg = S.audio[Number(del.dataset.delrec)];
      if (!confirm('Delete this recording? This cannot be undone.')) return;
      if (S.recorder?.segment?.id === seg.id) return toast('Stop recording first.');
      await store.del('audio', seg.id);
      S.audio = S.audio.filter((a) => a.id !== seg.id);
      if (S.playerSeg?.id === seg.id) S.playerSeg = null;
      if (!S.audio.length) {
        S.note.hasAudio = false;
        persistNote();
        renderNoteList();
      }
      renderRecordings();
    }
  };
  // Play the lecture straight through: when one recording ends, continue with the next.
  $('#player').addEventListener('ended', () => {
    // Still recording this one? Grab everything recorded so far and keep playing from here.
    const r = S.recorder;
    if (r?.segment && r.segment.id === S.playerSeg?.id) {
      r.flush();
      const seg = { ...r.segment };
      const at = $('#player').currentTime;
      if (seg.blob && seg.duration > (S.playerSegDur || 0) + 1000)
        loadSeg(seg).then((pl) => {
          pl.currentTime = at;
          pl.play().catch(() => {});
        });
      return;
    }
    const i = S.audio.findIndex((a) => a.id === S.playerSeg?.id);
    if (i >= 0 && S.audio[i + 1]) playSeg(S.audio[i + 1], 0);
  });
  $('#rateSeg').onclick = (e) => {
    const r = e.target.closest('[data-rate]')?.dataset.rate;
    if (!r) return;
    $('#player').playbackRate = Number(r);
    $$('#rateSeg button').forEach((b) => b.classList.toggle('active', b.dataset.rate === r));
  };
  $('#rateSeg button').classList.add('active');
  $('#recDownload').onclick = () => {
    const seg = S.playerSeg || S.audio[0];
    if (!seg) return;
    const ext = /mp4/.test(seg.mime) ? 'm4a' : /ogg/.test(seg.mime) ? 'ogg' : 'webm';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(seg.blob);
    a.download = `${safeName(`${S.note.date} ${S.note.title}`)} part ${S.audio.indexOf(seg) + 1}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
  els.preview.addEventListener('click', (e) => {
    const b = e.target.closest('.ts-link');
    if (b && !playAt(Number(b.dataset.ms))) toast('No recording covers that timestamp.');
  });
}

// ---------- AI live notes (in the notes page) ----------

/** The lecture's notes for export: my notes, then the AI live notes. */
function fullMarkdown(n) {
  const mine = n.content || '';
  return n.aiNotes?.trim() ? `${mine.trimEnd()}\n\n---\n\n## AI notes\n\n${n.aiNotes.trim()}\n` : mine;
}

const wordCount = (lines) => lines.reduce((a, t) => a + (t.text.match(/\S+/g) || []).length, 0);
const persistAiNotes = debounce((note) => store.put('notes', note).then(() => S.note === note && renderNoteList()), 600);

function aiVisible() {
  return getSettings().viewMode === 'ai';
}

function aiInline() {
  return getSettings().aiNotesPlace !== 'separate';
}

/** One page: hide the AI notes view unless this lecture still has a separate AI page; offer to merge it. */
function renderAiPlace() {
  const n = S.note;
  if (!n) return;
  const has = !!n.aiNotes?.trim();
  $('#aiMoveIn').hidden = !els.editor.hasAiBlocks;
  $('#mergeBar').hidden = !(aiInline() && has) || (getSettings().viewMode || 'edit') !== 'edit';
}

function renderAiNotes() {
  const n = S.note;
  if (!n) return;
  renderAiPlace();
  const s = getSettings();
  const view = s.aiNotesView === 'edit' ? 'edit' : 'read';
  $$('#aiViewSeg button').forEach((b) => b.classList.toggle('active', b.dataset.aiview === view));
  $('#aiAuto').checked = !!s.aiNotesAuto;
  $('#aiWide').classList.toggle('on', !!s.aiOnly);
  const read = $('#aiRead');
  const edit = $('#aiEdit');
  read.hidden = view !== 'read';
  edit.hidden = view !== 'edit';
  if (view === 'read') {
    read.innerHTML = n.aiNotes?.trim()
      ? renderMarkdown(n.aiNotes)
      : `<div class="ai-placeholder"><p><b>The AI writes your lecture notes here as the class happens.</b></p>
         <p>Press Record to record and transcribe. About every ${s.aiNotesEvery} seconds, the newest part of the lecture is turned into formatted notes: headings per topic, bullets, <b>key terms</b>, definitions (they become flashcards), formulas and ⭐ important points.</p>
         <p>Edit anything with <b>Edit</b>. The AI only ever adds to the end, so your changes are kept, and it follows your edits when it continues.</p></div>`;
    if (S.audio.length) linkTimestamps(read);
  } else if (edit.value !== (n.aiNotes || '')) {
    edit.value = n.aiNotes || '';
    autoSizeAiEdit();
  }
  renderAiStatus();
}

function autoSizeAiEdit() {
  const edit = $('#aiEdit');
  const body = $('#aiBody');
  const top = body.scrollTop;
  edit.style.height = 'auto';
  edit.style.height = `${edit.scrollHeight + 4}px`;
  body.scrollTop = top;
}

function renderAiStatus() {
  const n = S.note;
  const el = $('#aiStatus');
  if (!n || !el) return;
  const inl = $('#aiInline');
  if (inl) {
    const show = aiInline() && getSettings().aiNotesAuto && (S.transcriber || (S.aiBusy && S.aiNote === n));
    inl.hidden = !show;
    if (show) {
      const wait = Math.max(0, Math.ceil(((S.aiLastRun || S.aiMicAt || Date.now()) + getSettings().aiNotesEvery * 1000 - Date.now()) / 1000));
      inl.textContent = S.aiBusy && S.aiNote === n ? 'AI is adding notes…' : `AI notes in ${wait}s`;
      inl.classList.toggle('busy', !!(S.aiBusy && S.aiNote === n));
    }
  }
  renderAiRow();
  el.classList.toggle('busy', !!S.aiBusy);
  if (S.aiBusy && S.aiNote === n) return (el.textContent = 'Writing…');
  if (S.aiError) return (el.textContent = S.aiError);
  const s = getSettings();
  const fresh = n.transcript.filter((t) => t.at > (n.aiNotesUntil || 0));
  if (!S.transcriber) {
    el.textContent = fresh.length ? `${wordCount(fresh)} new words in the transcript · ⟳ to write them up` : n.aiNotes?.trim() ? 'Up to date' : '';
    return;
  }
  if (!s.aiNotesAuto) return (el.textContent = 'Auto is off · ⟳ to update');
  const wait = Math.max(0, Math.ceil(((S.aiLastRun || S.aiMicAt || Date.now()) + s.aiNotesEvery * 1000 - Date.now()) / 1000));
  el.textContent = `Listening · ${wordCount(fresh)} new words${wait ? ` · next update in ${wait}s` : ''}`;
}

/** The "AI writes notes with me" switch and status at the top of the Lecture tab. */
function renderAiRow() {
  const s = getSettings();
  const n = S.note;
  const st = $('#aiRowStatus');
  if (!st || !n) return;
  $('#aiAutoLecture').checked = !!s.aiNotesAuto;
  const fresh = n.transcript.filter((t) => t.at > (n.aiNotesUntil || 0));
  let text;
  if (!s.anthropicKey) text = 'needs your Anthropic API key (Settings)';
  else if (S.aiBusy && S.aiNote === n) text = 'writing…';
  else if (S.aiError) text = S.aiError;
  else if (!S.transcriber) text = s.aiNotesAuto ? 'starts when you record' : 'off';
  else if (!s.aiNotesAuto) text = 'off · press Write now';
  else {
    const wait = Math.max(0, Math.ceil(((S.aiLastRun || S.aiMicAt || Date.now()) + s.aiNotesEvery * 1000 - Date.now()) / 1000));
    const words = wordCount(fresh);
    text = words < 15 ? `listening… (${words} new words)` : wait ? `next update in ${wait}s` : 'updating…';
  }
  st.textContent = text;
  st.title = text;
  $('#aiDetail').value = s.aiNotesDetail || 'brief';
  st.classList.toggle('busy', !!(S.aiBusy && S.aiNote === n));
  $('#aiRowNow').disabled = !!S.aiBusy || !fresh.length;
}

/** Turn the newest transcript lines into notes and append them. */
async function runAiNotes({ note = S.note, manual = false, minWords = 1, rewrite = false } = {}) {
  if (!note || S.aiBusy) return manual && S.aiBusy && toast('The AI is already writing…');
  if (!getSettings().anthropicKey) {
    if (manual) toast('Add your Anthropic API key in Settings first.', { error: true });
    return;
  }
  const since = rewrite ? 0 : note.aiNotesUntil || 0;
  let fresh = note.transcript.filter((t) => t.at > since);
  if (!fresh.length || wordCount(fresh) < minWords) {
    if (manual) toast(note.transcript.length ? 'Nothing new in the transcript since the last update.' : 'No transcript yet: press Record to record and transcribe the lecture.');
    return;
  }
  // Very long backlogs (e.g. rewrite) are done in chunks so each part gets proper attention.
  if (fresh.length > 400) fresh = fresh.slice(0, 400);
  const inline = aiInline() && !rewrite;
  S.aiBusy = true;
  S.aiNote = note;
  S.aiError = '';
  S.aiAbort = new AbortController();
  renderAiStatus();
  const pending = $('#aiPending');
  const body = $('#aiBody');
  let raf;
  try {
    const r = await liveNotes({
      course: S.course,
      sources: S.sources,
      note: { ...note, content: S.note === note ? els.editor.value : note.content },
      existing: inline ? (S.note === note ? els.editor.value : note.content) : rewrite ? '' : note.aiNotes || '',
      inline,
      fresh,
      detail: rewrite ? 'balanced' : getSettings().aiNotesDetail,
      focusIds: note.focusIds,
      aiMode: aiMode(),
      signal: S.aiAbort.signal,
      onUpdate: ({ text }) => {
        if (S.note !== note || inline) return;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const stick = body.scrollHeight - body.scrollTop - body.clientHeight < 120;
          const show = text && !/^\(nothing new/i.test(text.trim());
          pending.hidden = !show;
          if (show) pending.innerHTML = renderMarkdown(text);
          if (stick) body.scrollTop = body.scrollHeight;
        });
      },
    });
    cancelAnimationFrame(raf);
    pending.hidden = true;
    pending.innerHTML = '';
    let out = r.text.trim();
    if (r.stopReason === 'refusal') out = '';
    if (/^\(nothing new\)\s*$/i.test(out)) out = '';
    if (inline) {
      note.aiNotesUntil = fresh.at(-1).at;
      if (out && S.note === note) {
        els.editor.insertAiNotes(out);
        await saveNow();
      } else if (out) {
        note.aiPending = `${note.aiPending || ''}\n\n${out}`;
        note.updatedAt = Date.now();
        await store.put('notes', note);
      } else await store.put('notes', note);
      if (note.transcript.some((t) => t.at > note.aiNotesUntil) && fresh.length === 400) setTimeout(() => runAiNotes({ note, minWords: 1 }), 200);
      return;
    }
    const base = rewrite ? '' : note.aiNotes || ''; // includes any edits made while the AI was writing
    let add = '';
    if (out) add = (base && !base.endsWith('\n') ? '\n' : '') + (base.trim() && /^#/.test(out) ? '\n' : '') + out + '\n';
    note.aiNotes = base + add;
    note.aiNotesUntil = fresh.at(-1).at;
    note.updatedAt = Date.now();
    await store.put('notes', note);
    if (S.note === note) {
      const edit = $('#aiEdit');
      if (!edit.hidden && add && !rewrite) {
        edit.setRangeText(add, edit.value.length, edit.value.length, 'preserve'); // keeps your cursor where it is
        autoSizeAiEdit();
      }
      renderAiNotes();
      if (add && !aiVisible()) $('.note-head [data-view=ai]').classList.add('dot');
      renderNoteList();
    }
    // More backlog left (rewrite / long gap): keep going.
    if (note.transcript.some((t) => t.at > note.aiNotesUntil) && (rewrite || fresh.length === 400)) setTimeout(() => runAiNotes({ note, minWords: 1 }), 200);
  } catch (e) {
    cancelAnimationFrame(raf);
    pending.hidden = true;
    if (!e.aborted) {
      S.aiError = `${e.message} (will retry)`;
      if (manual) toast(e.message, { error: true, ms: 6000 });
    }
  } finally {
    S.aiBusy = false;
    S.aiAbort = null;
    S.aiLastRun = Date.now();
    renderAiStatus();
  }
}

function aiNotesTick() {
  const s = getSettings();
  const n = S.note;
  if (!S.transcriber) S.aiMicAt = 0;
  else if (!S.aiMicAt) S.aiMicAt = Date.now();
  renderAiStatus();
  if (!n || !S.transcriber || !s.aiNotesAuto || S.aiBusy) return;
  const last = Math.max(S.aiLastRun || 0, S.aiMicAt || 0);
  if (Date.now() - last < s.aiNotesEvery * 1000) return;
  const fresh = n.transcript.filter((t) => t.at > (n.aiNotesUntil || 0));
  if (wordCount(fresh) >= 15) runAiNotes({ note: n });
}

function wireAiNotes() {
  $('#aiViewSeg').onclick = (e) => {
    const v = e.target.closest('[data-aiview]')?.dataset.aiview;
    if (!v) return;
    setSettings({ aiNotesView: v });
    renderAiNotes();
    if (v === 'edit') {
      autoSizeAiEdit();
      $('#aiEdit').focus();
    }
  };
  $('#aiEdit').addEventListener('input', () => {
    if (!S.note) return;
    S.note.aiNotes = $('#aiEdit').value;
    S.note.updatedAt = Date.now();
    autoSizeAiEdit();
    persistAiNotes(S.note);
  });
  // Double-click the formatted notes to start editing.
  $('#aiRead').addEventListener('dblclick', () => {
    if (!S.note?.aiNotes?.trim()) return;
    setSettings({ aiNotesView: 'edit' });
    renderAiNotes();
    autoSizeAiEdit();
    $('#aiEdit').focus();
  });
  $('#aiRead').addEventListener('click', (e) => {
    const b = e.target.closest('.ts-link');
    if (b && !playAt(Number(b.dataset.ms))) toast('No recording covers that timestamp.');
  });
  $('#aiAuto').onchange = (e) => {
    setSettings({ aiNotesAuto: e.target.checked });
    renderAiStatus();
  };
  $('#aiAutoLecture').onchange = (e) => {
    setSettings({ aiNotesAuto: e.target.checked });
    if (e.target.checked && !getSettings().anthropicKey) toast('Add your Anthropic API key in Settings so the AI can write notes.', { ms: 6000 });
    $('#aiAuto').checked = e.target.checked;
    renderAiStatus();
  };
  $('#aiRowNow').onclick = () => runAiNotes({ manual: true });
  // Recordings and Live summary fold away; their open/closed state is remembered.
  for (const [id, key, def] of [['#recBox', 'cnt-rec-open', false], ['#liveBox', 'cnt-live-open', true]]) {
    const d = $(id);
    let v = null;
    try { v = localStorage.getItem(key); } catch {}
    d.open = v === null ? def : v === '1';
    d.addEventListener('toggle', () => { try { localStorage.setItem(key, d.open ? '1' : '0'); } catch {} });
  }
  // Drag the bar above the transcript to share the space between the boxes above and the transcript.
  const top = $('#lectureTop');
  const setTopH = (px) => {
    top.style.maxHeight = px == null ? '' : `${Math.max(0, Math.round(px))}px`;
  };
  try { const v = localStorage.getItem('cnt-lecture-top'); if (v) setTopH(Number(v)); } catch {}
  const split = $('#lectureSplit');
  split.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const h0 = top.getBoundingClientRect().height;
    const full = top.scrollHeight;
    split.classList.add('drag');
    const move = (ev) => setTopH(Math.min(full, h0 + ev.clientY - y0));
    const up = () => {
      split.removeEventListener('pointermove', move);
      split.classList.remove('drag');
      try { localStorage.setItem('cnt-lecture-top', String(top.getBoundingClientRect().height)); } catch {}
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', up, { once: true });
  });
  split.ondblclick = () => {
    setTopH(null);
    try { localStorage.removeItem('cnt-lecture-top'); } catch {}
  };
  $('#aiRowStatus').onclick = () => !getSettings().anthropicKey && settingsDialog();
  $('#aiDetail').onchange = (e) => {
    setSettings({ aiNotesDetail: e.target.value });
    toast({ brief: 'AI notes: brief, main points only', balanced: 'AI notes: balanced, points and key details', detailed: 'AI notes: detailed, everything said' }[e.target.value]);
  };
  // The transcript scrolls in its own box under the buttons; offer a jump back to the newest line.
  const ts = $('#transcriptScroll');
  ts.addEventListener('scroll', () => ($('#toLatest').hidden = ts.scrollHeight - ts.scrollTop - ts.clientHeight < 80));
  $('#toLatest').onclick = () => ts.scrollTo({ top: ts.scrollHeight, behavior: 'smooth' });
  const trs = $('#trSearch');
  trs.oninput = () => {
    S.trQuery = trs.value;
    markTranscriptHits();
    if (!trs.value) ts.scrollTop = ts.scrollHeight;
    else $('#transcript .ph.hit')?.scrollIntoView({ block: 'center' });
  };
  trs.onkeydown = (e) => {
    if (e.key === 'Escape') (trs.value = ''), trs.oninput();
    if (e.key === 'Enter') {
      // Enter jumps to the next match.
      const all = $$('#transcript .ph.hit');
      if (!all.length) return;
      S.trHitIdx = ((S.trHitIdx ?? -1) + (e.shiftKey ? -1 : 1) + all.length) % all.length;
      all.forEach((x, k) => x.classList.toggle('cur', k === S.trHitIdx));
      all[S.trHitIdx].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };
  $('#trSearchClear').onclick = () => ((trs.value = ''), trs.oninput(), trs.focus());
  $('#aiNow').onclick = () => runAiNotes({ manual: true });
  $('#aiWide').onclick = () => {
    setSettings({ aiOnly: !getSettings().aiOnly });
    setView('ai');
  };
  const menu = $('#aiMenu');
  $('#aiMore').onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  document.addEventListener('click', () => (menu.hidden = true));
  menu.onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.ai;
    menu.hidden = true;
    const n = S.note;
    if (!a || !n) return;
    if (a === 'merge') mergeIntoNotes();
    else if (a === 'copy') addAiBelow();
    else if (a === 'replace') {
      if (!n.aiNotes?.trim()) return toast('No AI notes yet.');
      if (!confirm('Replace your own notes with the AI notes? Your current notes are kept in ⋯ → Restore earlier version.')) return;
      n.history.push({ at: Date.now(), content: els.editor.value });
      els.editor.value = n.aiNotes;
      onEdit();
      await saveNow();
      toast('Done. ⋯ → Restore earlier version to undo.');
    } else if (a === 'redo') {
      if (!n.transcript.length) return toast('No transcript to rewrite from.');
      if (n.aiNotes?.trim() && !confirm('Rewrite the AI notes from the whole transcript? Your edits to the AI notes will be replaced (the current version is copied into ⋯ → Restore earlier version of your notes).')) return;
      if (n.aiNotes?.trim()) n.history.push({ at: Date.now(), content: `## AI notes (before rewrite)\n${n.aiNotes}` });
      runAiNotes({ note: n, manual: true, rewrite: true });
    } else if (a === 'clear') {
      if (!n.aiNotes?.trim()) return;
      if (!confirm('Clear the AI notes for this lecture? New notes will continue from the next part of the lecture.')) return;
      n.history.push({ at: Date.now(), content: `## AI notes (cleared)\n${n.aiNotes}` });
      n.aiNotes = '';
      await store.put('notes', n);
      renderAiNotes();
      renderNoteList();
    }
  };
}


// ---------- Live AI summary ----------

function renderLive() {
  const s = getSettings();
  $('#liveAuto').checked = !!s.liveSummaryAuto && s.liveSummaryMinutes > 0;
  $('#liveEvery').value = s.liveSummaryMinutes || 5;
  const list = $('#liveList');
  const items = S.note?.liveSummaries || [];
  $('#liveHint').hidden = items.length > 0;
  list.innerHTML = '';
  if (S.liveBusy && S.liveNote === S.note) list.appendChild(h('<div class="live-card busy"><span class="typing muted">Summarizing the latest part of the lecture…</span></div>'));
  items
    .map((it, i) => [it, i])
    .reverse()
    .forEach(([it, i]) => list.appendChild(liveCard(it, i)));
}

function liveCard(it, idx) {
  it.used ||= { terms: [], add: [] };
  const el = h(`<div class="live-card">
    <div class="live-head"><span class="ts">${esc(it.from)}–${esc(it.to)}</span><span class="grow"></span>
      <button class="icon-btn" data-a="insert" title="Insert into notes">${icon('download', 14)}</button><button class="icon-btn" data-a="del" title="Remove">${icon('x', 14)}</button></div>
    <ul class="md">${it.summary.map((b) => `<li>${renderMarkdown(b).replace(/^<p>|<\/p>\s*$/g, '')}</li>`).join('')}</ul>
    ${it.terms?.length ? `<div class="live-sec">Key terms</div>${it.terms.map((t, i) => `<div class="live-item ${it.used.terms.includes(i) ? 'used' : ''}"><span class="md"><b>${esc(t.term)}</b>: ${renderMarkdown(t.definition).replace(/^<p>|<\/p>\s*$/g, '')}</span><button data-a="card" data-i="${i}" title="Make a flashcard">＋🃏</button></div>`).join('')}` : ''}
    ${it.add_to_notes?.length ? `<div class="live-sec">Missing from your notes</div>${it.add_to_notes.map((t, i) => `<div class="live-item ${it.used.add.includes(i) ? 'used' : ''}"><span class="md">${renderMarkdown(t).replace(/^<p>|<\/p>\s*$/g, '')}</span><button data-a="add" data-i="${i}" title="Add to notes">＋ add</button></div>`).join('')}` : ''}
    ${it.question ? `<div class="live-sec">Worth asking</div><div class="live-item"><span>${esc(it.question)}</span><button data-a="ask" title="Ask the assistant">${icon('chat', 14)}</button><button data-a="q" title="Add to notes as a question to explain later">${icon('plus', 14)}</button></div>` : ''}
  </div>`);
  el.onclick = async (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    const i = Number(b.dataset.i);
    if (a === 'insert') {
      editor.insertBlock(`### Summary [${it.from}–${it.to}]\n${it.summary.map((x) => `- ${x}`).join('\n')}${it.terms?.length ? '\n' + it.terms.map((t) => `- ${t.term} :: ${t.definition}`).join('\n') : ''}`);
      toast('Inserted into notes');
    } else if (a === 'del') {
      S.note.liveSummaries.splice(idx, 1);
      persistNote();
      renderLive();
      return;
    } else if (a === 'card') {
      await addCards([{ front: it.terms[i].term, back: it.terms[i].definition }]);
      it.used.terms.push(i);
      toast(`Flashcard added: ${it.terms[i].term}`);
    } else if (a === 'add') {
      editor.insertBlock(`- ${it.add_to_notes[i]} *(from live summary)*`);
      it.used.add.push(i);
      toast('Added to notes');
    } else if (a === 'ask') return sendQuestion(it.question);
    else if (a === 'q') {
      editor.insertBlock(`- ❓ ${it.question}`);
      toast('Added as a question to explain later');
    }
    persistNote();
    if (['card', 'add'].includes(a)) b.closest('.live-item').classList.add('used');
  };
  return el;
}

async function runLive({ manual = false } = {}) {
  const note = S.note;
  if (!note || S.liveBusy) return manual && S.liveBusy && toast('A live summary is already being written…');
  if (!getSettings().anthropicKey) return manual && toast('Add your Anthropic API key in Settings first.', { error: true });
  const last = note.liveSummaries.at(-1);
  const sinceAt = last?.untilAt || 0;
  const fresh = note.transcript.filter((t) => t.at > sinceAt);
  if (!fresh.length && !els.editor.value.trim()) return manual && toast('Nothing new to summarize yet: start recording or write some notes.');
  if (!fresh.length && manual && last && last.notesLen === els.editor.value.length) return toast('Nothing new since the last summary.');
  S.liveBusy = true;
  S.liveNote = note;
  if (manual) switchTab('live');
  renderLive();
  try {
    await saveNow();
    const r = await liveSummary({ course: S.course, sources: S.sources, note: { ...note, content: els.editor.value }, transcript: note.transcript, sinceAt, previous: note.liveSummaries, focusIds: note.focusIds, aiMode: aiMode() });
    note.liveSummaries.push({
      at: Date.now(),
      from: fresh[0]?.clock || last?.to || '00:00',
      to: fresh.at(-1)?.clock || fmtClock(elapsed()),
      untilAt: fresh.at(-1)?.at || sinceAt,
      notesLen: els.editor.value.length,
      summary: r.summary || [],
      terms: r.terms || [],
      add_to_notes: r.add_to_notes || [],
      question: r.question || '',
    });
    await store.put('notes', note);
    if (S.note === note && getSettings().rightTab !== 'transcript') $('.tabs [data-tab=transcript]').classList.add('dot');
  } catch (e) {
    if (manual) toast(e.message, { error: true, ms: 6000 });
    else console.warn('Live summary failed', e);
  } finally {
    S.liveBusy = false;
    if (S.note === note) renderLive();
  }
}

function liveTick() {
  const s = getSettings();
  const note = S.note;
  if (!note || !S.transcriber || !s.liveSummaryAuto || !s.liveSummaryMinutes || S.liveBusy) return;
  const last = note.liveSummaries.at(-1);
  const fresh = note.transcript.filter((t) => t.at > (last?.untilAt || 0));
  if (fresh.length < 3) return;
  const since = Math.max(last?.at || 0, fresh[0].at);
  if (Date.now() - since >= s.liveSummaryMinutes * 60000) runLive();
}

function wireLive() {
  $('#liveNowBtn').onclick = () => runLive({ manual: true });
  $('#liveAuto').onchange = (e) => setSettings({ liveSummaryAuto: e.target.checked, liveSummaryMinutes: getSettings().liveSummaryMinutes || 5 });
  $('#liveEvery').onchange = (e) => setSettings({ liveSummaryMinutes: Math.max(1, Number(e.target.value) || 5) });
  $('#liveInsertAll').onclick = () => {
    const items = S.note?.liveSummaries || [];
    if (!items.length) return toast('No live summary yet.');
    editor.insertBlock(`## Live summary\n${items.map((it) => `**[${it.from}–${it.to}]**\n${it.summary.map((x) => `- ${x}`).join('\n')}`).join('\n\n')}`);
    toast('Inserted into notes');
  };
}

// ---------- Study hub (across lectures) ----------

function studyHistory() {
  const lines = [];
  const weakCards = S.cards.filter((c) => (c.lapses || 0) > 0 || (c.ease || 2.5) < 2.2).sort((a, b) => (b.lapses || 0) - (a.lapses || 0)).slice(0, 20);
  if (weakCards.length) lines.push('Flashcards I keep forgetting:', ...weakCards.map((c) => `- ${c.front} (forgot ${c.lapses || 0}×)`));
  const missed = (S.course.quizLog || []).filter((q) => !q.correct).slice(-25);
  if (missed.length) lines.push('Practice-test questions I got wrong:', ...missed.map((q) => `- [${q.topic}] ${q.question}`));
  const log = S.course.quizLog || [];
  if (log.length) {
    const byTopic = {};
    for (const q of log.slice(-200)) {
      byTopic[q.topic] ||= [0, 0];
      byTopic[q.topic][0] += q.correct ? 1 : 0;
      byTopic[q.topic][1]++;
    }
    lines.push('Practice-test score by topic:', ...Object.entries(byTopic).map(([t, [c, n]]) => `- ${t}: ${c}/${n}`));
  }
  return lines.join('\n');
}

function studyHub() {
  if (!S.course) return;
  const notes = [...S.notes].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.createdAt - b.createdAt);
  const prevSel = new Set(S.studySel?.courseId === S.course.id ? S.studySel.ids : notes.map((n) => n.id));
  openModal(
    `<h2>Study · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="study-grid">
       <div class="study-side">
         <div class="row"><b>Lectures</b><span class="grow"></span><button class="link" id="stAll">All</button><button class="link" id="stNone">None</button></div>
         <div class="study-lectures" id="stLectures">${notes.map((n) => `<label><input type="checkbox" value="${n.id}" ${prevSel.has(n.id) ? 'checked' : ''} /> <span>${esc(n.title)}</span> <span class="muted">${esc(n.date || '')}</span></label>`).join('') || '<p class="hint">No lectures yet.</p>'}</div>
         <label class="study-exam">Exam date <input type="date" id="stExam" value="${esc(S.course.examDate || '')}" /></label>
         <p class="hint" id="stMode"></p>
       </div>
       <div class="study-main">
         <div class="study-tools">${Object.entries(STUDY).map(([k, t]) => `<button data-kind="${k}">${t.label}</button>`).join('')}<button data-kind="test">Practice test</button><button data-kind="teach">Teach it back</button><button data-kind="custom">Ask across lectures</button></div>
         <div id="studyOut" class="study-out"><p class="hint">Pick lectures on the left, then a tool. <b>Study guide</b> and <b>cheat sheet</b> synthesize everything; <b>Practice test</b> is interactive and remembers what you got wrong; <b>My weak spots</b> and <b>Study plan</b> use your flashcard and test history.</p></div>
       </div>
     </div>`,
    { wide: true },
  );
  $('#stMode').textContent = `Assistant: ${AI_MODES[aiMode()].label} (${AI_MODES[aiMode()].hint.toLowerCase()}). Change it in the Ask panel.`;
  const picked = () => {
    const ids = $$('#stLectures input:checked').map((i) => i.value);
    S.studySel = { courseId: S.course.id, ids };
    return notes.filter((n) => ids.includes(n.id));
  };
  $('#stAll').onclick = () => $$('#stLectures input').forEach((i) => (i.checked = true));
  $('#stNone').onclick = () => $$('#stLectures input').forEach((i) => (i.checked = false));
  $('#stExam').onchange = async (e) => {
    S.course.examDate = e.target.value;
    await store.put('courses', S.course);
  };
  $('.study-tools', els.modalBody).onclick = (e) => {
    const kind = e.target.closest('button')?.dataset.kind;
    if (!kind) return;
    if (S.busy) return toast('The assistant is busy; wait for it to finish.');
    const sel = picked();
    if (!sel.length) return toast('Pick at least one lecture.');
    $$('.study-tools button', els.modalBody).forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
    if (kind === 'test') return practiceSetup(sel);
    if (kind === 'teach' || kind === 'custom') return studyPrompt(kind, sel);
    runStudy(kind, sel);
  };
  const last = S.course.studyResults?.last;
  if (last) showStudyResult(last.kind, last);
}

function studyPrompt(kind, sel) {
  const out = $('#studyOut');
  out.innerHTML = kind === 'teach'
    ? `<p class="hint">Explain a concept in your own words as if teaching a friend. The assistant grades it against your course material and fills the gaps.</p>
       <input type="text" id="stConcept" placeholder="Concept, e.g. the Krebs cycle" style="width:100%" />
       <textarea id="stText" rows="8" placeholder="My explanation…" style="width:100%"></textarea>
       <div class="row"><button class="primary" id="stGo">Check my explanation</button></div>`
    : `<p class="hint">Ask anything that spans the selected lectures, e.g. "Compare the three models of memory we covered" or "Which lectures cover enzyme kinetics, and what does each add?"</p>
       <textarea id="stText" rows="5" placeholder="Your question…" style="width:100%"></textarea>
       <div class="row"><button class="primary" id="stGo">Ask</button></div>`;
  $('#stText').focus();
  $('#stGo').onclick = () => {
    const text = $('#stText').value.trim();
    if (!text) return toast('Write something first.');
    const concept = $('#stConcept')?.value.trim();
    runStudy(kind, sel, kind === 'teach' ? `Concept: ${concept || '(not given)'}\n\n${text}` : text);
  };
}

async function runStudy(kind, sel, userText = '') {
  const out = $('#studyOut');
  const label = kind === 'teach' ? 'Teach it back' : kind === 'custom' ? 'Across lectures' : STUDY[kind].label;
  out.innerHTML = `<div class="result"><h4>${esc(label)}</h4><div class="md body typing"></div><div class="status-line muted">Reading ${sel.length} lecture${sel.length > 1 ? 's' : ''} and your sources…</div><div class="actions"><button data-stop>■ Stop</button></div></div>`;
  const body = $('.body', out);
  setBusy(true);
  S.abort = new AbortController();
  $('[data-stop]', out).onclick = () => S.abort?.abort();
  let raf;
  try {
    await saveNow();
    const r = await studyTool({
      kind,
      course: S.course,
      sources: S.sources,
      notes: sel,
      history: ['weak', 'plan'].includes(kind) || kind === 'guide' ? studyHistory() : '',
      examDate: S.course.examDate,
      aiMode: askMode(),
      userText,
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          if (!body.isConnected) return;
          body.innerHTML = renderMarkdown(text, { cites });
          const st = $('.status-line', out);
          if (st) st.textContent = status === 'searching' ? 'Searching the web…' : status === 'thinking' && !text ? 'Thinking…' : '';
        });
      },
    });
    cancelAnimationFrame(raf);
    const result = { kind, label, text: r.text, cites: r.cites, at: Date.now(), userText };
    S.course.studyResults = { ...(S.course.studyResults || {}), [kind]: result, last: result };
    await store.put('courses', S.course);
    if (out.isConnected) showStudyResult(kind, result);
  } catch (e) {
    cancelAnimationFrame(raf);
    if (out.isConnected) out.innerHTML = e.aborted ? '<p class="hint">Stopped.</p>' : `<p class="danger">${esc(e.message)}</p>`;
  } finally {
    setBusy(false);
    S.abort = null;
  }
}

function showStudyResult(kind, r) {
  const out = $('#studyOut');
  out.innerHTML = `<div class="result"><h4>${esc(r.label)} <span class="muted" style="font-weight:400;font-size:12px">${ago(r.at)}</span></h4><div class="md body"></div>
    <div class="actions"><button data-a="note" class="primary">Save as a note</button><button data-a="copy">Copy</button><button data-a="drive">Save to Drive</button></div></div>`;
  $('.body', out).innerHTML = renderMarkdown(r.text, { cites: r.cites });
  bindCites(out, r.cites);
  $('.actions', out).onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    const plain = plainWithCites(r.text, r.cites);
    if (a === 'copy') navigator.clipboard.writeText(plain).then(() => toast('Copied'));
    else if (a === 'note' || a === 'drive') {
      closeModal();
      await newNote();
      els.title.value = `${r.label.replace(/^\S+\s/, '')} – ${S.course.name}`;
      els.editor.value = plain;
      onEdit();
      await saveNow();
      if (a === 'drive') saveToDrive();
      else toast('Saved as a new note');
    }
  };
}

function practiceSetup(sel) {
  const out = $('#studyOut');
  out.innerHTML = `<div class="row"><label>Questions <select id="ptCount"><option>5</option><option selected>10</option><option>15</option><option>20</option></select></label>
    <label>Difficulty <select id="ptDiff"><option value="mixed">Mixed</option><option value="easy">Warm-up</option><option value="hard">Exam-hard</option></select></label>
    <label class="inline-check"><input type="checkbox" id="ptWeak" checked /> focus on my weak spots</label>
    <button class="primary" id="ptGo">Generate test</button></div>
    <div id="ptBody"></div>`;
  $('#ptGo').onclick = async () => {
    const box = $('#ptBody');
    box.innerHTML = '<p class="muted typing">Writing your practice test…</p>';
    $('#ptGo').disabled = true;
    try {
      const qs = await practiceTest({ course: S.course, sources: S.sources, notes: sel, count: Number($('#ptCount').value), difficulty: $('#ptDiff').value, history: $('#ptWeak').checked ? studyHistory() : '', aiMode: aiMode() });
      if (box.isConnected) runPractice(box, qs);
    } catch (e) {
      if (box.isConnected) box.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
    } finally {
      const go = $('#ptGo');
      if (go) go.disabled = false;
    }
  };
}

function runPractice(box, qs) {
  if (!qs.length) return (box.innerHTML = '<p class="hint">No questions came back. Try again.</p>');
  const md = (t) => renderMarkdown(t).replace(/^<p>|<\/p>\s*$/g, '');
  box.innerHTML = `<ol class="pt-list">${qs
    .map(
      (q, i) => `<li class="pt-q" data-i="${i}"><div class="md">${md(q.question)}</div><span class="muted pt-topic">${esc(q.topic)}</span>
      ${q.options.map((o, j) => `<label class="pt-opt"><input type="radio" name="pt${i}" value="${j}" /> <span class="md">${md(o)}</span></label>`).join('')}
      <div class="pt-exp md" hidden></div></li>`,
    )
    .join('')}</ol><div class="row"><button class="primary" id="ptCheck">Check answers</button><span id="ptScore" class="pt-score"></span></div>`;
  $('#ptCheck').onclick = async () => {
    let score = 0;
    const missed = [];
    const log = (S.course.quizLog ||= []);
    qs.forEach((q, i) => {
      const li = $(`.pt-q[data-i="${i}"]`, box);
      const chosen = $(`input[name=pt${i}]:checked`, li);
      const pick = chosen ? Number(chosen.value) : -1;
      const ok = pick === q.answer;
      if (ok) score++;
      else missed.push(q);
      $$('.pt-opt', li).forEach((l, j) => {
        l.classList.toggle('right', j === q.answer);
        l.classList.toggle('wrong', j === pick && !ok);
        $('input', l).disabled = true;
      });
      const exp = $('.pt-exp', li);
      exp.hidden = false;
      exp.innerHTML = `<b class="${ok ? 'ok' : 'bad'}">${ok ? 'Correct.' : pick < 0 ? 'Skipped.' : 'Not quite.'}</b> ${renderMarkdown(q.explanation)}`;
      log.push({ at: Date.now(), topic: q.topic, question: q.question, correct: ok });
    });
    if (log.length > 400) log.splice(0, log.length - 400);
    await store.put('courses', S.course);
    $('#ptScore').textContent = `Score: ${score}/${qs.length} (${Math.round((score / qs.length) * 100)}%)`;
    const btn = $('#ptCheck');
    btn.textContent = missed.length ? `Make flashcards from the ${missed.length} I missed` : 'Perfect score';
    btn.onclick = missed.length
      ? () => {
          closeModal();
          cardEditor(missed.map((q) => ({ front: q.question, back: `${q.options[q.answer]}\n\n${q.explanation}` })), { title: 'Cards from missed questions' });
        }
      : null;
  };
}

// ---------- Deadlines & to-dos (📌 lines and unchecked boxes across lectures) ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function parseDue(text, baseDate) {
  const base = baseDate ? new Date(`${baseDate}T12:00:00`) : new Date();
  const t = text.toLowerCase();
  let m = /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const fix = (d) => {
    // A date without a year that is far in the past probably means next year.
    if (d < new Date(base.getTime() - 60 * 86400000)) d.setFullYear(d.getFullYear() + 1);
    return d;
  };
  m = new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  if (m) return fix(new Date(base.getFullYear(), MONTHS.indexOf(m[1]), Number(m[2])));
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}`).exec(t);
  if (m) return fix(new Date(base.getFullYear(), MONTHS.indexOf(m[2]), Number(m[1])));
  m = /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/.exec(t);
  if (m) {
    const us = /^en-us/i.test(navigator.language);
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [mo, d] = us ? [a, b] : [b, a];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : base.getFullYear();
      return m[3] ? new Date(y, mo - 1, d) : fix(new Date(y, mo - 1, d));
    }
  }
  if (/\btomorrow\b/.test(t)) return new Date(base.getTime() + 86400000);
  if (/\btoday|tonight\b/.test(t)) return base;
  m = /\b(next\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/.exec(t);
  if (m) {
    let diff = (DAYS.indexOf(m[2]) - base.getDay() + 7) % 7 || 7;
    if (m[1]) diff += diff < 7 ? 7 : 0;
    return new Date(base.getTime() + diff * 86400000);
  }
  return null;
}

function collectTodos() {
  const done = new Set(S.course?.doneTodos || []);
  const items = [];
  for (const n of S.notes) {
    const content = n.id === S.note?.id ? els.editor.value : n.content;
    for (const line of content.split('\n')) {
      const pin = line.includes('📌');
      const box = /^\s*[-*+]\s+\[ \]\s+\S/.test(line);
      if (!pin && !box) continue;
      const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\[[\d:]+\]\s*/, '').trim();
      if (!text || text === '📌') continue;
      const key = `${n.id}:${text}`;
      const date = parseDue(text, n.date);
      items.push({ key, text, note: n, date, done: done.has(key), box });
    }
  }
  return items;
}

function renderTodoCount() {
  if (!S.course) return;
  const soon = Date.now() + 7 * 86400000;
  const n = collectTodos().filter((t) => !t.done && t.date && t.date.getTime() < soon).length;
  $('#todoCount').textContent = n ? String(n) : '';
  $('#todoCount').title = n ? `${n} due within a week (or overdue)` : '';
}

function deadlinesDialog() {
  if (!S.course) return;
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const render = () => {
    const items = collectTodos().sort((a, b) => Number(a.done) - Number(b.done) || (a.date ? a.date.getTime() : Infinity) - (b.date ? b.date.getTime() : Infinity));
    const startOfToday = new Date(new Date().toDateString()).getTime();
    const rel = (d) => {
      const days = Math.round((d.getTime() - startOfToday) / 86400000);
      if (days < 0) return `<span class="due over">overdue ${-days}d</span>`;
      if (days === 0) return '<span class="due soon">today</span>';
      if (days === 1) return '<span class="due soon">tomorrow</span>';
      return `<span class="due ${days <= 7 ? 'soon' : ''}">${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${days}d</span>`;
    };
    $('#todoList').innerHTML = items.length
      ? items
          .map((t, i) => {
            const cal = t.date
              ? `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${S.course.name}: ${t.text.replace(/📌/g, '').trim()}`.slice(0, 200))}&dates=${ymd(t.date)}/${ymd(new Date(t.date.getTime() + 86400000))}&details=${encodeURIComponent(`From lecture "${t.note.title}" (${t.note.date || ''}) in Class Notes.`)}`
              : '';
            return `<div class="todo ${t.done ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${t.done ? 'checked' : ''} /><span class="md txt">${renderMarkdown(t.text).replace(/^<p>|<\/p>\s*$/g, '')}</span>${t.date ? rel(t.date) : ''}<button class="link" data-go="${t.note.id}" title="Open lecture">${esc(t.note.title)}</button>${cal ? `<a href="${cal}" target="_blank" rel="noopener" title="Add to Google Calendar">${icon('deadlines', 15)}</a>` : ''}</div>`;
          })
          .join('')
      : '<p class="hint">Nothing yet. In your notes, press <kbd>Alt A</kbd> to mark a line 📌 (e.g. "📌 Problem set 3 due Mar 14"), or add a checkbox <code>- [ ] read chapter 4</code>. They show up here, with dates detected automatically.</p>';
    $$('#todoList [data-i]').forEach(
      (cb) =>
        (cb.onchange = async () => {
          const t = items[Number(cb.dataset.i)];
          const done = new Set(S.course.doneTodos || []);
          if (cb.checked) done.add(t.key);
          else done.delete(t.key);
          S.course.doneTodos = [...done];
          await store.put('courses', S.course);
          renderTodoCount();
          render();
        }),
    );
    $$('#todoList [data-go]').forEach(
      (b) =>
        (b.onclick = () => {
          closeModal();
          openNote(b.dataset.go);
        }),
    );
  };
  openModal(`<h2>Deadlines · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p class="hint">Collected from 📌 lines and unchecked <code>- [ ]</code> boxes in all lectures. Tick to mark done; the calendar button adds it to Google Calendar.</p>
    <div id="todoList" class="todo-list"></div>`);
  render();
}

// ---------- Focus timer (Pomodoro) ----------

const pomo = {
  phase: 'work',
  running: false,
  endAt: 0,
  left: null,
  rounds: 0,
  dur() {
    const s = getSettings();
    return (this.phase === 'work' ? s.pomodoroWork : s.pomodoroBreak) * 60000;
  },
  toggle() {
    if (this.running) {
      this.left = this.endAt - Date.now();
      this.running = false;
    } else {
      this.endAt = Date.now() + (this.left ?? this.dur());
      this.left = null;
      this.running = true;
      if (window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});
    }
    this.render();
  },
  reset() {
    Object.assign(this, { running: false, phase: 'work', left: null });
    this.render();
  },
  tick() {
    if (!this.running) return;
    if (Date.now() >= this.endAt) {
      if (this.phase === 'work') this.rounds++;
      this.phase = this.phase === 'work' ? 'break' : 'work';
      this.endAt = Date.now() + this.dur();
      const msg = this.phase === 'break' ? `Focus block ${this.rounds} done. Take a ${getSettings().pomodoroBreak}-minute break.` : 'Break over. Back to it.';
      toast(msg, { ms: 8000 });
      chime();
      try {
        if (document.hidden && window.Notification?.permission === 'granted') new Notification('Class Notes', { body: msg });
      } catch {}
    }
    this.render();
  },
  render() {
    const ms = this.running ? this.endAt - Date.now() : this.left ?? this.dur();
    $('#pomoTime').textContent = fmtClock(ms);
    $('#pomoBtn').classList.toggle('running', this.running);
    $('#pomoBtn').classList.toggle('brk', this.phase === 'break');
    $('#pomoPhase').textContent = this.running || this.left != null ? (this.phase === 'work' ? `focus${this.rounds ? ` · ${this.rounds} done` : ''}` : 'break') : '';
    $('#pomoReset').hidden = !(this.running || this.left != null || this.rounds);
  },
  wire() {
    $('#pomoBtn').onclick = () => this.toggle();
    $('#pomoReset').onclick = () => this.reset();
    setInterval(() => this.tick(), 1000);
    this.render();
  },
};

function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.4);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.25);
      o.stop(ctx.currentTime + i * 0.25 + 0.45);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {}
}

// ---------- Command palette (Ctrl+P) ----------
// One search box for every action, every lecture in every course, and text inside your notes.

function commands() {
  const s = getSettings();
  const running = !!S.note?.classResumedAt;
  const C = (icon, label, run, keys = '', words = '') => ({ icon, label, run, keys, words });
  const list = [
    C('mic', running ? 'Pause class' : 'Record class (timer + recording + live transcript)', () => toggleClass(), 'Ctrl Alt S', 'start record class timer'),
    C('audio', micOn() ? 'Stop recording + transcript' : 'Record + transcribe only', toggleMic, 'Ctrl Alt M', 'microphone audio'),
    C('plus', 'New lecture', newNote, 'Ctrl Alt N', 'create note'),
    C('file', 'View: Notes', () => setView('edit'), '', 'editor write type'),
    C('sparkles', 'View: AI notes (written live from the transcript)', () => setView('ai'), '', 'live notes'),
    C('pencil', 'View: Draw (handwriting)', () => setView('draw'), 'Ctrl Alt D', 'pen sketch handwrite'),
    C('chat', 'Ask the assistant', focusAsk, 'Ctrl K', 'question chat'),
    C('sparkles', 'Explain the current line', explainHere, 'Ctrl E'),
    C('rewind', 'Catch me up on the last few minutes', () => runReview('catchup'), 'Ctrl Shift U'),
    ...Object.entries(TOOLS)
      .filter(([k]) => k !== 'catchup')
      .map(([k, t]) => C(TOOL_META[k]?.icon || 'brain', t.label, () => runReview(k), '', 'review')),
    C('sparkles', 'Live summary now', () => runLive({ manual: true }), 'Ctrl Alt L'),
    C('sparkles', 'Update the AI notes now', () => runAiNotes({ manual: true }), 'Ctrl Alt I'),
    C('cards', 'Make flashcards from this lecture', generateCards),
    C('cards', 'Review flashcards', flashcardsDialog, '', 'study spaced repetition'),
    C('study', 'Study: guide, practice test, study plan', studyHub, '', 'exam'),
    C('deadlines', 'Deadlines & to-dos', deadlinesDialog, '', 'assignments due'),
    C(aiMode() === 'closed' ? 'globe' : 'book', `Assistant mode: switch to ${aiMode() === 'closed' ? 'Open (plus general knowledge)' : 'Closed (course material only)'}`, () => setAiMode(aiMode() === 'closed' ? 'open' : 'closed'), 'Ctrl Alt O'),
    C('type', `Answers: switch to ${s.answerStyle === 'quick' ? 'Deep' : 'Quick'}`, () => setStyle(s.answerStyle === 'quick' ? 'deep' : 'quick'), 'Ctrl Shift D'),
    C('timer', pomo.running ? 'Pause focus timer' : 'Start focus timer (Pomodoro)', () => pomo.toggle(), '', 'pomodoro'),
    C(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', document.documentElement.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode', toggleTheme, 'Ctrl Alt T', 'theme'),
    C('focus', 'Focus mode', () => toggleFocus(), 'Ctrl \\'),
    C('menu', 'Show / hide sidebar', toggleSidebar, 'Ctrl Alt B'),
    C('panel', 'Show / hide assistant panel', () => togglePanel(), 'Ctrl Alt J'),
    C('cloud', 'Save lecture to Google Drive', () => saveToDrive()),
    C('download', 'Download lecture as Markdown', () => $('#moreMenu [data-act=export-md]').click(), '', 'export'),
    C('print', 'Print / save as PDF', () => $('#moreMenu [data-act=print]').click(), '', 'pdf export'),
    C('wand', 'Rewrite and standardize notes', () => openRewrite(), '', 'clean up tidy format reset standard cornell outline'),
    C('cloud', 'Sync library with Google Drive', () => syncNow({ manual: true }), '', 'backup cloud devices'),
    C('history', 'Restore an earlier version', historyDialog, '', 'history undo'),
    C('library', 'Sources: add files or link a Drive folder', () => switchTab('sources'), '', 'drive upload pdf slides'),
    C('audio', 'Recordings & transcript', () => switchTab('transcript'), '', 'audio'),
    C('settings', 'Course settings', () => S.course && courseDialog(S.course)),
    C('plus', 'New course', () => courseDialog()),
    ...S.courses.filter((c) => c.id !== S.course?.id).map((c) => C('folder', `Switch course: ${c.name}`, () => selectCourse(c.id), '', 'course')),
    C('settings', 'Settings (API key, Drive, recording, appearance)', () => settingsDialog(), '', 'preferences key'),
    C('keyboard', 'Keyboard shortcuts', shortcutsDialog, 'Ctrl /'),
  ];
  return list;
}

/** Fuzzy match: every query word must appear (in order of characters) in the text. Higher = better. */
function fuzzy(text, q) {
  text = text.toLowerCase();
  let score = 0;
  for (const word of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const i = text.indexOf(word);
    if (i >= 0) {
      score += 10 - Math.min(i, 9) + (i === 0 || text[i - 1] === ' ' ? 5 : 0);
      continue;
    }
    let p = 0;
    for (const ch of word) {
      p = text.indexOf(ch, p);
      if (p < 0) return 0;
      p++;
    }
    score += 1;
  }
  return score;
}

async function openPalette(initial = '') {
  if ($('#palette')) return;
  const courseName = Object.fromEntries(S.courses.map((c) => [c.id, c.name]));
  // Show the box first (so typing right after Ctrl+P lands in it); other courses' lectures load a moment later.
  // The open lecture has unsaved text in the editor: use that.
  let notes = S.notes.map((n) => (n.id === S.note?.id ? { ...n, content: els.editor.value } : n));
  const el = h(`<div id="palette" class="palette-wrap" role="dialog" aria-label="Command palette">
    <div class="palette">
      <input type="text" id="palIn" placeholder="Type a command, a lecture, or words from your notes…" autocomplete="off" spellcheck="false" />
      <div class="pal-list" id="palList" role="listbox"></div>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></div>
    </div></div>`);
  document.body.appendChild(el);
  const input = $('#palIn');
  const list = $('#palList');
  let items = [];
  let sel = 0;
  const close = () => {
    el.remove();
    if (getSettings().viewMode !== 'draw') els.editor.focus();
  };
  const render = () => {
    const q = input.value.trim();
    const cmds = commands();
    let out = [];
    if (!q) {
      out = [
        ...[...notes].filter((n) => n.courseId === S.course?.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 5).map((n) => ({ kind: 'note', note: n })),
        ...cmds.slice(0, 12).map((c) => ({ kind: 'cmd', cmd: c })),
      ];
    } else {
      const scored = [];
      for (const c of cmds) {
        const sc = fuzzy(`${c.label} ${c.words}`, q);
        if (sc) scored.push({ kind: 'cmd', cmd: c, sc: sc + 2 });
      }
      for (const n of notes) {
        const sc = fuzzy(`${n.title} ${courseName[n.courseId] || ''} ${n.date || ''}`, q);
        if (sc) scored.push({ kind: 'note', note: n, sc: sc + (n.courseId === S.course?.id ? 3 : 0) });
      }
      if (q.length >= 3) {
        const lq = q.toLowerCase();
        for (const n of notes) {
          const text = `${n.content || ''}\n${n.aiNotes || ''}`;
          const i = text.toLowerCase().indexOf(lq);
          if (i < 0) continue;
          const snip = text.slice(Math.max(0, i - 40), i + q.length + 60).replace(/\s+/g, ' ');
          const inNotes = i < (n.content || '').length;
          const nth = inNotes ? (n.content || '').slice(0, i).toLowerCase().split(lq).length - 1 : 0;
          scored.push({ kind: 'text', note: n, snip, q, index: inNotes ? i : -1, nth, sc: 1 });
        }
      }
      out = scored.sort((a, b) => b.sc - a.sc).slice(0, 40);
    }
    items = out;
    sel = Math.min(sel, Math.max(0, items.length - 1));
    const hl = (t) => (q ? esc(t).replace(new RegExp(`(${q.split(/\s+/).filter(Boolean).map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig'), '<mark>$1</mark>') : esc(t));
    list.innerHTML = items.length
      ? items
          .map((it, i) => {
            const cls = `pal-item ${i === sel ? 'sel' : ''}`;
            if (it.kind === 'cmd') return `<div class="${cls}" data-i="${i}"><span class="pi">${icon(it.cmd.icon, 16)}</span><span class="pl">${hl(it.cmd.label)}</span>${it.cmd.keys ? `<span class="pk">${it.cmd.keys.split(' ').map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>` : ''}</div>`;
            if (it.kind === 'note') return `<div class="${cls}" data-i="${i}"><span class="pi">${icon('file', 16)}</span><span class="pl">${hl(it.note.title || 'Untitled')}<small>${esc(courseName[it.note.courseId] || '')} · ${esc(it.note.date || '')}</small></span></div>`;
            return `<div class="${cls}" data-i="${i}"><span class="pi">${icon('search', 16)}</span><span class="pl"><small>${esc(it.note.title)} · ${esc(courseName[it.note.courseId] || '')}</small>…${hl(it.snip)}…</span></div>`;
          })
          .join('')
      : '<div class="pal-empty">Nothing found. Try fewer words.</div>';
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  const run = async (it) => {
    if (!it) return;
    close();
    if (it.kind === 'cmd') return it.cmd.run();
    if (it.note.courseId !== S.course?.id) await selectCourse(it.note.courseId);
    if (S.note?.id !== it.note.id) await openNote(it.note.id);
    if (it.kind === 'text' && it.index < 0) return setView('ai'); // the match is in the AI notes
    if (it.kind === 'text' && it.index >= 0) {
      if (getSettings().viewMode === 'draw') setView('edit');
      if (!els.editor.findAndSelect(it.q, it.nth)) els.editor.findAndSelect(it.q, 0);
    }
  };
  input.addEventListener('input', () => {
    sel = 0;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') sel = Math.min(items.length - 1, sel + 1);
    else if (e.key === 'ArrowUp') sel = Math.max(0, sel - 1);
    else if (e.key === 'Enter') {
      e.preventDefault(); // otherwise the Enter also lands in the notes once focus moves there
      return run(items[sel]);
    }
    else if (e.key === 'Escape') return close();
    else return;
    e.preventDefault();
    render();
  });
  list.addEventListener('mousemove', (e) => {
    const i = Number(e.target.closest('[data-i]')?.dataset.i);
    if (!Number.isNaN(i) && i !== sel) {
      sel = i;
      $$('.pal-item', list).forEach((x, j) => x.classList.toggle('sel', j === sel));
    }
  });
  list.addEventListener('click', (e) => {
    const i = e.target.closest('[data-i]')?.dataset.i;
    if (i !== undefined) run(items[Number(i)]);
  });
  el.addEventListener('mousedown', (e) => e.target === el && close());
  input.value = initial;
  render();
  input.focus();
  const all = await store.all('notes');
  if (!el.isConnected) return;
  notes = all.map((n) => (n.id === S.note?.id ? { ...n, content: els.editor.value } : n));
  render();
}

// ---------- Slash menu ("/" at the start of a line) ----------

const SLASH = [
  { k: 'title h1', label: 'Title', icon: 'type', run: (c) => c.setNode('heading', { level: 1 }) },
  { k: 'heading h2', label: 'Heading', icon: 'type', run: (c) => c.setNode('heading', { level: 2 }) },
  { k: 'subheading h3', label: 'Subheading', icon: 'type', run: (c) => c.setNode('heading', { level: 3 }) },
  { k: 'bullet list', label: 'Bulleted list', icon: 'bullets', run: (c) => c.toggleBulletList() },
  { k: 'numbered list', label: 'Numbered list', icon: 'numbers', run: (c) => c.toggleOrderedList() },
  { k: 'todo checkbox checklist', label: 'Checklist', icon: 'checklist', run: (c) => c.toggleTaskList() },
  { k: 'definition flashcard term', label: 'Definition (becomes a flashcard)', icon: 'book', text: ' :: ', caretBack: 4 },
  { k: 'important star', label: 'Important point', icon: 'star', text: '⭐ ' },
  { k: 'confusing question', label: 'Confusing: explain later', icon: 'question', text: '❓ ' },
  { k: 'deadline assignment exam pin', label: 'Deadline or exam info', icon: 'pin', text: '📌 ' },
  { k: 'timestamp time', label: 'Timestamp', icon: 'clock', text: () => `${getTimestamp()} ` },
  { k: 'math equation formula', label: 'Equation', icon: 'math', run: (c) => c.insertInlineMath({ latex: 'x^2' }) },
  { k: 'table', label: 'Table', icon: 'table', run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { k: 'image picture photo screenshot', label: 'Picture', icon: 'image', action: () => $('#noteImageInput').click() },
  { k: 'chart graph bar line pie plot data', label: 'Chart', icon: 'chart', action: () => openDiagramEditor({ kind: 'chart' }) },
  { k: 'diagram flowchart mind map timeline process cycle visual', label: 'Diagram', icon: 'diagram', action: () => openDiagramEditor({ kind: 'diagram' }) },
  { k: 'quote', label: 'Quote', icon: 'quote', run: (c) => c.toggleBlockquote() },
  { k: 'code', label: 'Code block', icon: 'code', run: (c) => c.toggleCodeBlock() },
  { k: 'divider line rule', label: 'Divider', icon: 'rule', run: (c) => c.setHorizontalRule() },
  { k: 'ask ai question', label: 'Ask the assistant', icon: 'chat', action: () => focusAsk() },
  { k: 'rewrite standardize tidy clean format', label: 'Rewrite and standardize notes', icon: 'wand', action: () => openRewrite() },
  { k: 'explain ai', label: 'Explain the line above', icon: 'sparkles', action: () => explainAbove() },
  { k: 'draw sketch', label: 'Switch to Draw', icon: 'pencil', action: () => setView('draw') },
];

const slash = { open: false, len: 0, sel: 0, items: [] };

function explainAbove() {
  const prev = els.editor.previousBlockText();
  if (!prev.trim()) return toast('Nothing above to explain.');
  sendQuestion(QUICK.explain(prev.replace(/^\[[\d:]+\]\s*/, '').trim()), { selection: '' });
}

function slashUpdate() {
  const ed = els.editor.editor;
  const { $from, empty } = ed.state.selection;
  if (!empty || !ed.isFocused) return slashClose();
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ');
  const m = /^\/([\w ]{0,24})$/.exec(before);
  if (!m || $from.parent.type.name === 'codeBlock') return slashClose();
  const q = m[1].trim().toLowerCase();
  const items = q
    ? SLASH.map((it) => ({ it, sc: fuzzy(`${it.k} ${it.label}`, q) }))
        .filter((x) => x.sc)
        .sort((a, b) => b.sc - a.sc)
        .map((x) => x.it)
    : SLASH;
  if (!items.length) return slashClose();
  slash.open = true;
  slash.len = before.length;
  slash.items = items;
  slash.sel = Math.min(slash.sel, items.length - 1);
  let menu = $('#slashMenu');
  if (!menu) {
    menu = h('<div id="slashMenu" class="slash-menu" role="listbox"></div>');
    document.body.appendChild(menu);
    menu.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const i = e.target.closest('[data-i]')?.dataset.i;
      if (i !== undefined) slashPick(Number(i));
    });
  }
  menu.innerHTML = `<div class="slash-hint">Insert</div>${items.map((it, i) => `<div class="slash-item ${i === slash.sel ? 'sel' : ''}" data-i="${i}"><span class="si">${icon(it.icon, 15)}</span>${esc(it.label)}</div>`).join('')}`;
  const c = els.editor.coordsAtCursor();
  menu.style.left = `${Math.min(c.left, window.innerWidth - 270)}px`;
  menu.style.top = `${Math.min(c.bottom + 6, window.innerHeight - Math.min(360, menu.offsetHeight) - 8)}px`;
  menu.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}

function slashClose() {
  slash.open = false;
  slash.sel = 0;
  $('#slashMenu')?.remove();
}

function slashPick(i) {
  const it = slash.items[i];
  const len = slash.len;
  slashClose();
  if (!it) return;
  els.editor.deleteBefore(len);
  if (it.action) return it.action();
  const ed = els.editor.editor;
  if (it.run) return it.run(ed.chain().focus()).run();
  const text = typeof it.text === 'function' ? it.text() : it.text;
  ed.chain().focus().insertContent(text).run();
  if (it.caretBack) {
    const { from } = ed.state.selection;
    ed.commands.setTextSelection(from - it.caretBack);
  }
}

function wireSlash() {
  const ed = els.editor.editor;
  ed.on('update', slashUpdate);
  ed.on('selectionUpdate', () => slash.open && slashUpdate());
  ed.on('blur', () => setTimeout(slashClose, 120));
  $('#editor').addEventListener('scroll', () => slash.open && slashClose());
  // Capture phase: the menu gets Enter / arrows before the editor does.
  els.editor.dom.addEventListener(
    'keydown',
    (e) => {
      if (!slash.open) return;
      if (e.key === 'ArrowDown') slash.sel = (slash.sel + 1) % slash.items.length;
      else if (e.key === 'ArrowUp') slash.sel = (slash.sel - 1 + slash.items.length) % slash.items.length;
      else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return slashPick(slash.sel);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return slashClose();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      slashUpdate();
    },
    true,
  );
}

// ---------- Formatting bar ----------

const TEXT_COLORS = [
  ['Automatic', ''], ['Gray', '#8e8e93'], ['Red', '#e0352b'], ['Orange', '#e8830c'], ['Yellow', '#b38f00'], ['Green', '#2a9d4b'],
  ['Teal', '#1c9bb3'], ['Blue', '#0a6fd8'], ['Indigo', '#5145d6'], ['Purple', '#9c46c9'], ['Pink', '#e0245e'], ['Brown', '#8a6a4b'],
];
const HIGHLIGHTS = [['None', ''], ['Yellow', '#fff1a6'], ['Green', '#cbf2c9'], ['Blue', '#d3e8ff'], ['Pink', '#ffd9e6'], ['Purple', '#e8ddff'], ['Orange', '#ffe2bf']];

function fmtCmd(cmd) {
  const ed = els.editor.editor;
  const c = () => ed.chain().focus();
  if (getSettings().viewMode === 'draw') setView('edit');
  switch (cmd) {
    case 'undo': return c().undo().run();
    case 'redo': return c().redo().run();
    case 'bold': return c().toggleBold().run();
    case 'italic': return c().toggleItalic().run();
    case 'underline': return c().toggleUnderline().run();
    case 'strike': return c().toggleStrike().run();
    case 'sup': return c().toggleSuperscript().run();
    case 'sub': return c().toggleSubscript().run();
    case 'code-inline': return c().toggleCode().run();
    case 'align-left': case 'align-center': case 'align-right': case 'align-justify':
      return c().setTextAlign(cmd.slice(6)).run();
    case 'bullets': return c().toggleBulletList().run();
    case 'numbers': return c().toggleOrderedList().run();
    case 'checklist': return c().toggleTaskList().run();
    case 'indent': return c().sinkListItem(ed.isActive('taskItem') ? 'taskItem' : 'listItem').run() || toast('Indent works inside lists. Start a list first.');
    case 'outdent': return c().liftListItem(ed.isActive('taskItem') ? 'taskItem' : 'listItem').run();
    case 'rule': return c().setHorizontalRule().run();
    case 'table': return c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case 'image': return $('#noteImageInput').click();
    case 'chart': return openDiagramEditor({ kind: 'chart' });
    case 'diagram': return openDiagramEditor({ kind: 'diagram' });
    case 'table-row': return c().addRowAfter().run() || toast('Put the cursor in a table first.');
    case 'table-col': return c().addColumnAfter().run() || toast('Put the cursor in a table first.');
    case 'table-del': return c().deleteTable().run() || toast('Put the cursor in a table first.');
    case 'clear': return c().unsetAllMarks().clearNodes().run();
    case 'link': {
      const prev = ed.getAttributes('link').href || '';
      const url = prompt('Link address (leave empty to remove the link):', prev || 'https://');
      if (url === null) return;
      if (!url.trim() || url.trim() === 'https://') return c().extendMarkRange('link').unsetLink().run();
      if (ed.state.selection.empty && !prev) return c().insertContent(`<a href="${esc(url.trim())}">${esc(url.trim())}</a>`).run();
      return c().extendMarkRange('link').setLink({ href: url.trim() }).run();
    }
    case 'math': {
      const sel = els.editor.selectedText().trim();
      const latex = sel || prompt('Equation (LaTeX), e.g.  E = mc^2   or   \\frac{a}{b}', '');
      if (!latex) return;
      return c().insertInlineMath({ latex }).run();
    }
    case 'time': return c().insertContent(`${getTimestamp()} `).run();
    case 'star': return els.editor.togglePrefix('⭐ ');
    case 'confused': return els.editor.togglePrefix('❓ ');
    case 'todo-pin': return els.editor.togglePrefix('📌 ');
    case 'def': {
      if (els.editor.currentLine().includes('::')) return toast('This line is already a definition (term :: meaning).');
      if (!els.editor.currentLine().trim()) {
        c().insertContent(' :: ').run();
        const { from } = ed.state.selection;
        return ed.commands.setTextSelection(from - 4);
      }
      return els.editor.appendToBlock(' :: ');
    }
    case 'explain': return explainHere();
    case 'ask': {
      const sel = els.editor.selectedText();
      if (sel) setAskSelection(sel);
      return focusAsk();
    }
    case 'catchup': return runReview('catchup');
  }
}

function applyStyle(v) {
  const c = els.editor.editor.chain().focus();
  if (v === 'p') c.setParagraph();
  else if (v === 'quote') c.setParagraph().toggleBlockquote();
  else if (v === 'code') c.toggleCodeBlock();
  else c.setHeading({ level: Number(v.slice(1)) });
  c.run();
}

function onMathClick(node, pos, kind) {
  const latex = prompt('Edit equation (LaTeX). Leave empty to delete it.', node.attrs.latex);
  if (latex === null) return;
  const ed = els.editor.editor;
  if (!latex.trim()) return ed.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
  const cmd = kind === 'block' ? 'updateBlockMath' : 'updateInlineMath';
  if (ed.commands[cmd]) ed.chain().focus().setNodeSelection(pos)[cmd]({ latex }).run();
}

/** Keep the bar in sync with the text under the cursor (bold lit up, current style, font, size…). */
function renderRibbon() {
  const ed = els.editor.editor;
  if (!ed) return;
  const active = {
    bold: ed.isActive('bold'), italic: ed.isActive('italic'), underline: ed.isActive('underline'), strike: ed.isActive('strike'),
    bullets: ed.isActive('bulletList'), numbers: ed.isActive('orderedList'), checklist: ed.isActive('taskList'), link: ed.isActive('link'),
    sup: ed.isActive('superscript'), sub: ed.isActive('subscript'), 'code-inline': ed.isActive('code'),
  };
  $$('#toolbar [data-cmd]').forEach((b) => b.classList.toggle('active', !!active[b.dataset.cmd]));
  $('#fmtStyle').value = ed.isActive('heading', { level: 1 }) ? 'h1' : ed.isActive('heading', { level: 2 }) ? 'h2' : ed.isActive('heading', { level: 3 }) ? 'h3' : ed.isActive('blockquote') ? 'quote' : ed.isActive('codeBlock') ? 'code' : 'p';
  const ts = ed.getAttributes('textStyle');
  const font = $('#fmtFont');
  font.value = [...font.options].some((o) => o.value === (ts.fontFamily || '')) ? ts.fontFamily || '' : '';
  $('#fmtSize').value = ts.fontSize ? String(parseInt(ts.fontSize, 10)) : '';
  $('#colorBar').style.background = ts.color || 'currentColor';
  $('#hlBar').style.background = ed.getAttributes('highlight').color || 'transparent';
  const align = ['center', 'right', 'justify'].find((a) => ed.isActive({ textAlign: a })) || 'left';
  if ($('#alignIcon').dataset.a !== align) {
    $('#alignIcon').dataset.a = align;
    $('#alignIcon').innerHTML = icon(`align-${align}`);
  }
  $$('#toolbar [data-cmd^="align-"]').forEach((b) => b.classList.toggle('active', b.dataset.cmd === `align-${align}`));
}

function wireRibbon() {
  const bar = $('#toolbar');
  // Keep the editor's selection when clicking buttons.
  bar.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault());
  bar.addEventListener('click', (e) => {
    const pop = e.target.closest('[data-pop]');
    if (pop) {
      const panel = $(`[data-popover="${pop.dataset.pop}"]`, bar);
      const open = panel.hidden;
      $$('.popover', bar).forEach((p) => (p.hidden = true));
      panel.hidden = !open;
      if (open) {
        // The bar scrolls sideways, so menus are positioned on screen rather than inside it.
        const r = pop.getBoundingClientRect();
        panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8))}px`;
        panel.style.top = `${r.bottom + 2}px`;
      }
      return;
    }
    const b = e.target.closest('[data-cmd]');
    if (b) {
      $$('.popover', bar).forEach((p) => (p.hidden = true));
      fmtCmd(b.dataset.cmd);
      return;
    }
    const sw = e.target.closest('[data-color], [data-hl]');
    if (sw) {
      const c = els.editor.editor.chain().focus();
      if (sw.dataset.color !== undefined) (sw.dataset.color ? c.setColor(sw.dataset.color) : c.unsetColor()).run();
      else (sw.dataset.hl ? c.setHighlight({ color: sw.dataset.hl }) : c.unsetHighlight()).run();
      $$('.popover', bar).forEach((p) => (p.hidden = true));
    }
  });
  document.addEventListener('mousedown', (e) => !e.target.closest('#toolbar .pop-wrap') && $$('#toolbar .popover').forEach((p) => (p.hidden = true)));
  $('[data-popover="color"]', bar).innerHTML = `<div class="pop-title">Text colour</div><div class="swatch-grid">${TEXT_COLORS.map(([n, c]) => `<button data-color="${c}" title="${n}" class="sw ${c ? '' : 'auto'}" style="--c:${c || 'transparent'}">${c ? '' : 'A'}</button>`).join('')}</div>`;
  $('[data-popover="highlight"]', bar).innerHTML = `<div class="pop-title">Highlight</div><div class="swatch-grid">${HIGHLIGHTS.map(([n, c]) => `<button data-hl="${c}" title="${n}" class="sw ${c ? '' : 'none'}" style="--c:${c || 'transparent'}"></button>`).join('')}</div>`;
  $('#fmtStyle').onchange = (e) => applyStyle(e.target.value);
  $('#fmtFont').onchange = (e) => {
    const c = els.editor.editor.chain().focus();
    (e.target.value ? c.setFontFamily(e.target.value) : c.unsetFontFamily()).run();
  };
  $('#fmtSize').onchange = (e) => {
    const c = els.editor.editor.chain().focus();
    (e.target.value ? c.setFontSize(`${e.target.value}px`) : c.unsetFontSize()).run();
  };
  const ed = els.editor.editor;
  ed.on('selectionUpdate', renderRibbon);
  ed.on('transaction', renderRibbon);
  // Timestamp chips: click to replay the recording from that moment.
  els.editor.dom.addEventListener('click', (e) => {
    const chip = e.target.closest('.ts-chip');
    if (!chip || !S.audio.length) return;
    const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(chip.dataset.ts);
    if (m && !playAt(clockToMs(m[1], m[2], m[3]))) toast('No recording covers that timestamp.');
  });
  renderRibbon();
}

// ---------- Panel tabs & layout ----------

// Three tabs: Assistant (chat + study tools), Lecture (recording, transcript, live summary), Sources.
// Older names still work: 'live' opens the live summary inside Lecture, 'review' the study tools.
const TOP_TAB = { ask: 'ask', review: 'ask', transcript: 'transcript', live: 'transcript', sources: 'sources' };
function switchTab(tab) {
  if (!TOP_TAB[tab]) tab = 'ask';
  const live = tab === 'live';
  if (live) tab = 'transcript';
  setSettings({ rightTab: tab });
  const top = TOP_TAB[tab];
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === top));
  if (top === 'transcript') $('.tabs [data-tab=transcript]').classList.remove('dot');
  $('#subAssistant').hidden = top !== 'ask';
  $$('#subAssistant button').forEach((b) => b.classList.toggle('active', b.dataset.sub === tab));
  if (getSettings().panelHidden) togglePanel(false);
  $$('.panel .tab').forEach((t) => (t.hidden = t.id !== `tab-${tab}`));
  if (live) {
    $('#liveBox').open = true;
    $('#liveBox').scrollIntoView({ block: 'nearest' });
  }
  if (getSettings().focusMode) toggleFocus(false);
}

function toggleFocus(force) {
  const on = force === undefined ? !getSettings().focusMode : force;
  setSettings({ focusMode: on });
  els.app.classList.toggle('focus', on);
}

function toggleTheme() {
  setSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' });
  applyAppearance();
}

function togglePanel(force) {
  const hidden = force === undefined ? !getSettings().panelHidden : !force;
  setSettings({ panelHidden: hidden });
  applyAppearance();
  if (!hidden && getSettings().focusMode) toggleFocus(false);
}

function toggleSidebar() {
  if (window.innerWidth < 1100) els.app.classList.toggle('show-sidebar');
  else els.app.classList.toggle('no-sidebar');
}

/**
 * Drag a handle to resize something horizontally. `apply(x)` gets the pointer's x and returns the value to keep;
 * the value is stored under `key` and handed to `apply` again (as a stored value) on the next visit.
 */
function dragResizer(handle, { apply, restore, reset, key }) {
  try {
    const v = localStorage.getItem(key);
    if (v) restore(v);
  } catch {}
  handle.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('drag');
    document.body.classList.add('resizing');
    let last = null;
    const move = (ev) => (last = apply(ev.clientX));
    const up = () => {
      handle.classList.remove('drag');
      document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      if (last != null) try { localStorage.setItem(key, String(last)); } catch {}
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('lostpointercapture', up, { once: true });
  });
  handle.addEventListener('dblclick', () => {
    reset();
    try { localStorage.removeItem(key); } catch {}
  });
}

function wireResizers() {
  const root = document.documentElement;
  // The assistant panel on the right.
  dragResizer($('#panelResizer'), {
    key: 'cnt-panel-w',
    apply: (x) => {
      const w = Math.round(Math.min(Math.max(window.innerWidth - x, 260), window.innerWidth * 0.7));
      root.style.setProperty('--panel-w', `${w}px`);
      return `${w}px`;
    },
    restore: (v) => root.style.setProperty('--panel-w', v),
    reset: () => root.style.removeProperty('--panel-w'),
  });
  // The sidebar on the left.
  dragResizer($('#sideResizer'), {
    key: 'cnt-side-w',
    apply: (x) => {
      const w = Math.round(Math.min(Math.max(x - els.app.getBoundingClientRect().left, 190), 440));
      els.app.style.setProperty('--side-user', `${w}px`);
      return `${w}px`;
    },
    restore: (v) => els.app.style.setProperty('--side-user', v),
    reset: () => els.app.style.removeProperty('--side-user'),
  });
  // Split view: your notes on the left, the AI notes on the right.
  const wrap = $('#editorWrap');
  const setSplit = (r) => {
    wrap.style.setProperty('--split-l', `${r}fr`);
    wrap.style.setProperty('--split-r', `${1 - r}fr`);
  };
  dragResizer($('#splitResizer'), {
    key: 'cnt-split',
    apply: (x) => {
      const b = wrap.getBoundingClientRect();
      const r = Math.round(Math.min(Math.max((x - b.left) / b.width, 0.2), 0.8) * 1000) / 1000;
      setSplit(r);
      return r;
    },
    restore: (v) => setSplit(Number(v) || 0.5),
    reset: () => setSplit(0.5),
  });
}

/** Put every pane back to its default size. */
function resetLayout() {
  for (const k of ['cnt-panel-w', 'cnt-side-w', 'cnt-split', 'cnt-lecture-top']) try { localStorage.removeItem(k); } catch {}
  document.documentElement.style.removeProperty('--panel-w');
  els.app.style.removeProperty('--side-user');
  $('#editorWrap').style.setProperty('--split-l', '1fr');
  $('#editorWrap').style.setProperty('--split-r', '1fr');
  $('#lectureTop').style.maxHeight = '';
}

// ---------- Wiring ----------


// ---------- Table editing ----------
// A small bar above the table you're in: add/remove rows and columns, header row, merge cells.
// Drag a column's right edge to resize it.
function renderTableBar() {
  const bar = $('#tableBar');
  const ed = els.editor.editor;
  const inTable = ed.isActive('table') && getSettings().viewMode !== 'draw';
  if (!inTable) return (bar.hidden = true);
  const { $from } = ed.state.selection;
  let tablePos = null;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'table') { tablePos = $from.before(d); break; }
  const dom = tablePos != null ? ed.view.nodeDOM(tablePos) : null;
  const el = dom?.nodeType === 1 ? dom : null;
  if (!el) return (bar.hidden = true);
  bar.hidden = false;
  const r = el.getBoundingClientRect();
  const box = $('#editor').getBoundingClientRect();
  const h = bar.offsetHeight || 34;
  const top = Math.max(box.top + 4, Math.min(r.top - h - 6, r.bottom - h));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(Math.max(box.left + 8, Math.min(r.left, box.right - bar.offsetWidth - 8)))}px`;
  bar.style.visibility = r.bottom < box.top || r.top > box.bottom ? 'hidden' : '';
  const m = bar.querySelector('[data-tb=merge]');
  const split = ed.can().splitCell();
  m.innerHTML = icon(split ? 'cells-split' : 'cells-merge');
  m.title = split ? 'Split this merged cell' : 'Merge the selected cells (drag across cells to select them)';
  m.disabled = !split && !ed.can().mergeCells();
}

function wireTableBar() {
  const bar = $('#tableBar');
  const ed = els.editor.editor;
  ed.on('selectionUpdate', renderTableBar);
  ed.on('update', renderTableBar);
  ed.on('blur', () => setTimeout(() => !bar.contains(document.activeElement) && !ed.isFocused && (bar.hidden = true), 150));
  $('#editor').addEventListener('scroll', () => !bar.hidden && renderTableBar(), { passive: true });
  window.addEventListener('resize', () => !bar.hidden && renderTableBar());
  bar.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor in the table
  bar.onclick = (e) => {
    const b = e.target.closest('[data-tb]');
    if (!b) return;
    const c = () => ed.chain().focus();
    ({
      rowBefore: () => c().addRowBefore().run(),
      rowAfter: () => c().addRowAfter().run(),
      delRow: () => c().deleteRow().run(),
      colBefore: () => c().addColumnBefore().run(),
      colAfter: () => c().addColumnAfter().run(),
      delCol: () => c().deleteColumn().run(),
      header: () => c().toggleHeaderRow().run(),
      merge: () => (ed.can().splitCell() ? c().splitCell().run() : c().mergeCells().run()),
      fit: () => {
        // Clear every stored column width in this table.
        const { $from } = ed.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name !== 'table') continue;
          const start = $from.before(d);
          const tr = ed.state.tr;
          $from.node(d).descendants((n, p) => {
            if (n.attrs?.colwidth) tr.setNodeMarkup(start + 1 + p, null, { ...n.attrs, colwidth: null });
          });
          ed.view.dispatch(tr);
          // The table view doesn't clear widths it already drew; do it here.
          const el = ed.view.nodeDOM(start);
          el?.querySelectorAll?.('col').forEach((col) => (col.style.width = ''));
          const t = el?.querySelector?.('table');
          if (t) t.style.width = '';
          break;
        }
      },
      delTable: () => c().deleteTable().run(),
    })[b.dataset.tb]?.();
    renderTableBar();
  };
}


// ---------- Combined view: my notes + the AI's, merged into one ----------

function combineSig(n) {
  const s = `${els.editor.value}\u0000${n.aiNotes || ''}`;
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}

function renderCombined({ auto = false } = {}) {
  const n = S.note;
  if (!n) return;
  const read = $('#combinedRead');
  const st = $('#combinedStatus');
  const busy = S.combineBusy === n;
  const hasAi = !!n.aiNotes?.trim();
  const stale = n.combined && n.combinedSig !== combineSig(n);
  $('#combinedGo').disabled = busy;
  $('#combinedCopy').disabled = $('#combinedSave').disabled = !n.combined || busy;
  if (busy) return (st.textContent = 'Merging…');
  if (!hasAi && !n.combined) {
    st.textContent = '';
    read.innerHTML = `<div class="ai-placeholder"><p><b>Your notes and the AI's, merged into one.</b></p><p>Record a lecture: the AI writes its notes in the Split view, and this view combines them with yours, keeping everything you wrote in your own words and adding what you missed in the right places. Your own notes are never changed.</p></div>`;
    return;
  }
  st.textContent = !n.combined ? '' : stale ? 'Your notes or the AI notes changed since · press Update' : 'Up to date';
  if (n.combined) {
    read.innerHTML = renderMarkdown(withImages(n.combined));
    if (S.audio.length) linkTimestamps(read);
  } else read.innerHTML = '<p class="muted">Press Update to combine your notes with the AI notes.</p>';
  if (auto && (!n.combined || stale) && hasAi && getSettings().anthropicKey && !S.combineBusy) runCombine();
}

async function runCombine() {
  const n = S.note;
  if (!n) return;
  if (!getSettings().anthropicKey) return toast('Add your Anthropic API key in Settings first.', { error: true });
  if (!n.aiNotes?.trim()) {
    n.combined = els.editor.value;
    n.combinedSig = combineSig(n);
    persistNote();
    return renderCombined();
  }
  S.combineBusy = n;
  S.combineAbort = new AbortController();
  const sig = combineSig(n);
  renderCombined();
  const read = $('#combinedRead');
  let raf;
  try {
    const r = await mergeNotes({
      course: S.course,
      mine: els.editor.value,
      ai: n.aiNotes,
      aiMode: aiMode(),
      signal: S.combineAbort.signal,
      onUpdate: ({ text }) => {
        if (S.note !== n) return;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => (read.innerHTML = renderMarkdown(withImages(text))));
      },
    });
    cancelAnimationFrame(raf);
    const out = (r.text || '').trim();
    if (out) {
      n.combined = out;
      n.combinedSig = sig;
      n.combinedAt = Date.now();
      await store.put('notes', n);
    }
  } catch (e) {
    if (e.name !== 'AbortError') toast(`Could not combine: ${e.message}`, { error: true });
  } finally {
    S.combineBusy = null;
    if (S.note === n) renderCombined();
  }
}

function wireCombined() {
  $('#combinedGo').onclick = () => runCombine();
  $('#combinedCopy').onclick = () => navigator.clipboard.writeText(S.note?.combined || '').then(() => toast('Copied'));
  $('#combinedSave').onclick = async () => {
    const n = S.note;
    if (!n?.combined) return;
    const copy = await duplicateLecture(n, { content: n.combined, title: `${n.title} (combined)` });
    if (copy) toast('Saved as a new lecture.');
  };
  $('#aiMoveIn').onclick = () => {
    const n = S.note;
    const md = els.editor.extractAiBlocks();
    if (!md) return;
    n.aiNotes = `${(n.aiNotes || '').trimEnd()}${n.aiNotes?.trim() ? '\n\n' : ''}${md}\n`;
    onEdit();
    saveNow();
    renderAiNotes();
    toast('The AI parts of your page are now in the AI pane. Undo with Ctrl+Z on your page if needed.', { ms: 5000 });
  };
}

/** Save everything, then reload (used when the app was updated while open). */
window.__cntReload = async () => {
  try {
    if (S.recorder || S.transcriber) return toast('Stop recording first, then reload.');
    await saveNow();
  } catch {}
  location.reload();
};

/** Click feedback: a ripple from where you pressed, and a pop when a toggle switches on. */
function wireClickFeedback() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener(
    'pointerdown',
    (e) => {
      const b = e.target.closest('button, .btn, label.btn, .tabs button');
      if (!b || b.disabled || b.closest('.rich, .toolbar .text-btn, .ProseMirror')) return;
      const r = b.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      const host = document.createElement('div');
      host.className = 'ripple-host';
      const cs = getComputedStyle(b);
      Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: cs.borderRadius, color: cs.color });
      const size = Math.hypot(r.width, r.height) * 2;
      const dot = document.createElement('span');
      Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
      host.appendChild(dot);
      // Inside a dialog the ripple must live in the dialog (top layer) to be seen.
      (b.closest('dialog[open]') || document.body).appendChild(host);
      setTimeout(() => host.remove(), 600);
    },
    { passive: true },
  );
  // Pop: switches, stars, segmented choices and swatches as they become active.
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('input.switch:checked, input[type=checkbox]:checked')) bump(t);
    if (t.matches('.set-seg input, .swatch input')) bump(t.nextElementSibling || t);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.star, .seg button, [data-star], #webBtn, .mark-btn');
    if (b) setTimeout(() => bump(b), 0);
  });
}
function bump(el) {
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth; // restart the animation
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 350);
}
/** A short green flash on a button when the thing it started has finished. */
function flashOk(el) {
  if (!el) return;
  el.classList.remove('flash-ok');
  void el.offsetWidth;
  el.classList.add('flash-ok');
  setTimeout(() => el.classList.remove('flash-ok'), 750);
}

function wire() {
  wireTableBar();
  wireClickFeedback();
  wireResizers();
  // Any part of the app that fails to load because a newer version was published meanwhile.
  window.addEventListener('vite:preloadError', () => {
    if (S.updateWarned) return;
    S.updateWarned = true;
    toast('A newer version of the app was published. Reload to get it (your notes are saved).', { ms: 15000, action: { label: 'Reload', run: () => window.__cntReload() } });
  });
  wireCombined();
  $('#courseSelect').onchange = (e) => selectCourse(e.target.value);
  $('#courseAddBtn').onclick = () => courseDialog();
  $('#courseEditBtn').onclick = () => S.course && courseDialog(S.course);
  $('#newNoteBtn').onclick = newNote;
  $('#noteSearch').oninput = renderNoteList;
  $('#settingsBtn').onclick = () => settingsDialog();
  $('#helpBtn').onclick = shortcutsDialog;
  $('#paletteBtn').onclick = () => openPalette();
  els.toast.onclick = () => (els.toast.hidden = true);
  $('#cardsBtn').onclick = flashcardsDialog;
  $('#sidebarToggle').onclick = toggleSidebar;
  $('#focusBtn').onclick = () => toggleFocus();
  $('#panelToggle').onclick = () => togglePanel();
  $('#themeBtn').onclick = toggleTheme;
  $('#sideScrim').onclick = () => els.app.classList.remove('show-sidebar');
  // Moving between window sizes: don't leave the drawer open or a stale layout behind.
  matchMedia('(max-width: 1100px)').addEventListener?.('change', () => els.app.classList.remove('show-sidebar', 'no-sidebar'));
  $('#classBtn').onclick = () => toggleClass();
  $('#micBtn').onclick = toggleMic;
  $('#micBtn2').onclick = toggleMic;
  $('#catchupBtn').onclick = () => runReview('catchup');
  $('#transcriptCopy').onclick = () =>
    navigator.clipboard.writeText((S.note.transcript || []).map((t) => `[${t.clock}] ${t.text}`).join('\n')).then(() => (toast('Transcript copied'), flashOk($('#transcriptCopy'))));
  $('#transcriptClear').onclick = () => {
    if (!confirm('Clear this lecture\'s transcript?')) return;
    S.note.transcript = [];
    persistNote();
    renderTranscript();
  };
  $('#genCardsBtn').onclick = generateCards;
  $('#studyBtn').onclick = studyHub;
  $('#deadlinesBtn').onclick = deadlinesDialog;
  $$('#modeSeg button').forEach((b) => (b.onclick = () => setAiMode(b.dataset.mode)));
  $('#webBtn').onclick = () => {
    const on = !getSettings().webSearch;
    setSettings({ webSearch: on });
    renderMode();
    const closed = aiMode() === 'closed';
    toast(on ? (closed ? 'Web search on: your questions can now use the web too (this course is otherwise Closed).' : 'Web search on: the assistant can look things up online and cites the pages.') : 'Web search off.');
  };
  wireLive();
  wireAiNotes();
  wireSlash();
  wireInk();
  wireRecordings();
  pomo.wire();
  $('#extractCardsBtn').onclick = extractDefCards;
  els.title.oninput = onEdit;
  els.date.onchange = onEdit;
  els.title.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.editor.focus();
    }
  };
  $$('.note-head .seg button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $$('.tabs button').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
  $$('#styleSeg button').forEach((b) => (b.onclick = () => setStyle(b.dataset.style)));

  wireRibbon();

  // More menu
  const menu = $('#moreMenu');
  $('#moreBtn').onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  document.addEventListener('click', () => (menu.hidden = true));
  menu.onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.act;
    menu.hidden = true;
    if (a === 'drive-save') saveToDrive();
    else if (a === 'export-md') download(`${safeName(`${S.note.date} ${S.note.title}`)}.md`, `# ${S.note.title}\n\n${fullMarkdown({ ...S.note, content: els.editor.value })}`);
    else if (a === 'copy-md') navigator.clipboard.writeText(els.editor.value).then(() => toast('Copied'));
    else if (a === 'print') {
      const prev = getSettings().viewMode;
      if (prev !== 'edit') setView('edit');
      setTimeout(() => {
        window.print();
        if (prev !== 'edit') setView(prev);
      }, 50);
    } else if (a === 'history') historyDialog();
    else if (a === 'rewrite') openRewrite();
    else if (a === 'delete') deleteLecture(S.note);
    else if (a === 'duplicate') duplicateLecture(S.note);
    else if (a === 'pin') {
      S.note.pinned = !S.note.pinned;
      await persistNote();
      sortNotes();
      renderNoteList();
      toast(S.note.pinned ? 'Pinned to the top of the list' : 'Unpinned');
    }
  };

  // Ask box
  els.askForm.onsubmit = (e) => {
    e.preventDefault();
    if (S.busy) return S.abort?.abort();
    const q = els.askInput.value;
    els.askInput.value = '';
    autoGrow();
    sendQuestion(q);
  };
  const autoGrow = () => {
    els.askInput.style.height = 'auto';
    els.askInput.style.height = Math.min(160, els.askInput.scrollHeight + 2) + 'px';
  };
  els.askInput.addEventListener('input', autoGrow);
  els.askInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      els.askForm.requestSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      els.editor.focus();
    }
  });
  $('#selChip button').onclick = () => setAskSelection('');
  $$('.chips [data-q]').forEach(
    (b) =>
      (b.onclick = () => {
        const typed = els.askInput.value.trim();
        const target = S.askSelection || typed;
        els.askInput.value = '';
        sendQuestion(QUICK[b.dataset.q](target), { selection: '' });
        setAskSelection('');
      }),
  );
  $('#newChatBtn').onclick = () => {
    if (!S.note.chat.length) return;
    if (!confirm('Start a new chat for this lecture? The current conversation will be cleared.')) return;
    S.note.chat = [];
    persistNote();
    renderChat();
  };
  els.chat.addEventListener('click', (e) => e.target.closest('[data-open-settings]') && settingsDialog());

  // Global shortcuts
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (els.modal.open && !(mod && k === 's')) return;
    if (e.defaultPrevented && els.editor.dom.contains(e.target)) return; // the editor handled it
    if (getSettings().viewMode === 'draw' && inkKeys(e, mod, k)) return;
    if (mod && !e.shiftKey && !e.altKey && k === 'p') {
      e.preventDefault();
      openPalette();
    } else if (mod && !e.shiftKey && !e.altKey && k === 'k') {
      e.preventDefault();
      focusAsk();
    } else if (mod && !e.shiftKey && !e.altKey && k === 'e') {
      e.preventDefault();
      explainHere();
    } else if (mod && e.shiftKey && k === 'u') {
      e.preventDefault();
      runReview('catchup');
    } else if (mod && e.shiftKey && k === 'd') {
      e.preventDefault();
      setStyle(getSettings().answerStyle === 'quick' ? 'deep' : 'quick');
      toast(`Answers: ${getSettings().answerStyle === 'quick' ? 'Quick' : 'Deep'}`);
    } else if (mod && (k === '/' || e.code === 'Slash')) {
      e.preventDefault();
      shortcutsDialog();
    } else if (mod && (e.key === '\\' || e.code === 'Backslash')) {
      e.preventDefault();
      toggleFocus();
    } else if (mod && e.altKey && e.code === 'KeyI') {
      e.preventDefault();
      runAiNotes({ manual: true });
    } else if (mod && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      toggleTheme();
    } else if (mod && e.altKey && e.code === 'KeyJ') {
      e.preventDefault();
      togglePanel();
    } else if (mod && e.altKey && e.code === 'KeyB') {
      e.preventDefault();
      toggleSidebar();
    } else if (mod && e.altKey && e.code === 'KeyN') {
      e.preventDefault();
      newNote();
    } else if (mod && e.altKey && e.code === 'KeyS') {
      e.preventDefault();
      toggleClass();
    } else if (mod && e.altKey && e.code === 'KeyM') {
      e.preventDefault();
      toggleMic();
    } else if (mod && e.shiftKey && k === 'p') {
      e.preventDefault();
      const order = ['edit', 'ai', 'draw'];
      setView(order[(order.indexOf(getSettings().viewMode) + 1) % order.length]);
    } else if (mod && e.shiftKey && k === 'f') {
      e.preventDefault();
      if (window.innerWidth < 1100) els.app.classList.add('show-sidebar');
      els.app.classList.remove('no-sidebar');
      $('#noteSearch').focus();
    } else if (mod && !e.shiftKey && !e.altKey && k === 's') {
      e.preventDefault();
      saveNow().then(() => (S.note?.driveFileId ? saveToDrive() : toast('Saved')));
    } else if (e.altKey && !mod && /^Digit[1-5]$/.test(e.code)) {
      e.preventDefault();
      switchTab(['ask', 'transcript', 'sources', 'review', 'live'][Number(e.code.slice(-1)) - 1]);
    } else if (mod && e.altKey && e.code === 'KeyP') {
      e.preventDefault();
      playCurrentLine();
    } else if (mod && e.altKey && e.code === 'KeyL') {
      e.preventDefault();
      runLive({ manual: true });
    } else if (mod && e.altKey && e.code === 'KeyO') {
      e.preventDefault();
      setAiMode(aiMode() === 'closed' ? 'open' : 'closed');
      toast(`Assistant: ${AI_MODES[aiMode()].label} – ${AI_MODES[aiMode()].hint}`);
    } else if (mod && e.altKey && e.code === 'KeyD') {
      e.preventDefault();
      setView(getSettings().viewMode === 'draw' ? S.prevView || 'edit' : (S.prevView = getSettings().viewMode, 'draw'));
    } else if (e.key === 'Escape') {
      els.citePop.hidden = true;
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (S.note) {
      scheduleSave.flush();
    }
    if (inkDirty) inkSave.flush();
    // Closing the page ends the recording and live transcript: ask first.
    if (S.recorder || S.transcriber) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    rememberPos();
    saveNow();
  });
}

// ---------- Boot ----------

async function init() {
  applyAppearance();
  wire();
  const s = getSettings();
  setView(s.viewMode);
  setStyle(s.answerStyle);
  switchTab(s.rightTab || 'ask');
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  setInterval(liveTick, 15000);
  setInterval(aiNotesTick, 3000);
  setInterval(sttWatchdog, 2000);
  await loadCourses();
  renderCourses();
  // Offline indicator: notes keep saving locally, online features pause.
  const online = () => ($('#offline').hidden = navigator.onLine);
  window.addEventListener('online', online);
  window.addEventListener('offline', online);
  online();
  setTimeout(() => syncNow({ startup: true }), 1500);
  setInterval(() => syncNow({ background: true }), 5 * 60000);
  document.addEventListener('visibilitychange', () => document.hidden && S.libDirty && syncNow({ background: true }));
  renderSyncBtn();
  if (!S.courses.length) return welcome();
  await selectCourse(s.lastCourseId);
}

init().catch((e) => {
  console.error(e);
  toast('Failed to start: ' + e.message, { error: true, ms: 10000 });
});


// ---------- Pictures, charts and diagrams in notes ----------

watchDiagramPlaceholders({
  onInsert: (code) => {
    if (getSettings().viewMode !== 'edit') setView('edit');
    els.editor.setDiagram(code);
    toast('Diagram added to your notes. Click Edit on it to change it.');
  },
});

$('#noteImageInput').onchange = (e) => {
  addNoteImages([...e.target.files], null);
  e.target.value = '';
};

async function addNoteImages(files, pos) {
  if (getSettings().viewMode === 'draw') setView('edit');
  for (const f of files) {
    try {
      els.editor.insertImage(await imageFileToDataUrl(f), pos);
    } catch (e) {
      toast(e.message, { error: true });
    }
  }
}

$('#inkToNotes').onclick = async () => {
  const img = await sketchImage();
  if (!img) return toast('Nothing drawn on this page yet.');
  setView('edit');
  els.editor.insertImage(img);
  toast('Your drawing was added to your typed notes.');
};

/**
 * The chart / diagram editor. Describe it and let the AI draw it, type data for a chart,
 * start from a template, or edit the Mermaid code directly. Live preview on the right.
 */
function openDiagramEditor({ code = '', pos = null, kind = 'auto' } = {}) {
  const editing = pos != null;
  const isChart = kind === 'chart' || /^\s*(pie|xychart|quadrantChart)/.test(code);
  const templates = Object.entries(DIAGRAM_TEMPLATES).filter(([, t]) => (kind === 'auto' || editing ? true : !!t.chart === (kind === 'chart')));
  const noKey = !getSettings().anthropicKey;
  const startTab = editing ? 'code' : isChart ? 'data' : 'describe';
  openModal(
    `<h2>${editing ? 'Edit' : 'Insert'} ${isChart ? 'chart' : 'diagram'} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="dg">
      <div class="dg-left">
        <div class="seg" id="dgTabs">
          <button data-t="describe">Describe</button>
          ${isChart ? '<button data-t="data">Enter data</button>' : ''}
          <button data-t="template">Templates</button>
          <button data-t="code">Code</button>
        </div>
        <div data-p="describe" class="dg-pane">
          <textarea id="dgDesc" rows="5" placeholder="${isChart ? 'e.g. Bar chart of GDP growth for the countries in my notes' : editing ? 'e.g. Add a step between B and C called "Check"' : 'e.g. The stages of the cell cycle as a cycle, or a mind map of today\'s lecture'}"></textarea>
          <div class="row"><button class="primary" id="dgAi" ${noKey ? 'disabled' : ''}>${icon('sparkles', 14)} ${editing ? 'Change it' : 'Draw it'}</button><span class="hint" id="dgAiMsg">${noKey ? 'Add your Anthropic API key in Settings to draw with AI.' : 'Uses your notes and course material.'}</span></div>
        </div>
        ${isChart ? `<div data-p="data" class="dg-pane">
          <div class="row"><select id="dgKind"><option value="bar">Bar chart</option><option value="line">Line chart</option><option value="pie">Pie chart</option></select><input id="dgTitle" placeholder="Title" style="flex:1" /></div>
          <textarea id="dgRows" rows="7" placeholder="One per line: label, value\nMonday, 12\nTuesday, 19\nWednesday, 7"></textarea>
          <div class="hint">You can paste two columns straight from a spreadsheet.</div>
        </div>` : ''}
        <div data-p="template" class="dg-pane"><div class="dg-templates">${templates.map(([k, t]) => `<button data-tpl="${k}">${icon(t.chart ? 'chart' : 'diagram', 14)} ${esc(t.label)}</button>`).join('')}</div></div>
        <div data-p="code" class="dg-pane">
          <textarea id="dgCode" rows="12" spellcheck="false" class="mono"></textarea>
          <div class="hint">Mermaid code. <a href="https://mermaid.js.org/intro/syntax-reference.html" target="_blank" rel="noopener">Syntax guide</a></div>
        </div>
      </div>
      <div class="dg-right"><div class="dg-preview" id="dgPreview"><div class="muted">Your ${isChart ? 'chart' : 'diagram'} appears here.</div></div><div class="hint danger" id="dgErr"></div></div>
    </div>
    <div class="modal-foot">${editing ? '<button id="dgRemove" class="danger">Remove</button><span class="grow"></span>' : ''}<button data-close>Cancel</button><button class="primary" id="dgSave" disabled>${editing ? 'Save' : 'Insert'}</button></div>`,
    { wide: true },
  );
  const codeEl = $('#dgCode');
  codeEl.value = code;
  let ok = false;
  let drawSeq = 0;
  const preview = async () => {
    const my = ++drawSeq;
    const src = codeEl.value.trim();
    if (!src) {
      ok = false;
      $('#dgSave').disabled = true;
      return;
    }
    try {
      const svg = await renderDiagram(src);
      if (my !== drawSeq || !$('#dgPreview')) return;
      $('#dgPreview').innerHTML = svg;
      $('#dgErr').textContent = '';
      ok = true;
    } catch (e) {
      if (my !== drawSeq || !$('#dgErr')) return;
      $('#dgErr').textContent = e.message;
      ok = false;
    }
    $('#dgSave').disabled = !ok;
  };
  const previewSoon = debounce(preview, 300);
  codeEl.oninput = previewSoon;
  const tab = (t) => {
    $$('#dgTabs button').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
    $$('.dg-pane', els.modalBody).forEach((p) => (p.hidden = p.dataset.p !== t));
    (t === 'describe' ? $('#dgDesc') : t === 'data' ? $('#dgRows') : t === 'code' ? codeEl : null)?.focus();
  };
  $$('#dgTabs button').forEach((b) => (b.onclick = () => tab(b.dataset.t)));
  tab(startTab);
  $$('[data-tpl]', els.modalBody).forEach(
    (b) =>
      (b.onclick = () => {
        codeEl.value = DIAGRAM_TEMPLATES[b.dataset.tpl].code;
        preview();
        tab('code');
      }),
  );
  if (isChart) {
    const fromRows = () => {
      if (!$('#dgRows').value.trim()) return;
      try {
        codeEl.value = chartFromRows($('#dgKind').value, $('#dgTitle').value.trim(), $('#dgRows').value);
        previewSoon();
      } catch (e) {
        $('#dgErr').textContent = e.message;
      }
    };
    $('#dgRows').oninput = fromRows;
    $('#dgTitle').oninput = fromRows;
    $('#dgKind').onchange = fromRows;
  }
  $('#dgAi').onclick = async () => {
    const description = $('#dgDesc').value.trim();
    if (!description) return $('#dgDesc').focus();
    const btn = $('#dgAi');
    btn.disabled = true;
    $('#dgAiMsg').textContent = 'Drawing…';
    const args = { course: S.course, sources: S.sources, note: { ...S.note, content: els.editor.value }, description, kind: isChart ? 'chart' : editing ? 'auto' : kind, current: codeEl.value, aiMode: aiMode() };
    try {
      let out = await makeDiagram(args);
      try {
        await renderDiagram(out);
      } catch (e) {
        $('#dgAiMsg').textContent = 'Fixing a drawing error…';
        out = await makeDiagram({ ...args, fix: { code: out, error: e.message } });
      }
      if (!codeEl.isConnected) return;
      codeEl.value = out;
      await preview();
      $('#dgAiMsg').textContent = ok ? 'Done. Edit the description and draw again to change it.' : 'The drawing has an error; try rewording, or fix it under Code.';
    } catch (e) {
      if ($('#dgAiMsg')) $('#dgAiMsg').textContent = e.message;
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
  };
  $('#dgDesc').onkeydown = (e) => (e.key === 'Enter' && (e.metaKey || e.ctrlKey) ? $('#dgAi').click() : null);
  $('#dgSave').onclick = () => {
    if (!ok) return;
    const src = codeEl.value.trim();
    closeModal();
    if (getSettings().viewMode !== 'edit') setView('edit');
    els.editor.setDiagram(src, pos);
  };
  const rm = $('#dgRemove');
  if (rm) rm.onclick = () => {
    closeModal();
    els.editor.editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
  };
  if (code) preview();
}


// ---------- One page: merging the AI notes into your own ----------

$('#mergeGo').onclick = () => mergeIntoNotes();
$('#mergeBelow').onclick = () => addAiBelow();
$('#mergeView').onclick = () => setView('ai');

const normLine = (l) =>
  l
    .replace(/^\s*(#+|[-*+]|\d+[.)]|>)\s*/, '')
    .replace(/^\[[ xX]\]\s*/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Lines of my notes the merged version dropped (so nothing of mine can get lost). */
function missingLines(mine, merged) {
  const have = normLine(merged.split('\n').map(normLine).join(' '));
  const out = [];
  let fence = false;
  for (const raw of mine.split('\n')) {
    if (/^```/.test(raw.trim())) fence = !fence;
    if (fence || /^```/.test(raw.trim())) continue;
    const l = normLine(raw);
    if (l.length > 3 && !have.includes(l)) out.push(raw.trim());
  }
  return out;
}

async function addAiBelow() {
  const n = S.note;
  if (!n?.aiNotes?.trim()) return toast('No AI notes yet.');
  if (getSettings().viewMode !== 'edit') setView('edit');
  n.history.push({ at: Date.now(), content: els.editor.value, html: els.editor.html });
  els.editor.editor.commands.blur();
  els.editor.insertAiNotes(n.aiNotes);
  n.aiNotesArchive = n.aiNotes;
  n.aiNotes = '';
  await saveNow();
  renderAiNotes();
  toast('The AI notes are now at the end of your notes, marked with a blue bar. One page from here on.', { ms: 6000 });
}

async function mergeIntoNotes() {
  const n = S.note;
  if (!n?.aiNotes?.trim()) return toast('No AI notes to merge.');
  if (!getSettings().anthropicKey) return addAiBelow();
  const mine = els.editor.value;
  if (!mine.trim()) {
    // Nothing of mine yet: the AI notes simply become the page.
    n.history.push({ at: Date.now(), content: mine, html: els.editor.html });
    els.editor.value = n.aiNotes;
    n.aiNotesArchive = n.aiNotes;
    n.aiNotes = '';
    onEdit();
    await saveNow();
    renderAiNotes();
    if (getSettings().viewMode !== 'edit') setView('edit');
    return toast('Done: one page.');
  }
  openModal(
    `<h2>Merge into one page <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <p class="hint">Your notes, with everything from the AI notes that you didn't already have added in the right places. Everything you wrote is kept.</p>
     <div class="md merge-out" id="mergeOut"><p class="muted">Merging…</p></div>
     <div class="modal-foot"><button data-close>Cancel</button><button id="mergeBelow2">Just add the AI notes below instead</button><button class="primary" id="mergeUse" disabled>Use this</button></div>`,
    { wide: true },
  );
  const out = $('#mergeOut');
  $('#mergeBelow2').onclick = () => {
    S.mergeAbort?.abort();
    closeModal();
    addAiBelow();
  };
  S.mergeAbort = new AbortController();
  let raf;
  try {
    const r = await mergeNotes({
      course: S.course,
      mine,
      ai: n.aiNotes,
      aiMode: aiMode(),
      signal: S.mergeAbort.signal,
      onUpdate: ({ text }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => out.isConnected && (out.innerHTML = renderMarkdown(withImages(text || '…'))));
      },
    });
    cancelAnimationFrame(raf);
    if (!out.isConnected) return;
    let merged = r.text.trim();
    if (r.stopReason === 'max_tokens') throw new Error('The notes are too long to merge in one go. Use "Just add the AI notes below" instead.');
    const lost = missingLines(mine, merged);
    if (lost.length) merged += `\n\n## Also in my notes\n${lost.map((l) => (/^[-*+]|^\d+[.)]|^#/.test(l) ? l : `- ${l}`)).join('\n')}`;
    out.innerHTML = renderMarkdown(withImages(merged));
    const use = $('#mergeUse');
    use.disabled = false;
    use.onclick = async () => {
      closeModal();
      if (S.note !== n) return;
      n.history.push({ at: Date.now(), content: mine, html: els.editor.html });
      els.editor.value = merged;
      n.aiNotesArchive = n.aiNotes;
      n.aiNotes = '';
      onEdit();
      await saveNow();
      renderAiNotes();
      if (getSettings().viewMode !== 'edit') setView('edit');
      toast('Merged into one page. ⋯ → History to see your notes as they were.', { ms: 6000 });
    };
  } catch (e) {
    cancelAnimationFrame(raf);
    if (out.isConnected && !e.aborted) out.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
  }
}

$$('#subAssistant button').forEach((b) => (b.onclick = () => switchTab(b.dataset.sub)));


// ---------- Rewrite and standardize ----------

/** The AI reads this lecture's notes and rewrites them in a consistent format. Preview first; replace only if you like it. */
function openRewrite() {
  const n = S.note;
  if (!n) return;
  if (!getSettings().anthropicKey) return toast('Add your Anthropic API key in Settings first.', { error: true });
  const notes = els.editor.value;
  if (!notes.trim()) return toast('Nothing to rewrite yet: this lecture has no notes.');
  const s = getSettings();
  let style = REWRITE_STYLES[s.rewriteStyle] ? s.rewriteStyle : 'standard';
  openModal(
    `<h2>Rewrite and standardize <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <p class="hint">The AI reads this lecture's notes and rewrites them in one consistent format. You see the result first; your current notes stay in ⋯ → Restore earlier version.</p>
     <div class="rw-styles" id="rwStyles">${Object.entries(REWRITE_STYLES)
       .map(([k, v]) => `<button type="button" data-style="${k}"><b>${esc(v.label)}</b><span>${esc(v.hint)}</span></button>`)
       .join('')}</div>
     <div class="row"><input id="rwExtra" placeholder="Anything else? e.g. British spelling, add a glossary at the end" style="flex:1" /></div>
     <label class="check"><input type="checkbox" id="rwFill" ${s.rewriteFill ? 'checked' : ''} /> Fill small gaps from the course material (marked <i>(added)</i>)</label>
     <div class="row"><button class="primary" id="rwGo">${icon('wand', 14)} Rewrite</button><span class="hint" id="rwMsg"></span><span class="grow"></span>
       <div class="seg small" id="rwView" hidden><button data-v="new" class="active">Rewritten</button><button data-v="old">Original</button></div></div>
     <div class="md merge-out" id="rwOut" hidden></div>
     <div class="modal-foot"><button data-close>Cancel</button><button id="rwNew" disabled>Save as a new lecture</button><button class="primary" id="rwUse" disabled>Replace my notes</button></div>`,
    { wide: true },
  );
  const pick = (k) => {
    style = k;
    $$('#rwStyles button').forEach((b) => b.classList.toggle('active', b.dataset.style === k));
  };
  $$('#rwStyles button').forEach((b) => (b.onclick = () => pick(b.dataset.style)));
  pick(style);
  let result = '';
  const out = $('#rwOut');
  const show = (v) => {
    $$('#rwView button').forEach((b) => b.classList.toggle('active', b.dataset.v === v));
    out.innerHTML = renderMarkdown(withImages(v === 'old' ? notes : result || '…'));
  };
  $$('#rwView button').forEach((b) => (b.onclick = () => show(b.dataset.v)));
  $('#rwGo').onclick = async () => {
    const fillGaps = $('#rwFill').checked;
    setSettings({ rewriteStyle: style, rewriteFill: fillGaps });
    S.rewriteAbort?.abort();
    S.rewriteAbort = new AbortController();
    result = '';
    $('#rwGo').disabled = true;
    $('#rwUse').disabled = $('#rwNew').disabled = true;
    $('#rwMsg').textContent = 'Rewriting…';
    out.hidden = false;
    $('#rwView').hidden = true;
    out.innerHTML = '<p class="muted">Reading your notes…</p>';
    let raf;
    try {
      const r = await rewriteNotes({
        course: S.course,
        sources: S.sources,
        note: n,
        notes,
        style,
        extra: $('#rwExtra').value,
        fillGaps,
        aiMode: aiMode(),
        signal: S.rewriteAbort.signal,
        onUpdate: ({ text }) => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => out.isConnected && (out.innerHTML = renderMarkdown(withImages(text || '…'))));
        },
      });
      cancelAnimationFrame(raf);
      if (!out.isConnected) return;
      if (r.stopReason === 'max_tokens') throw new Error('These notes are too long to rewrite in one go.');
      result = plainWithCites(r.text, r.cites).trim();
      if (!result) throw new Error('The AI returned nothing. Try again.');
      show('new');
      $('#rwView').hidden = false;
      $('#rwMsg').textContent = 'Done. Compare with Original, try another style, or use it.';
      $('#rwUse').disabled = $('#rwNew').disabled = false;
    } catch (e) {
      cancelAnimationFrame(raf);
      if (out.isConnected && !e.aborted) {
        $('#rwMsg').textContent = '';
        out.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
      }
    } finally {
      if ($('#rwGo')) {
        $('#rwGo').disabled = false;
        $('#rwGo').innerHTML = `${icon('wand', 14)} Rewrite again`;
      }
    }
  };
  $('#rwUse').onclick = async () => {
    if (!result) return;
    closeModal();
    if (S.note !== n) return;
    n.history.push({ at: Date.now(), content: notes, html: els.editor.html });
    lastSnapshotAt = Date.now();
    if (getSettings().viewMode !== 'edit') setView('edit');
    els.editor.value = result;
    onEdit();
    await saveNow();
    toast('Notes rewritten. ⋯ → Restore earlier version brings back the old ones.', { ms: 6000 });
  };
  $('#rwNew').onclick = async () => {
    if (!result) return;
    closeModal();
    const copy = await duplicateLecture(n, { content: result, title: `${n.title} (${REWRITE_STYLES[style].label.toLowerCase()})` });
    if (!copy) toast('Could not create the new lecture.', { error: true });
  };
  $('#rwGo').focus();
}

/** Markdown with img:<id> pictures swapped for the real images, for previews. */
function withImages(md) {
  return (md || '').replace(/\]\(img:([a-z0-9]+)/g, (m, id) => (imageRegistry.has(id) ? `](${imageRegistry.get(id)}` : m));
}


// ---------- Library sync with Google Drive ----------

const scheduleLibSync = debounce(() => syncNow({ background: true }), 90000);
function markLibDirty() {
  S.libDirty = true;
  renderSyncBtn();
}

function renderSyncBtn() {
  const b = $('#libSyncBtn');
  if (!b) return;
  const s = getSettings();
  let ic = 'cloud';
  let title = 'Keep your library in your Google Drive (click to set up)';
  let cls = 'off';
  if (s.driveSync) {
    if (S.libSyncing) [ic, title, cls] = ['cloud', 'Syncing with Google Drive…', 'busy'];
    else if (S.libSyncError) [ic, title, cls] = ['cloud-alert', `Sync problem: ${S.libSyncError}. Click to try again.`, 'error'];
    else if (!drive.isConnected()) [ic, title, cls] = ['cloud-off', 'Sync paused: click to sign in to Google Drive', 'paused'];
    else [ic, title, cls] = ['cloud-check', `Synced with Google Drive${lastSync() ? ` ${ago(lastSync())}` : ''}. Click to sync now.`, 'ok'];
  }
  if (b.dataset.ic !== ic) {
    b.dataset.ic = ic;
    b.innerHTML = icon(ic);
  }
  b.title = title;
  b.className = `icon-btn sync-btn ${cls}`;
}

/**
 * Sync the library. manual: from a click (may open Google sign-in). startup/background: only when
 * already signed in, otherwise the cloud icon shows "paused" until you click it.
 */
async function syncNow({ manual = false } = {}) {
  const s = getSettings();
  if (!s.driveSync && !manual) return;
  if (!s.driveSync && manual) return syncSetup();
  if (S.libSyncing) return manual && toast('Already syncing…');
  if (!drive.isConnected()) {
    if (!manual) return renderSyncBtn();
    try {
      await drive.connect();
    } catch (e) {
      S.libSyncError = e.message;
      renderSyncBtn();
      return toast(e.message, { error: true, ms: 7000 });
    }
  }
  if (!navigator.onLine) return manual && toast('You are offline. Your notes are safe on this device and will sync later.');
  S.libSyncing = true;
  S.libSyncError = '';
  S.libDirty = false;
  renderSyncBtn();
  const info = () => $('#libSyncInfo');
  try {
    if (S.note) await saveNow();
    const res = await syncLibrary({
      includeAudio: s.driveSyncAudio !== false,
      // A recording that is still being made is synced once it's finished.
      skip: (type, rec) => type === 'audio' && !!S.recorder && rec.noteId === S.note?.id,
      onProgress: (m) => info() && (info().textContent = m),
      confirmMassDelete: async (n) => confirm(`Google Drive says ${n} items were deleted on another device. Delete them here too?\n\nCancel keeps them (they will be uploaded again).`),
    });
    if (res.changed.size) await refreshAfterSync(res.changed);
    const parts = [res.down && `${res.down} updated from Drive`, res.up && `${res.up} uploaded`, res.removed && `${res.removed} removed`, res.conflicts && `${res.conflicts} edited on two devices (the newer version kept, the other is in History)`].filter(Boolean);
    if (manual) toast(parts.length ? `Synced: ${parts.join(', ')}.` : 'Everything is in sync.', { ms: 5000 });
    else if (res.down || res.conflicts) toast(`Synced from Google Drive: ${parts.join(', ')}.`);
    if (info()) info().innerHTML = `Last synced just now. <a href="${folderLink()}" target="_blank" rel="noopener">Open in Drive</a>`;
  } catch (e) {
    console.error(e);
    S.libSyncError = e.message.replace(/^Google Drive: /, '');
    if (manual) toast(`Sync failed: ${S.libSyncError}`, { error: true, ms: 7000 });
    if (info()) info().textContent = `Sync failed: ${S.libSyncError}`;
  } finally {
    S.libSyncing = false;
    renderSyncBtn();
  }
}

/** Show what came in from Drive without interrupting a recording. */
async function refreshAfterSync(changed) {
  await loadCourses();
  if (!S.course || !S.courses.some((c) => c.id === S.course.id)) {
    if (S.recorder || S.transcriber) return renderCourses();
    renderCourses();
    if (!S.courses.length) return;
    if ($('#welcomeGo')) closeModal(); // a new device: your library just arrived
    toast('Your library was loaded from Google Drive.');
    return selectCourse(S.courses[0].id);
  }
  S.course = S.courses.find((c) => c.id === S.course.id);
  renderCourses();
  S.notes = await store.byCourse('notes', S.course.id);
  S.sources = await store.byCourse('sources', S.course.id);
  S.cards = await store.byCourse('cards', S.course.id);
  sortNotes();
  renderNoteList();
  renderSources();
  renderDue();
  const cur = S.note?.id;
  if (cur && changed.has(`notes/${cur}`) && !S.recorder && !S.transcriber) {
    const still = S.notes.find((n) => n.id === cur);
    if (still) await openNote(cur, { skipSave: true });
    else if (S.notes[0]) await openNote(S.notes[0].id, { skipSave: true });
  }
}

function syncSetup() {
  openModal(`<h2>Keep your library in Google Drive <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p>Your courses, lectures (with pictures and drawings), course files, flashcards and recordings are saved to <b>Class Notes/App library</b> in your own Google Drive, and kept in sync on every device where you open this app and sign in.</p>
    <ul class="hint">
      <li>Only you can see it: it's in your Drive, and the app can only open files it created.</li>
      <li>Changes sync automatically every few minutes while you're signed in. Click the cloud icon (bottom left) to sync right away.</li>
      <li>On another device: open the app, add the same Google Client ID in Settings, and click the cloud icon.</li>
      <li>Your Anthropic API key and settings are not uploaded; add the key on each device.</li>
    </ul>
    <label class="check"><input type="checkbox" id="syncAudio" ${getSettings().driveSyncAudio !== false ? 'checked' : ''} /> Include audio recordings (uses more Drive space)</label>
    <div class="modal-foot"><button data-close>Not now</button><button class="primary" id="syncStart">Turn on and sync</button></div>`);
  $('#syncStart').onclick = () => {
    if (!getSettings().googleClientId) {
      closeModal();
      toast('First add your Google OAuth Client ID in Settings → Google Drive (see the README).', { error: true, ms: 8000 });
      return settingsDialog();
    }
    setSettings({ driveSync: true, driveSyncAudio: $('#syncAudio').checked });
    closeModal();
    syncNow({ manual: true });
  };
}

$('#libSyncBtn').onclick = () => syncNow({ manual: true });
setInterval(renderSyncBtn, 60000);
