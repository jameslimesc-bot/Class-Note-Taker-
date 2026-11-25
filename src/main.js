import './styles.css';
import { store, uid, exportAll, importAll } from './store.js';
import { getSettings, setSettings, MODELS } from './settings.js';
import { createEditor } from './editor.js';
import { renderMarkdown, plainWithCites, esc } from './render.js';
import { ask, runTool, TOOLS, makeFlashcards, contextMode, testKey } from './ai.js';
import { LiveTranscriber, speechSupported } from './speech.js';
import { sourceChars } from './retrieval.js';
import { extractSections, canExtract, textToSections } from './extract.js';
import * as drive from './drive.js';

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
  abort: null,
  askSelection: '',
  busy: false,
  syncing: false,
};

const els = {
  app: $('#app'),
  editor: $('#editor'),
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

// ---------- Small utilities ----------

let toastTimer;
function toast(msg, { error = false, ms = 3200 } = {}) {
  els.toast.textContent = msg;
  els.toast.className = 'toast' + (error ? ' error' : '');
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), ms);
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
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--editor-size', `${s.fontSize}px`);
  const fonts = {
    sans: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    serif: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif",
    mono: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  };
  document.documentElement.style.setProperty('--editor-font', fonts[s.editorFont] || fonts.sans);
  try {
    const w = localStorage.getItem('cnt-panel-w');
    if (w) document.documentElement.style.setProperty('--panel-w', w);
  } catch {}
  els.app.classList.toggle('focus', !!s.focusMode);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyAppearance);

// ---------- Courses ----------

async function loadCourses() {
  S.courses = (await store.all('courses')).sort((a, b) => a.name.localeCompare(b.name));
}

function renderCourses() {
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
    }
  };
  const del = $('#delCourse');
  if (del)
    del.onclick = async () => {
      if (!confirm(`Delete "${course.name}" with all its lectures, sources and flashcards? This cannot be undone.\n\nTip: Settings → Export backup first.`)) return;
      for (const kind of ['notes', 'sources', 'cards']) for (const x of await store.byCourse(kind, course.id)) await store.del(kind, x.id);
      await store.del('courses', course.id);
      closeModal();
      S.note = null;
      await loadCourses();
      if (!S.courses.length) return welcome();
      await selectCourse(S.courses[0].id);
    };
}

// ---------- Notes ----------

function sortNotes() {
  S.notes.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
}

function renderNoteList() {
  const q = $('#noteSearch').value.trim().toLowerCase();
  const list = $('#noteList');
  const items = S.notes.filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q));
  list.innerHTML = items.length
    ? ''
    : `<li class="muted" style="cursor:default">${q ? 'No matches.' : 'No lectures yet.'}</li>`;
  for (const n of items) {
    let snip = '';
    if (q) {
      const i = n.content.toLowerCase().indexOf(q);
      if (i >= 0) {
        const s = n.content.slice(Math.max(0, i - 30), i + q.length + 50).replace(/\n/g, ' ');
        snip = esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (m) => `<mark>${m}</mark>`);
      }
    }
    const confused = (n.content.match(/❓/g) || []).length;
    const li = h(`<li class="${S.note?.id === n.id ? 'active' : ''}" data-id="${n.id}">
      <span class="t">${esc(n.title || 'Untitled lecture')}</span>
      <span class="d"><span>${esc(n.date || '')}</span>${confused ? `<span title="Open questions">❓${confused}</span>` : ''}${n.transcript?.length ? '<span title="Has transcript">🎙️</span>' : ''}</span>
      ${snip ? `<span class="snip">${snip}</span>` : ''}
    </li>`);
    li.onclick = () => openNote(n.id);
    list.appendChild(li);
  }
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
    content: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    classElapsed: 0,
    classResumedAt: null,
    transcript: [],
    chat: [],
    focusIds: [],
    reviews: {},
    history: [],
  };
  await store.put('notes', note);
  S.notes.unshift(note);
  sortNotes();
  await openNote(note.id);
  els.title.select();
  els.title.focus();
}

async function openNote(id) {
  if (S.note && S.note.id !== id) await saveNow();
  stopMic();
  const n = S.notes.find((x) => x.id === id);
  if (!n) return;
  S.note = n;
  n.transcript ||= [];
  n.chat ||= [];
  n.focusIds ||= [];
  n.reviews ||= {};
  n.history ||= [];
  // A class left "running" from a previous session is paused at the last save.
  if (n.classResumedAt) {
    n.classElapsed += Math.max(0, (n.updatedAt || Date.now()) - n.classResumedAt);
    n.classResumedAt = null;
  }
  setSettings({ lastNoteId: id });
  els.title.value = n.title;
  els.date.value = n.date || '';
  els.editor.value = n.content;
  renderNoteList();
  renderPreview();
  renderChat();
  renderTranscript();
  renderReview();
  renderSources();
  renderTimer();
  updateCounts();
  if (window.innerWidth < 1100) els.app.classList.remove('show-sidebar');
  if (getSettings().viewMode !== 'preview') els.editor.focus();
}

const scheduleSave = debounce(() => saveNow(), 500);
let lastSnapshotAt = 0;

async function saveNow() {
  const n = S.note;
  if (!n) return;
  const content = els.editor.value;
  const changed = content !== n.content || els.title.value !== n.title || els.date.value !== n.date;
  if (!changed && $('#saveState').textContent === 'Saved') return;
  if (content !== n.content && Date.now() - lastSnapshotAt > 10 * 60000 && n.content.trim()) {
    n.history.push({ at: Date.now(), content: n.content });
    if (n.history.length > 20) n.history.shift();
    lastSnapshotAt = Date.now();
  }
  n.content = content;
  n.title = els.title.value.trim() || 'Untitled lecture';
  n.date = els.date.value;
  n.updatedAt = Date.now();
  await store.put('notes', n);
  $('#saveState').textContent = 'Saved';
  renderNoteList();
  if (getSettings().driveAutoSave && n.driveFileId) driveAutoSave();
}
const persistNote = () => S.note && store.put('notes', S.note);

