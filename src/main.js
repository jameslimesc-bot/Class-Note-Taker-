import './styles.css';
import { store } from './store.js';
import { getSettings } from './settings.js';
import { createRichEditor } from './richeditor.js';
import { watchDiagramPlaceholders } from './diagrams.js';
import { icon, hydrateIcons } from './icons.js';
import { esc } from './render.js';
import { InkCanvas } from './ink.js';
import * as drive from './drive.js';
import { startDiagnostics, diagnosticsReport } from './diag.js';
import { protectStorage, weeklyBackup, lastBackup } from './safety.js';
import { debounce, download, toast } from './app/util.js';
import { applyAppearance } from './app/appearance.js';
import { getTimestamp, loadCourses, onEdit, renderCourses, renderNoteList, renderTimer, saveNow, selectCourse, setView } from './app/lectures.js';
import { sttWatchdog } from './app/transcript.js';
import { explainHere, setStyle } from './app/chat.js';
import { closeSourceWindow, saveToDrive } from './app/sources.js';
import { closeModal, modalCleanup, openModal } from './app/modal.js';
import { welcome } from './app/dialogs.js';
import { sketchImage } from './app/drawing.js';
import { aiNotesTick } from './app/ainotes.js';
import { liveTick } from './app/livesummary.js';
import { fmtCmd, onMathClick } from './app/ribbon.js';
import { switchTab } from './app/panels.js';
import { wire } from './app/wire.js';
import { wireHub, hubStartup } from './hub/hub.js';
import { loadHub } from './hub/data.js';
import { addNoteImages, openDiagramEditor } from './app/pictures.js';
import { addAiBelow, mergeIntoNotes } from './app/onepage.js';
import { renderSyncBtn, syncNow } from './app/libsync.js';


startDiagnostics();

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

export const S = {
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
  lastSnapshotAt: 0, // last automatic version snapshot
  sketchCache: { key: null, url: null }, // the drawing page as an image, reused while unchanged
};

hydrateIcons();

export const els = {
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
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyAppearance);

export const scheduleSave = debounce(() => saveNow(), 500);

export const driveAutoSave = debounce(() => saveToDrive({ quiet: true }), 60000);
setInterval(() => S.note?.classResumedAt && renderTimer(), 1000);

// ---------- Ask (chat) ----------

export const editor = els.editor;
document.addEventListener('click', (e) => {
  if (!els.citePop.hidden && !els.citePop.contains(e.target)) els.citePop.hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.srcWin && !els.modal.open && !document.activeElement?.closest?.('.rich, textarea, input, select')) closeSourceWindow();
});
document.addEventListener('cnt-db-blocked', () => toast('The app is also open in another tab with an older version. Close that tab so this one can finish updating.', { ms: 15000 }));
// The close event fires asynchronously (e.g. after Esc); don't wipe a dialog that was reopened since.
els.modal.addEventListener('close', () => {
  if (els.modal.open) return;
  modalCleanup();
  els.modalBody.innerHTML = '';
});
els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) closeModal();
});
export let inkVersion = 0;
export let inkDirty = null;
export const inkSave = debounce(() => {
  const n = inkDirty;
  inkDirty = null;
  if (n) store.put('notes', n).then(() => S.note === n && renderNoteList());
}, 700);

export const ink = new InkCanvas($('#inkScroll'), {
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
export const persistAiNotes = debounce((note) => store.put('notes', note).then(() => S.note === note && renderNoteList()), 600);

/** Save everything, then reload (used when the app was updated while open). */
window.__cntReload = async () => {
  try {
    if (S.recorder || S.transcriber) return toast('Stop recording first, then reload.');
    await saveNow();
  } catch {}
  location.reload();
};

// ---------- Boot ----------

async function init() {
  applyAppearance();
  wire();
  wireHub();
  const s = getSettings();
  setView(s.viewMode);
  setStyle(s.answerStyle);
  switchTab(s.rightTab || 'ask');
  protectStorage();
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
  // Weekly backup (to Drive when signed in, otherwise a reminder with a one-click backup).
  setTimeout(() => weeklyBackup({ hasData: S.courses.length > 0, download, remind: (text, label, run) => toast(text, { ms: 20000, action: { label, run } }) }), 45000);
  if (!S.courses.length) {
    await loadHub();
    return welcome();
  }
  await selectCourse(s.lastCourseId);
  await hubStartup();
}

/** Copy a diagnostics report (no keys, notes or transcripts) to paste into a message. */
export async function copyDiagnostics() {
  const text = await diagnosticsReport({
    Lecture: S.note ? `${S.note.transcript?.length || 0} transcript lines, ${S.audio?.length || 0} recordings, ${S.note.chat?.length || 0} chat messages` : 'none open',
    Recording: `${S.recorder ? 'recording' : 'not recording'} · transcript engine ${S.transcriber ? S.sttEngineUsed : 'off'} · mic ${S.micStream ? 'open' : 'closed'}`,
    'AI notes': `${S.aiBusy ? 'writing' : 'idle'}${S.aiError ? ` · last error: ${S.aiError}` : ''}`,
    Sources: `${S.sources.length} (${S.sources.filter((x) => x.error).length} with problems)`,
    'Google Drive': drive.isConnected() ? 'signed in' : 'not signed in',
    'Last backup': lastBackup() ? new Date(lastBackup()).toString() : 'never',
  });
  try {
    await navigator.clipboard.writeText(text);
    toast('Diagnostics copied. Paste them into your message.');
  } catch {
    openModal(`<h2>Diagnostics <button class="icon-btn" data-close>${icon('x')}</button></h2><p class="hint">Copy this and paste it into your message.</p><textarea readonly style="width:100%;height:50vh;font:12px ui-monospace,monospace">${esc(text)}</textarea>`);
  }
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

$('#inkToNotes').onclick = async () => {
  const img = await sketchImage();
  if (!img) return toast('Nothing drawn on this page yet.');
  setView('edit');
  els.editor.insertImage(img);
  toast('Your drawing was added to your typed notes.');
};


// ---------- One page: merging the AI notes into your own ----------

$('#mergeGo').onclick = () => mergeIntoNotes();
$('#mergeBelow').onclick = () => addAiBelow();
$('#mergeView').onclick = () => setView('ai');

$$('#subAssistant button').forEach((b) => (b.onclick = () => switchTab(b.dataset.sub)));


// ---------- Library sync with Google Drive ----------

export const scheduleLibSync = debounce(() => syncNow({ background: true }), 90000);

$('#libSyncBtn').onclick = () => syncNow({ manual: true });
setInterval(renderSyncBtn, 60000);
