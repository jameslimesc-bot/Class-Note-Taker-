// Command palette (Ctrl+P) and search across everything.
import { store } from '../store.js';
import { getSettings } from '../settings.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { TOOLS } from '../ai.js';
import { backupToFile } from '../safety.js';
import { $, $$, S, copyDiagnostics, els, h } from '../main.js';
import { download } from './util.js';
import { courseDialog, newNote, openNote, selectCourse, setView, toggleClass } from './lectures.js';
import { jumpToTranscript, micOn, toggleMic } from './transcript.js';
import { explainHere, focusAsk, setStyle } from './chat.js';
import { TOOL_META, runReview } from './review.js';
import { saveToDrive } from './sources.js';
import { settingsDialog } from './settings-ui.js';
import { flashcardsDialog, generateCards } from './flashcards.js';
import { aiMode, historyDialog, setAiMode, shortcutsDialog } from './dialogs.js';
import { cleanTranscript } from './audio.js';
import { runAiNotes } from './ainotes.js';
import { runLive } from './livesummary.js';
import { openHub } from '../hub/hub.js';
import { eventDialog } from '../hub/events.js';
import { studyHub } from './study.js';
import { deadlinesDialog } from './deadlines.js';
import { pomo } from './pomodoro.js';
import { switchTab, toggleFocus, togglePanel, toggleSidebar, toggleTheme } from './panels.js';
import { finishLecture } from './finish.js';
import { openRewrite } from './rewrite.js';
import { syncNow } from './libsync.js';
import { toggleAsk } from '../hub/askhub.js';

// ---------- Command palette (Ctrl+P) ----------
// One search box for every action, every lecture in every course, and text inside your notes.