const driveAutoSave = debounce(() => saveToDrive({ quiet: true }), 60000);

function onEdit() {
  $('#saveState').textContent = 'Editing…';
  scheduleSave();
  updateCounts();
  if (getSettings().viewMode !== 'edit') renderPreviewSoon();
}

function updateCounts() {
  const words = (els.editor.value.match(/\S+/g) || []).length;
  $('#wordCount').textContent = `${words} words`;
}

let previewRaf;
function renderPreviewSoon() {
  cancelAnimationFrame(previewRaf);
  previewRaf = requestAnimationFrame(renderPreview);
}
function renderPreview() {
  els.preview.innerHTML = renderMarkdown(els.editor.value || '*Nothing here yet.*');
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
  setSettings({ viewMode: mode });
  els.editorWrap.className = `editor-wrap ${mode}`;
  $$('.note-head .seg button').forEach((b) => b.classList.toggle('active', b.dataset.view === mode));
  if (mode !== 'edit') renderPreview();
  if (mode !== 'preview') els.editor.focus();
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
  const btn = $('#classBtn');
  btn.classList.toggle('running', running);
  btn.textContent = running ? '⏸ Pause class' : classStarted() ? '▶ Resume class' : '▶ Start class';
  $('#timer').textContent = fmtClock(elapsed());
  $('#timer').classList.toggle('running', running);
}
setInterval(() => S.note?.classResumedAt && renderTimer(), 1000);

// ---------- Live transcript ----------

function toggleMic() {
  if (S.transcriber) return stopMic();
  if (!speechSupported) return toast('Live transcription needs Chrome or Edge (desktop).', { error: true });
  if (!S.note.classResumedAt) toggleClass(true);
  const note = S.note;
  S.transcriber = new LiveTranscriber({
    lang: getSettings().speechLang,
    onFinal: (text) => {
      note.transcript.push({ at: Date.now(), clock: fmtClock(elapsed()), text });
      persistNote();
      if (S.note === note) appendTranscriptLine(note.transcript[note.transcript.length - 1]);
      $('#liveCaption').textContent = text;
    },
    onInterim: (t) => {
      $('#interim').textContent = t;
      if (t) $('#liveCaption').textContent = t;
    },
    onState: (state, detail) => {
      const on = state === 'on';
      if (state === 'denied') {
        toast('Microphone access was blocked. Allow it in the address bar to transcribe.', { error: true });
        stopMic();
      } else if (state === 'error') {
        console.warn('Speech error', detail);
        if (detail === 'network') toast('Speech recognition lost its connection; retrying…');
      }
      if (on) renderMicState(true);
    },
  });
  try {
    S.transcriber.start();
    renderMicState(true);
  } catch (e) {
    S.transcriber = null;
    toast(e.message, { error: true });
  }
}
function stopMic() {
  if (!S.transcriber) return;
  S.transcriber.stop();
  S.transcriber = null;
  renderMicState(false);
  $('#interim').textContent = '';
  $('#liveCaption').textContent = '';
}
function renderMicState(on) {
  $('#micBtn').classList.toggle('on', on);
  $('#micBtn2').classList.toggle('on', on);
  $('#micBtn2').textContent = on ? '⏹ Stop transcript' : '🎙️ Start transcript';
}

function appendTranscriptLine(t) {
  const box = $('#transcript');
  box.querySelector('p.muted')?.remove();
  const nearBottom = box.parentElement.scrollHeight - box.parentElement.scrollTop - box.parentElement.clientHeight < 80;
  const line = h(`<div class="line" title="Click to add to notes"><span class="ts">${esc(t.clock)}</span><span>${esc(t.text)}</span></div>`);
  line.onclick = () => {
    editor.insertBlock(`> 🎙️ [${t.clock}] ${t.text}`);
    toast('Added to notes');
  };
  box.appendChild(line);
  if (nearBottom) box.parentElement.scrollTop = box.parentElement.scrollHeight;
}
function renderTranscript() {
  $('#transcript').innerHTML = '';
  if (!speechSupported) $('#speechHint').textContent = 'Live transcription needs Chrome or Edge on desktop. You can still take notes and ask questions.';
  (S.note?.transcript || []).forEach(appendTranscriptLine);
  if (!S.note?.transcript?.length) $('#transcript').innerHTML = '<p class="muted">No transcript yet.</p>';
}

// ---------- Ask (chat) ----------

