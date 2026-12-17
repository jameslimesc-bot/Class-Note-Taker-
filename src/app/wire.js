// Event wiring for the whole interface and click feedback.
import { getSettings, setSettings } from '../settings.js';
import { AI_MODES } from '../ai.js';
import { $, $$, S, els, inkDirty, inkSave, scheduleSave } from '../main.js';
import { download, safeName, toast } from './util.js';
import { courseDialog, deleteLecture, duplicateLecture, newNote, onEdit, persistNote, rememberPos, renderNoteList, saveNow, selectCourse, setView, sortNotes, toggleClass } from './lectures.js';
import { renderTranscript, toggleMic } from './transcript.js';
import { QUICK, explainHere, focusAsk, renderChat, sendQuestion, setAskSelection, setStyle } from './chat.js';
import { runReview } from './review.js';
import { saveToDrive } from './sources.js';
import { settingsDialog } from './settings-ui.js';
import { extractDefCards, flashcardsDialog, generateCards } from './flashcards.js';
import { aiMode, historyDialog, renderMode, setAiMode, shortcutsDialog } from './dialogs.js';
import { inkKeys, wireInk } from './drawing.js';
import { playCurrentLine, wireRecordings } from './audio.js';
import { fullMarkdown, runAiNotes, wireAiNotes } from './ainotes.js';
import { runLive, wireLive } from './livesummary.js';
import { studyHub } from './study.js';
import { deadlinesDialog } from './deadlines.js';
import { pomo } from './pomodoro.js';
import { openPalette } from './palette.js';
import { wireSlash } from './slash.js';
import { wireRibbon } from './ribbon.js';
import { switchTab, toggleFocus, togglePanel, toggleSidebar, toggleTheme, wireResizers } from './panels.js';
import { wireTableBar } from './tables.js';
import { wireCombined } from './combined.js';
import { finishLecture } from './finish.js';
import { openRewrite } from './rewrite.js';

/** Click feedback: a ripple from where you pressed, and a pop when a toggle switches on. */
export function wireClickFeedback() {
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
export function bump(el) {
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth; // restart the animation
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 350);
}
/** A short green flash on a button when the thing it started has finished. */
export function flashOk(el) {
  if (!el) return;
  el.classList.remove('flash-ok');
  void el.offsetWidth;
  el.classList.add('flash-ok');
  setTimeout(() => el.classList.remove('flash-ok'), 750);
}
export function wire() {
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
  document.addEventListener('cnt-open-settings', (e) => settingsDialog(typeof e.detail === 'string' ? e.detail : e.detail?.section));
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
    else if (a === 'finish') finishLecture();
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
    } else if (e.key === 'ArrowUp' && !els.askInput.value) {
      // Up in an empty box brings back the last question, to fix or resend it.
      const last = [...(S.note?.chat || [])].reverse().find((m) => m.role === 'user');
      if (last) {
        e.preventDefault();
        els.askInput.value = last.display;
        autoGrow();
      }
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
    } else if (mod && e.altKey && e.code === 'KeyH') {
      e.preventDefault();
      document.getElementById('homeBtn').click();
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