export function commands() {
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
    ...[
      ['today', 'home', 'Home: Today', 'hub dashboard now next due'],
      ['schedule', 'cal-clock', 'Home: Class schedule & timetable', 'term class times'],
      ['calendar', 'calendar', 'Home: Calendar & events', 'month week agenda google'],
      ['events', 'ticket', 'Home: Events from all my event lists', 'campus talks feeds georgetown discover'],
      ['activities', 'users', 'Home: Activities, clubs & sign-ups', 'extracurricular events rsvp'],
      ['registration', 'clipboard', 'Home: Registration planner', 'next term courses sections credits'],
      ['grades', 'award', 'Home: Grades & GPA', 'marks scores'],
    ].map(([tab, ic, label, words]) => C(ic, label, () => openHub(tab), tab === 'today' ? 'Ctrl Alt H' : '', words)),
    C('sparkles', 'Ask Claude about my calendar, events, notes & grades', () => { openHub('today'); toggleAsk(true); }, '', 'assistant ai plan schedule help'),
    C('study', 'Connect Canvas (what’s due, announcements, grades)', () => document.dispatchEvent(new CustomEvent('cnt-canvas-connect')), '', 'canvas lms assignments instructure'),
    C('file', 'Import a syllabus (dates, grading weights, class times)', () => import('../hub/syllabus.js').then((m) => m.syllabusDialog()), '', 'course outline schedule exams'),
    C('calendar', 'Plan my week (Sunday Planner)', () => import('../hub/planner.js').then((m) => m.plannerDialog()), '', 'weekly plan schedule focus blocks study sunday'),
    C('book', 'Draft a reading response (in my voice)', () => import('../hub/reading.js').then((m) => m.readingDialog()), '', 'reading review response essay write draft pdf article'),
    C('audio', 'Lecture Brain: import recording transcripts (Plaud)', () => import('../hub/plaud.js').then((m) => m.plaudDialog()), '', 'plaud recorder transcript drive import lectures'),
    C('plus', 'Add an event, exam or deadline', () => eventDialog({}), '', 'calendar new'),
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
    C('check', 'Finish lecture: final notes, summary, flashcards, to-dos', () => finishLecture(), '', 'wrap up end class done after'),
    C('wand', 'Rewrite and standardize notes', () => openRewrite(), '', 'clean up tidy format reset standard cornell outline'),
    C('cloud', 'Sync library with Google Drive', () => syncNow({ manual: true }), '', 'backup cloud devices'),
    C('history', 'Restore an earlier version', historyDialog, '', 'history undo'),
    C('library', 'Sources: add files or link a Drive folder', () => switchTab('sources'), '', 'drive upload pdf slides'),
    C('search', 'Search everything: notes, AI notes and transcripts in every course', () => setTimeout(() => openPalette(''), 0), 'Ctrl P', 'find global all lectures'),
    C('audio', 'Recordings & transcript', () => switchTab('transcript'), '', 'audio'),
    C('wand', 'Make a clean transcript from the recording', () => (switchTab('transcript'), cleanTranscript()), '', 'whisper retranscribe accuracy fix'),
    C('settings', 'Course settings', () => S.course && courseDialog(S.course)),
    C('plus', 'New course', () => courseDialog()),
    ...S.courses.filter((c) => c.id !== S.course?.id).map((c) => C('folder', `Switch course: ${c.name}`, () => selectCourse(c.id), '', 'course')),
    C('settings', 'Settings (API key, Drive, recording, appearance)', () => settingsDialog(), '', 'preferences key'),
    C('warn', 'Copy diagnostics (when something isn\'t working)', () => copyDiagnostics(), '', 'bug error report problem debug'),
    C('download', 'Back up now', () => backupToFile(download), '', 'export backup save'),
    C('keyboard', 'Keyboard shortcuts', shortcutsDialog, 'Ctrl /'),
  ];
  return list;
}
/** Fuzzy match: every query word must appear (in order of characters) in the text. Higher = better. */
export function fuzzy(text, q) {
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
export async function openPalette(initial = '') {
  if ($('#palette')) return;
  const courseName = Object.fromEntries(S.courses.map((c) => [c.id, c.name]));
  // Show the box first (so typing right after Ctrl+P lands in it); other courses' lectures load a moment later.
  // The open lecture has unsaved text in the editor: use that.
  let notes = S.notes.map((n) => (n.id === S.note?.id ? { ...n, content: els.editor.value } : n));
  const el = h(`<div id="palette" class="palette-wrap" role="dialog" aria-label="Command palette">
    <div class="palette">
      <input type="text" id="palIn" placeholder="Type a command, a lecture, or words from any notes or transcript…" autocomplete="off" spellcheck="false" />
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
        // Transcripts: up to 3 moments per lecture, each one jumps to that point in the recording.
        for (const n of notes) {
          let found = 0;
          for (const line of n.transcript || []) {
            const i = line.text.toLowerCase().indexOf(lq);
            if (i < 0) continue;
            const snip = line.text.slice(Math.max(0, i - 40), i + q.length + 60).replace(/\s+/g, ' ');
            scored.push({ kind: 'tr', note: n, line, snip, q, sc: 0.9 });
            if (++found >= 3) break;
          }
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
            if (it.kind === 'tr') return `<div class="${cls}" data-i="${i}"><span class="pi">${icon('audio', 16)}</span><span class="pl"><small>${esc(it.note.title)} · ${esc(courseName[it.note.courseId] || '')} · transcript ${esc(it.line.clock || '')}${it.note.hasAudio ? ' · ▶ plays from here' : ''}</small>…${hl(it.snip)}…</span></div>`;
            const where = it.index < 0 ? 'AI notes' : 'notes';
            return `<div class="${cls}" data-i="${i}"><span class="pi">${icon(it.index < 0 ? 'sparkles' : 'search', 16)}</span><span class="pl"><small>${esc(it.note.title)} · ${esc(courseName[it.note.courseId] || '')} · ${where}</small>…${hl(it.snip)}…</span></div>`;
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
    if (it.kind === 'tr') return jumpToTranscript(it.line, it.q);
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