const editor = createEditor(els.editor, { getSettings, getTimestamp, onChange: onEdit });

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
  if (m.role === 'error') return h(`<div class="msg error">⚠️ ${esc(m.display)}</div>`);
  const el = h(`<div class="msg assistant"><div class="md body"></div><div class="actions">
      <button data-a="insert" title="Insert into notes at the cursor">↳ Insert in notes</button>
      <button data-a="copy">Copy</button>
      <button data-a="card" title="Turn into a flashcard">🃏 Card</button>
      <button data-a="deeper" title="Ask again in depth">🔍 Go deeper</button>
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
      editor.insertBlock(`> 💡 **${q.replace(/\n/g, ' ')}**\n` + plain.split('\n').map((l) => `> ${l}`).join('\n'));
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
  const src = S.sources.find((s) => s.id === c.sourceId);
  const quote = (c.quote || '').replace(/^\[[^\]\n]+\]\n/, '').trim();
  pop.innerHTML = `<div class="src">📄 ${esc(c.name || 'Source')}</div>
    <div class="where">${esc(c.where || '')}</div>
    ${quote ? `<blockquote>${esc(quote.slice(0, 900))}${quote.length > 900 ? '…' : ''}</blockquote>` : ''}
    <div class="row">${src ? '<button data-open>Open source</button>' : '<span class="muted">Source no longer in this course.</span>'}
    ${src?.link ? `<a href="${esc(src.link)}" target="_blank" rel="noopener">Open in Drive ↗</a>` : ''}</div>`;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 20);
  pop.style.left = `${Math.max(10, Math.min(r.left - w / 2, window.innerWidth - w - 10))}px`;
  pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 260)}px`;
  const open = $('[data-open]', pop);
  if (open) open.onclick = () => viewSource(src, quote);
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
  els.askSend.textContent = busy ? '■' : '➤';
  els.askSend.title = busy ? 'Stop' : 'Send';
  els.askSend.classList.toggle('stop', busy);
}

async function sendQuestion(question, { style, selection } = {}) {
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
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const stick = els.chat.scrollHeight - els.chat.scrollTop - els.chat.clientHeight < 60;
          $('.body', live).innerHTML = renderMarkdown(text, { cites });
          $('.body', live).classList.toggle('typing', status !== 'done');
          $('.status-line', live).textContent = status === 'thinking' && !text ? 'Thinking…' : '';
          bindCites(live, cites);
          if (stick) els.chat.scrollTop = els.chat.scrollHeight;
        });
      },
    });
    cancelAnimationFrame(raf);
    note.chat = note.chat.filter((m) => m.role !== 'error');
    note.chat.push(res.userMsg, res.assistantMsg);
    await persistNote();
    if (S.note === note) {
      live.replaceWith(messageEl(res.assistantMsg));
      els.chat.scrollTop = els.chat.scrollHeight;
    }
  } catch (e) {
    cancelAnimationFrame(raf);
    live.remove();
    if (!e.aborted) {
      els.chat.appendChild(messageEl({ role: 'error', display: e.message }));
      els.chat.scrollTop = els.chat.scrollHeight;
    } else toast('Stopped');
  } finally {
    setBusy(false);
    S.abort = null;
  }
}

function focusAsk() {
  const ta = els.editor;
  if (document.activeElement === ta && ta.selectionEnd > ta.selectionStart) setAskSelection(editor.selection());
  switchTab('ask');
  els.askInput.focus();
}

function explainHere() {
  const sel = document.activeElement === els.editor || els.editor.selectionEnd > els.editor.selectionStart ? editor.selection() : '';
  const target = sel || editor.currentLine().replace(/^\s*([-*+]|\d+[.)])\s+/, '').replace(/^\[[\d:]+\]\s*/, '');
  if (!target.trim()) return toast('Put the cursor on a line (or select text) to explain it.');
  sendQuestion(QUICK.explain(target.trim()), { selection: '' });
  els.editor.focus();
}

// ---------- Review tools ----------

