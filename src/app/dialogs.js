// Smaller dialogs, the getting-started checklist, templates and assistant mode.
import { store } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { AI_MODES } from '../ai.js';
import { $, $$, S, els } from '../main.js';
import { toast } from './util.js';
import { courseDialog, onEdit, saveNow } from './lectures.js';
import { focusAsk } from './chat.js';
import { closeModal, openModal } from './modal.js';
import { settingsDialog } from './settings-ui.js';
import { switchTab } from './panels.js';

// ---------- Misc dialogs ----------

export function historyDialog() {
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
export function shortcutsDialog() {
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
    ['Ctrl Alt H', 'Home: the student hub (today, schedule, calendar, grades…)'],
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
export function welcome() {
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

export function setupSteps() {
  const s = getSettings();
  return [
    { done: !!s.anthropicKey, label: 'Add your Anthropic API key', run: () => settingsDialog() },
    { done: S.sources.length > 0 || (S.course?.driveFolders || []).length > 0, label: 'Add course material (Drive or files)', run: () => switchTab('sources') },
    { done: S.notes.some((n) => n.transcript?.length || n.hasAudio), label: 'Record a class', run: () => toast('Press Record at the top when the lecture starts.', { ms: 5000 }) },
    { done: S.notes.some((n) => n.chat?.length), label: 'Ask the assistant something (Ctrl+K)', run: focusAsk },
    { done: S.cards.length > 0, label: 'Make your first flashcards', run: () => import('./flashcards.js').then((m) => m.generateCards()) },
  ];
}
export function renderSetup() {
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

export const TEMPLATES = {
  blank: { label: 'Blank', text: '' },
  cornell: { label: 'Cornell notes', text: '## Cues and questions\n- \n\n## Notes\n- \n\n## Summary (after class, in 3 sentences)\n' },
  outline: { label: 'Outline', text: '## Topic 1\n- \n\n## Topic 2\n- \n\n## Key terms\n- term :: definition\n\n## To review\n- [ ] \n' },
  lab: { label: 'Lab / practical', text: '## Aim\n\n## Method\n1. \n\n## Observations\n- \n\n## Results\n\n## Conclusion\n' },
  problems: { label: 'Problem class / math', text: '## Problem 1\n**Given:** \n**Find:** \n**Solution:**\n$$\n\n$$\n**Takeaway:** \n' },
  reading: { label: 'Reading / seminar', text: '**Source:** \n\n## Main argument\n\n## Key points\n- \n\n## Quotes (with page)\n> \n\n## My questions\n- ❓ \n' },
};
// ---------- Closed / Open assistant mode ----------

export const aiMode = () => S.course?.aiMode || getSettings().aiMode || 'open';
export async function setAiMode(mode) {
  if (!S.course || !AI_MODES[mode]) return;
  S.course.aiMode = mode;
  await store.put('courses', S.course);
  renderMode();
}
/** The mode for questions you ask: switching Web on lets answers go beyond the course material. */
export const askMode = () => (getSettings().webSearch ? 'open' : aiMode());
export function renderMode() {
  const m = aiMode();
  const web = !!getSettings().webSearch;
  $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  $('#webBtn').classList.toggle('on', web);
  $('#webBtn').setAttribute('aria-pressed', String(web));
  $('#askHint').textContent = web ? 'Course material + general knowledge + web search' : m === 'closed' ? 'Closed: course material only' : 'Open: course material + general knowledge';
  els.askInput.placeholder = m === 'closed' ? 'Ask about your course material…' : 'Ask about the course…';
}