function renderReview() {
  const grid = $('#toolGrid');
  grid.innerHTML = '';
  for (const [key, t] of Object.entries(TOOLS)) {
    const b = h(`<button data-tool="${key}">${esc(t.label)}</button>`);
    b.onclick = () => runReview(key);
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
    actions.innerHTML = `<button data-a="insert">↳ Insert in notes</button><button data-a="copy">Copy</button>${
      key === 'cleanup' ? '<button data-a="replace" class="primary">Replace my notes with this</button>' : '<button data-a="newnote">Save as new note</button>'
    }<button data-a="again">↻ Run again</button><button data-a="del" class="icon-btn" title="Remove">🗑️</button>`;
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
    return toast('Catch-up needs the live transcript. Start it with 🎙️ (Chrome/Edge).', { error: true, ms: 4500 });
  }
  if (key !== 'catchup' && !els.editor.value.trim() && !note.transcript.length) return toast('Write some notes first.');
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
    ? `📚 ${S.sources.length} sources · ${mode === 'full' ? 'all sent to the assistant' : 'smart search'}`
    : '📚 no sources yet';
  const folders = S.course.driveFolders || [];
  const focus = new Set(S.note?.focusIds || []);
  const sorted = [...S.sources].sort((a, b) => Number(focus.has(b.id)) - Number(focus.has(a.id)) || (a.path || '').localeCompare(b.path || '') || a.name.localeCompare(b.name));
  v.innerHTML = `
    <div class="box">
      <h4>Google Drive folders <button class="link" id="addFolderBtn">＋ Link folder</button></h4>
      ${folders.length ? folders.map((f, i) => `<div class="row"><span>${i ? '📁' : '🏠'} ${esc(f.name)}</span>${i ? '' : '<span class="muted" title="Notes you save to Drive go in this folder\'s Notes/ sub-folder">home</span>'}<span class="grow"></span>${i ? `<button class="link" data-home="${f.id}" title="Save this course's notes in this folder">Make home</button>` : ''}<button class="icon-btn" data-unlink="${f.id}" title="Unlink">✕</button></div>`).join('') : '<p class="hint">Link the Drive folder(s) where you keep this course\'s slides, readings and e-class files. Sub-folders are included.</p>'}
      <p class="hint" id="notesWhere">${notesLocationHint()}</p>
      ${moveCandidates().length ? `<div class="row"><button id="moveOldBtn">📦 Move ${moveCandidates().length} older note${moveCandidates().length > 1 ? 's' : ''} from Class Notes into ${esc(folders[0].name)}/Notes</button></div>` : ''}
      ${folders.length ? `<div class="row"><button class="primary" id="syncBtn" ${S.syncing ? 'disabled' : ''}>${S.syncing ? 'Syncing…' : '⟳ Sync now'}</button><span class="muted">Last sync: ${ago(S.course.lastSync)}</span></div><div class="progress" id="syncProg" ${S.syncing ? '' : 'hidden'}><div style="width:0"></div></div><div class="hint" id="syncMsg"></div>` : ''}
    </div>
    <div class="box">
      <h4>Add files <button class="link" id="pasteSrcBtn">Paste text</button></h4>
      <label class="drop-zone" id="dropZone">Drop PDF, Word, PowerPoint, text or Markdown files here, or click to choose.
        <input type="file" id="fileInput" multiple hidden accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.html,.htm,.tex,.json" /></label>
    </div>
    <div class="box">
      <h4>${S.sources.length} sources · ${kChars(total)} characters</h4>
      <p class="hint">⭐ Star the material for <b>this lecture</b> (today's slides, the reading). Starred sources are prioritized in answers and used for "What did I miss?". ${mode === 'retrieval' ? 'Your course is large, so the assistant searches for the most relevant passages for each question.' : 'Your course is small enough that the assistant reads every source for each question (cached, so it stays fast and cheap).'}</p>
      <input type="search" id="srcFilter" placeholder="Filter sources…" />
      <div class="src-list" id="srcList">
        ${sorted
          .map(
            (s) => `<div class="src-item" data-id="${s.id}">
          <button class="star ${focus.has(s.id) ? 'on' : ''}" data-star="${s.id}" title="Material for this lecture">⭐</button>
          <span class="name" data-view="${s.id}" title="${esc((s.path || '') + s.name)}">${s.path ? `<span class="path">${esc(s.path)}</span>` : ''}${esc(s.name)}</span>
          ${s.error ? `<span class="warn" title="${esc(s.error)}">⚠️</span>` : ''}
          <span class="size">${s.sections?.length ? kChars(sourceChars(s)) : 'no text'}</span>
          <button class="icon-btn" data-del="${s.id}" title="Remove">✕</button>
        </div>`,
          )
          .join('')}
      </div>
    </div>`;

  $('#addFolderBtn').onclick = folderPicker;
  $$('[data-home]', v).forEach(
    (b) =>
      (b.onclick = async () => {
        const f = S.course.driveFolders.find((x) => x.id === b.dataset.home);
        S.course.driveFolders = [f, ...S.course.driveFolders.filter((x) => x !== f)];
        await store.put('courses', S.course);
        renderSources();
      }),
  );
  const moveBtn = $('#moveOldBtn');
  if (moveBtn) moveBtn.onclick = moveOldNotes;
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
  dz.ondragover = (e) => {
    e.preventDefault();
    dz.classList.add('over');
  };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    addFiles([...e.dataTransfer.files]);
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
      S.sources = S.sources.filter((x) => x.id !== s.id);
      renderSources();
    }
  };
}

async function addFiles(files) {
  let added = 0;
  for (const file of files) {
    if (!canExtract(file.name, file.type)) {
      toast(`Skipped ${file.name}: unsupported type`, { error: true });
      continue;
    }
    toast(`Reading ${file.name}…`, { ms: 20000 });
    try {
      const sections = await extractSections(await file.arrayBuffer(), { name: file.name, mimeType: file.type });
      const existing = S.sources.find((s) => s.origin === 'upload' && s.name === file.name);
      const src = {
        id: existing?.id || uid(),
        courseId: S.course.id,
        name: file.name,
        path: '',
        origin: 'upload',
        mimeType: file.type,
        sections,
        addedAt: existing?.addedAt || Date.now(),
        updatedAt: Date.now(),
        error: sections.length ? '' : 'No text found (scanned PDF or image-only file?)',
      };
      await store.put('sources', src);
      S.sources = S.sources.filter((s) => s.id !== src.id).concat(src);
      added++;
    } catch (e) {
      console.error(e);
      toast(`Could not read ${file.name}: ${e.message}`, { error: true });
    }
  }
  renderSources();
  if (added) toast(`Added ${added} file${added > 1 ? 's' : ''}`);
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

function viewSource(src, highlight = '') {
  if (!src) return;
  els.citePop.hidden = true;
  openModal(
    `<h2><span>📄 ${esc(src.name)}</span><button class="icon-btn" data-close>✕</button></h2>
     ${src.link ? `<a href="${esc(src.link)}" target="_blank" rel="noopener">Open original in Google Drive ↗</a>` : ''}
     <div class="source-view">${(src.sections || [])
       .map((s) => `${s.label ? `<span class="sec-label">${esc(s.label)}</span>` : ''}${esc(s.text)}`)
       .join('\n\n') || '<p class="muted">No text could be extracted from this file.</p>'}</div>`,
    { wide: true },
  );
  if (highlight) {
    const needle = highlight.replace(/^\[[^\]\n]+\]\n/, '').trim().slice(0, 160);
    const view = $('.source-view', els.modalBody);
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
    // Never import this app's own saved notes back as sources (they are also skipped by folder in listFolderFiles).
    const noteDocs = new Set((await store.all('notes')).map((n) => n.driveFileId).filter(Boolean));
    const files = [];
    const seenIds = new Set();
    for (const folder of course.driveFolders) {
      for (const f of await drive.listFolderFiles(folder.id)) {
        if (noteDocs.has(f.id) || seenIds.has(f.id)) continue; // also de-duplicate files reachable from two linked folders
        seenIds.add(f.id);
        files.push({ ...f, folderId: folder.id, path: `${folder.name}/${f.path}` });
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
    toast(`Sync done: ${todo.length - failed} updated, ${files.length - todo.length} unchanged${removed ? `, ${removed} removed` : ''}${failed ? `, ${failed} failed (see ⚠️)` : ''}.`, { ms: 5000 });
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
  openModal(`<h2>Link a Google Drive folder <button class="icon-btn" data-close>✕</button></h2>
    <div class="row"><input type="search" id="folderSearch" placeholder="Search folders by name, or paste a folder link" style="flex:1" /><button id="folderGo">Search</button></div>
    <div class="row"><button class="primary" id="gPickBtn" title="Google's own picker shares the folder with this app, so it can save your notes in its Notes/ sub-folder">Pick with Google (recommended)</button><span class="muted">or browse below (read-only: notes will go to Class Notes/)</span></div>
    <div class="row"><button class="link" data-root="root">My Drive</button> · <button class="link" data-root="shared">Shared with me</button></div>
    <div class="crumbs" id="crumbs"></div>
    <div class="folder-list" id="folderList"><div class="muted">Loading…</div></div>
    <div class="modal-foot"><button data-close>Cancel</button><button class="primary" id="linkHere">Link this folder</button></div>`);
  const list = $('#folderList');
  const show = async (folders) => {
    list.innerHTML = folders.length ? '' : '<div class="muted">No folders here.</div>';
    for (const f of folders) {
      const row = h(`<div>📁 <span>${esc(f.name)}</span><button class="open link">Link</button></div>`);
      row.onclick = (e) => {
        if (e.target.closest('.open')) return linkFolder(f);
        crumbs.push({ id: f.id, name: f.name });
        load();
      };
      list.appendChild(row);
    }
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
      show(await drive.listFolders(crumbs[crumbs.length - 1].id));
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
  $('#gPickBtn').onclick = async () => {
    if (!drive.pickerConfigured()) return toast('To use the Google picker, add your Google Cloud project number in ⚙️ Settings → Google Drive (README → "Google Drive setup", step 6).', { error: true, ms: 8000 });
    closeModal(); // the picker can't draw over an open dialog
    try {
      const f = await drive.pickFolder();
      if (f) linkFolder(f, { picked: true });
    } catch (e) {
      toast(e.message, { error: true, ms: 7000 });
    }
  };
  load();
}

async function linkFolder(f, { picked = false } = {}) {
  S.course.driveFolders ||= [];
  const existing = S.course.driveFolders.find((x) => x.id === f.id);
  if (existing) {
    // Re-linking (e.g. with the Google picker) clears an earlier "can't write here".
    if (picked) Object.assign(existing, { picked: true, writeBlocked: false });
  } else S.course.driveFolders.push({ id: f.id, name: f.name, picked });
  await store.put('courses', S.course);
  closeModal();
  renderSources();
  syncDrive();
}

// ---------- Where notes live in Drive ----------
// A course's first linked folder is its "home": notes go in <home>/Notes/.
// Without a home folder (or if the app may not write there) they go in Class Notes/<Course>/.

const homeFolder = (course = S.course) => course?.driveFolders?.[0] || null;

/** "Fall 2026" etc. from today's date, for the hint about Georgetown Courses – <Term>/. */
function guessTerm(d = new Date()) {
  const m = d.getMonth();
  return `${m <= 4 ? 'Spring' : m <= 6 ? 'Summer' : 'Fall'} ${d.getFullYear()}`;
}

function notesLocationHint() {
  const home = homeFolder();
  const fallback = `Class Notes/${esc(S.course.name || 'General')}/`;
  if (!home) return `📝 Notes saved to Drive go to <b>${fallback}</b>. Link this course's folder in <b>Georgetown Courses – ${guessTerm()}/</b> to save them there instead.`;
  if (home.writeBlocked) return `⚠️ This app can't write to “${esc(home.name)}”, so new notes go to <b>${fallback}</b>. Click <b>＋ Link folder → Pick with Google</b> and choose it again to fix this.`;
  return `📝 New notes saved to Drive go to <b>${esc(home.name)}/Notes/</b>.`;
}

/** Notes of this course saved earlier under Class Notes/ (before the course had a usable home folder). */
function moveCandidates() {
  const home = homeFolder();
  if (!home || home.writeBlocked) return [];
  return (S.notes || []).filter((n) => n.driveFileId && n.driveLocation !== 'course');
}

async function moveOldNotes() {
  const home = homeFolder();
  const todo = moveCandidates();
  if (!todo.length || !confirm(`Move ${todo.length} note${todo.length > 1 ? 's' : ''} from Class Notes/${S.course.name}/ into ${home.name}/Notes/?\n\nOnly the Google Docs this app created are moved. The Class Notes folders are left in place.`)) return;
  try {
    if (!drive.isConnected()) await drive.connect();
  } catch (e) {
    return toast(e.message, { error: true, ms: 7000 });
  }
  let moved = 0;
  let gone = 0;
  for (const n of todo) {
    try {
      const r = await drive.moveNoteToCourse(n.driveFileId, home.id);
      if (r.gone) {
        Object.assign(n, { driveFileId: null, driveLink: null, driveLocation: null });
        gone++;
      } else {
        Object.assign(n, { driveLocation: 'course', driveLink: r.webViewLink || n.driveLink });
        moved++;
      }
    } catch (e) {
      toast(drive.isAccessError(e) ? `Couldn't move notes into “${home.name}”: re-link it with ＋ Link folder → Pick with Google. (${e.message})` : e.message, { error: true, ms: 9000 });
      break;
    }
    await store.put('notes', n);
  }
  if (moved || gone) toast(`Moved ${moved} note${moved === 1 ? '' : 's'} into ${home.name}/Notes${gone ? ` (${gone} no longer existed in Drive)` : ''}.`, { ms: 6000 });
  renderSources();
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
    const course = S.course;
    const home = homeFolder(course);
    const args = {
      title: `${n.date || ''} ${n.title}`.trim(),
      markdown: n.content,
      courseName: course.name,
      fileId: n.driveFileId,
      homeFolderId: home && !home.writeBlocked ? home.id : null,
    };
    let r;
    try {
      r = await drive.saveNoteToDrive(args);
    } catch (e) {
      if (!args.fileId || e.status !== 404) throw e;
      r = await drive.saveNoteToDrive({ ...args, fileId: null }); // the Drive copy was deleted: create a new one
    }
    n.driveFileId = r.id;
    n.driveLink = r.webViewLink;
    if (r.location) n.driveLocation = r.location;
    await persistNote();
    if (r.accessError && home) {
      home.writeBlocked = true; // don't keep retrying; re-linking with the Google picker clears this
      await store.put('courses', course);
    }
    if (S.course === course) renderSources();
    if (quiet) return;
    if (!r.location) toast('Saved to Google Drive (updated)');
    else if (r.location === 'course') toast(`Saved to Google Drive → ${home.name}/Notes`);
    else if (r.accessError) toast(`Saved to Class Notes/${course.name}. This app can't write to “${home.name}” yet: in 📚 Sources, click ＋ Link folder → Pick with Google and choose it again.`, { ms: 9000 });
    else toast(`Saved to Class Notes/${course.name}. Tip: link this course's folder in Georgetown Courses – ${guessTerm()}/ (📚 Sources) to keep notes with the class.`, { ms: 8000 });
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

function settingsDialog() {
  const s = getSettings();
  openModal(`
    <h2>Settings <button class="icon-btn" data-close>✕</button></h2>
    <form class="form" id="settingsForm">
      <fieldset><legend>Assistant (Claude)</legend>
        <label>Anthropic API key <small>Stored only in this browser. Get one at console.anthropic.com.</small>
          <div class="row"><input type="password" name="anthropicKey" value="${esc(s.anthropicKey)}" placeholder="sk-ant-…" style="flex:1" autocomplete="off" /><button type="button" id="testKeyBtn">Test</button></div></label>
        <label>Model<select name="model">${MODELS.map((m) => `<option value="${m.id}" ${m.id === s.model ? 'selected' : ''}>${m.label}</option>`).join('')}</select></label>
        <label>Send all sources when the course has fewer than <small>characters (~4 characters per token). Bigger courses use smart search per question.</small>
          <input type="number" name="fullContextChars" min="0" step="50000" value="${s.fullContextChars}" /></label>
        <label>Transcript the assistant sees <small>minutes of recent lecture transcript included with each question</small>
          <input type="number" name="transcriptMinutes" min="1" max="120" value="${s.transcriptMinutes}" /></label>
      </fieldset>
      <fieldset><legend>Google Drive</legend>
        <label>OAuth Client ID <small>One-time setup, about 5 minutes. See README → "Google Drive setup". This page's address must be listed as an authorized JavaScript origin: <code>${esc(location.origin)}</code></small>
          <input type="text" name="googleClientId" value="${esc(s.googleClientId)}" placeholder="1234-abc.apps.googleusercontent.com" /></label>
        <label>Cloud project number <small>Turns on Google's folder picker, which lets the app save notes into a course folder's Notes/. Find it on the Google Cloud console dashboard.</small>
          <input type="text" name="googleProjectNumber" value="${esc(s.googleProjectNumber)}" placeholder="123456789012" inputmode="numeric" /></label>
        <label>Picker API key <small>Optional. A browser API key restricted to the Google Picker API and this site.</small>
          <input type="password" name="googleApiKey" value="${esc(s.googleApiKey)}" placeholder="AIza…" autocomplete="off" /></label>
        <label class="check"><input type="checkbox" name="driveAutoSave" ${s.driveAutoSave ? 'checked' : ''} /> Keep notes I've saved to Drive updated automatically (every minute while I type)</label>
        <div class="row"><button type="button" id="driveConnectBtn">${drive.isConnected() ? '✓ Connected' : 'Connect Google Drive'}</button></div>
      </fieldset>
      <fieldset><legend>Writing</legend>
        <div class="row">
          <label>Theme<select name="theme">${['auto', 'light', 'dark'].map((t) => `<option ${t === s.theme ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Font<select name="editorFont">${['sans', 'serif', 'mono'].map((t) => `<option ${t === s.editorFont ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Size<input type="number" name="fontSize" min="12" max="26" value="${s.fontSize}" style="width:80px" /></label>
        </div>
        <label class="check"><input type="checkbox" name="smartSymbols" ${s.smartSymbols ? 'checked' : ''} /> Smart symbols (-> becomes →, != becomes ≠, >= becomes ≥ …)</label>
        <label class="check"><input type="checkbox" name="autoTimestamp" ${s.autoTimestamp ? 'checked' : ''} /> Timestamp every new paragraph automatically</label>
        <label>Transcription language<input type="text" name="speechLang" value="${esc(s.speechLang)}" placeholder="en-US, en-GB, el-GR, fr-FR…" /></label>
      </fieldset>
      <fieldset><legend>Your data</legend>
        <p class="hint">Everything is stored in this browser. Export a backup regularly, or save notes to Google Drive.</p>
        <div class="row"><button type="button" id="exportBtn">⬇️ Export backup</button><label class="drop-zone" style="padding:6px 12px">⬆️ Import backup<input type="file" id="importInput" accept=".json" hidden /></label></div>
      </fieldset>
      <div class="modal-foot"><button type="button" data-close>Cancel</button><button class="primary">Save settings</button></div>
    </form>`);
  const form = $('#settingsForm');
  const read = () => {
    const f = new FormData(form);
    return {
      anthropicKey: f.get('anthropicKey').trim(),
      model: f.get('model'),
      fullContextChars: Number(f.get('fullContextChars')) || 0,
      transcriptMinutes: Number(f.get('transcriptMinutes')) || 10,
      googleClientId: f.get('googleClientId').trim(),
      googleProjectNumber: f.get('googleProjectNumber').trim(),
      googleApiKey: f.get('googleApiKey').trim(),
      driveAutoSave: f.get('driveAutoSave') === 'on',
      theme: f.get('theme'),
      editorFont: f.get('editorFont'),
      fontSize: Number(f.get('fontSize')) || 16,
      smartSymbols: f.get('smartSymbols') === 'on',
      autoTimestamp: f.get('autoTimestamp') === 'on',
      speechLang: f.get('speechLang').trim() || 'en-US',
    };
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    setSettings(read());
    applyAppearance();
    closeModal();
    renderSources();
    if (!S.note?.chat.length) renderChat();
    toast('Settings saved');
  };
  $('#testKeyBtn').onclick = async (e) => {
    setSettings({ anthropicKey: read().anthropicKey, model: read().model });
    e.target.textContent = '…';
    try {
      await testKey();
      e.target.textContent = '✓ Works';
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
  openModal(`<h2>${esc(title)} <button class="icon-btn" data-close>✕</button></h2>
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
  if (!els.editor.value.trim()) return toast('Write some notes first.');
  const btn = $('#genCardsBtn');
  btn.disabled = true;
  btn.textContent = '🃏 Making flashcards…';
  try {
    await saveNow();
    const cards = await makeFlashcards({ course: S.course, sources: S.sources, note: S.note, focusIds: S.note.focusIds });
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
  for (const m of els.editor.value.matchAll(re)) {
    const front = m[1].replace(/\*\*/g, '').trim();
    if (!have.has(front.toLowerCase())) list.push({ front, back: m[2].trim() });
  }
  if (!list.length) return toast('No new "term :: definition" lines found. Write one like:  mitosis :: cell division into two identical cells');
  cardEditor(list, { title: `${list.length} cards from your notes` });
}

function flashcardsDialog() {
  const due = S.cards.filter((c) => c.due <= Date.now()).sort((a, b) => a.due - b.due);
  openModal(
    `<h2>🃏 Flashcards · ${esc(S.course.name)} <button class="icon-btn" data-close>✕</button></h2>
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
      : '<p class="hint">No cards yet. In the 🧠 Review tab, make cards from a lecture, or write lines like <code>term :: definition</code> in your notes.</p>';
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
      body.innerHTML = `<div class="fc-stage"><h3>🎉 Done! ${reviewed} card${reviewed === 1 ? '' : 's'} reviewed.</h3><button data-close class="primary">Close</button></div>`;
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
  openModal(`<h2>Earlier versions <button class="icon-btn" data-close>✕</button></h2>
    ${hist.length ? '' : '<p class="hint">No earlier versions yet. A snapshot is kept every 10 minutes while you write, and before notes are replaced.</p>'}
    <div class="fc-list">${hist
      .map((v, i) => `<div class="row" style="border-bottom:1px solid var(--border);padding:6px 0"><span>${new Date(v.at).toLocaleString()}</span><span class="muted">${(v.content.match(/\S+/g) || []).length} words</span><span class="grow"></span><button data-i="${i}">Restore</button></div>`)
      .join('')}</div>`);
  $$('[data-i]', els.modalBody).forEach(
    (b) =>
      (b.onclick = async () => {
        const v = hist[Number(b.dataset.i)];
        S.note.history.push({ at: Date.now(), content: els.editor.value });
        els.editor.value = v.content;
        onEdit();
        await saveNow();
        closeModal();
        toast('Version restored (your previous text was saved as a version too).');
      }),
  );
}

function shortcutsDialog() {
  const rows = [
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
    ['Ctrl Alt M', 'Start / stop live transcript'],
    ['Ctrl Alt N', 'New lecture'],
    ['Ctrl Shift P', 'Cycle Write / Split / Read view'],
    ['Ctrl \\', 'Focus mode (hide everything but notes)'],
    ['Ctrl Alt B', 'Toggle sidebar'],
    ['Ctrl Shift F', 'Search notes'],
    ['Alt 1–4', 'Switch panel tab: Ask, Transcript, Review, Sources'],
    ['Ctrl S', 'Save now (and to Drive if linked)'],
  ];
  openModal(`<h2>Keyboard shortcuts <button class="icon-btn" data-close>✕</button></h2>
    <p class="hint">On a Mac, use ⌘ for Ctrl and ⌥ for Alt.</p>
    <div class="shortcuts">${rows.map(([k, d]) => `<span>${k.split(' · ').map((x) => x.split(' ').map((y) => `<kbd>${esc(y)}</kbd>`).join(' ')).join(' · ')}</span><span>${esc(d)}</span>`).join('')}</div>`);
}

function welcome() {
  openModal(`<h2>Welcome to Class Notes 📓</h2>
    <p>Take notes in class while an assistant that knows your course material answers your questions, catches you up, and turns your notes into study material.</p>
    <ol>
      <li><b>Create a course</b> (next step).</li>
      <li><b>Add sources</b>: link the Google Drive folder with your slides and readings, or drop files in.</li>
      <li><b>Add your Anthropic API key</b> in ⚙️ Settings.</li>
      <li>In class: <b>▶ Start class</b>, turn on the 🎙️ transcript, and type. <kbd>Ctrl K</kbd> to ask anything.</li>
    </ol>
    <div class="modal-foot"><button class="primary" id="welcomeGo">Create my first course</button></div>`);
  $('#welcomeGo').onclick = () => courseDialog();
}

// ---------- Panel tabs & layout ----------

function switchTab(tab) {
  setSettings({ rightTab: tab });
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.panel .tab').forEach((t) => (t.hidden = t.id !== `tab-${tab}`));
  if (getSettings().focusMode) toggleFocus(false);
}

function toggleFocus(force) {
  const on = force === undefined ? !getSettings().focusMode : force;
  setSettings({ focusMode: on });
  els.app.classList.toggle('focus', on);
}

function toggleSidebar() {
  if (window.innerWidth < 1100) els.app.classList.toggle('show-sidebar');
  else els.app.classList.toggle('no-sidebar');
}

(function resizer() {
  const r = $('#panelResizer');
  r.addEventListener('pointerdown', (e) => {
    r.setPointerCapture(e.pointerId);
    r.classList.add('drag');
    const move = (ev) => {
      const w = Math.min(Math.max(window.innerWidth - ev.clientX, 300), window.innerWidth * 0.6);
      document.documentElement.style.setProperty('--panel-w', `${w}px`);
    };
    const up = () => {
      r.classList.remove('drag');
      r.removeEventListener('pointermove', move);
      try {
        localStorage.setItem('cnt-panel-w', getComputedStyle(document.documentElement).getPropertyValue('--panel-w').trim());
      } catch {}
    };
    r.addEventListener('pointermove', move);
    r.addEventListener('pointerup', up, { once: true });
  });
})();

// ---------- Wiring ----------

function wire() {
  $('#courseSelect').onchange = (e) => selectCourse(e.target.value);
  $('#courseAddBtn').onclick = () => courseDialog();
  $('#courseEditBtn').onclick = () => S.course && courseDialog(S.course);
  $('#newNoteBtn').onclick = newNote;
  $('#noteSearch').oninput = renderNoteList;
  $('#settingsBtn').onclick = settingsDialog;
  $('#helpBtn').onclick = shortcutsDialog;
  $('#cardsBtn').onclick = flashcardsDialog;
  $('#sidebarToggle').onclick = toggleSidebar;
  $('#focusBtn').onclick = () => toggleFocus();
  $('#classBtn').onclick = () => toggleClass();
  $('#micBtn').onclick = toggleMic;
  $('#micBtn2').onclick = toggleMic;
  $('#catchupBtn').onclick = () => runReview('catchup');
  $('#transcriptCopy').onclick = () =>
    navigator.clipboard.writeText((S.note.transcript || []).map((t) => `[${t.clock}] ${t.text}`).join('\n')).then(() => toast('Transcript copied'));
  $('#transcriptClear').onclick = () => {
    if (!confirm('Clear this lecture\'s transcript?')) return;
    S.note.transcript = [];
    persistNote();
    renderTranscript();
  };
  $('#genCardsBtn').onclick = generateCards;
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

  // Toolbar: keep the editor's selection when clicking buttons.
  $('#toolbar').addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault());
  $('#toolbar').onclick = (e) => {
    const f = e.target.closest('button')?.dataset.fmt;
    if (!f) return;
    if (f === 'explain') return explainHere();
    if (f === 'ask') {
      if (els.editor.selectionEnd > els.editor.selectionStart) setAskSelection(editor.selection());
      return focusAsk();
    }
    if (f === 'catchup') return runReview('catchup');
    if (getSettings().viewMode === 'preview') setView('edit');
    editor.fmt[f]?.();
  };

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
    else if (a === 'export-md') download(`${safeName(`${S.note.date} ${S.note.title}`)}.md`, `# ${S.note.title}\n\n${els.editor.value}`);
    else if (a === 'copy-md') navigator.clipboard.writeText(els.editor.value).then(() => toast('Copied'));
    else if (a === 'print') {
      renderPreview();
      const prev = getSettings().viewMode;
      els.editorWrap.className = 'editor-wrap preview';
      setTimeout(() => {
        window.print();
        setView(prev);
      }, 50);
    } else if (a === 'history') historyDialog();
    else if (a === 'delete') {
      if (!confirm(`Delete "${S.note.title}"? This cannot be undone.`)) return;
      await store.del('notes', S.note.id);
      S.notes = S.notes.filter((n) => n.id !== S.note.id);
      S.note = null;
      if (S.notes.length) openNote(S.notes[0].id);
      else newNote();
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
    if (mod && !e.shiftKey && !e.altKey && k === 'k') {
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
      const order = ['edit', 'split', 'preview'];
      setView(order[(order.indexOf(getSettings().viewMode) + 1) % 3]);
    } else if (mod && e.shiftKey && k === 'f') {
      e.preventDefault();
      if (window.innerWidth < 1100) els.app.classList.add('show-sidebar');
      els.app.classList.remove('no-sidebar');
      $('#noteSearch').focus();
    } else if (mod && !e.shiftKey && !e.altKey && k === 's') {
      e.preventDefault();
      saveNow().then(() => (S.note?.driveFileId ? saveToDrive() : toast('Saved')));
    } else if (e.altKey && !mod && /^Digit[1-4]$/.test(e.code)) {
      e.preventDefault();
      switchTab(['ask', 'transcript', 'review', 'sources'][Number(e.code.slice(-1)) - 1]);
    } else if (e.key === 'Escape') {
      els.citePop.hidden = true;
    }
  });

  window.addEventListener('beforeunload', () => {
    if (S.note) {
      scheduleSave.flush();
    }
  });
  document.addEventListener('visibilitychange', () => document.hidden && saveNow());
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
  await loadCourses();
  renderCourses();
  if (!S.courses.length) return welcome();
  await selectCourse(s.lastCourseId);
}

init().catch((e) => {
  console.error(e);
  toast('Failed to start: ' + e.message, { error: true, ms: 10000 });
});
