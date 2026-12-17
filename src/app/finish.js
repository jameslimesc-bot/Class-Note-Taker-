// Finish lecture: everything after class in one step.
import { store } from '../store.js';
import { getSettings } from '../settings.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { runTool, makeFlashcards } from '../ai.js';
import { logEvent } from '../diag.js';
import { $, S, els, h } from '../main.js';
import { toast } from './util.js';
import { saveNow, toggleClass } from './lectures.js';
import { micOn, stopMic } from './transcript.js';
import { openModal } from './modal.js';
import { cardEditor } from './flashcards.js';
import { aiMode } from './dialogs.js';
import { runAiNotes } from './ainotes.js';
import { collectTodos, deadlinesDialog } from './deadlines.js';
import { combineSig, runCombine } from './combined.js';
import { flashOk } from './wire.js';

// ---------- Finish lecture: everything after class in one step ----------

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function finishLecture() {
  const n = S.note;
  if (!n) return;
  if (!getSettings().anthropicKey) return toast('Add your Anthropic API key in Settings first.', { error: true });
  const steps = [
    ['stop', 'Stop recording'],
    ['ai', 'Final AI notes from the end of the transcript'],
    ['combine', 'Combined notes (yours + AI)'],
    ['summary', 'Study summary'],
    ['cards', 'Flashcards'],
    ['todos', 'To-dos and 📌 items from this lecture'],
  ];
  openModal(
    `<h2>Finish lecture <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <p class="hint">Wraps up "${esc(n.title || 'Untitled')}". Each step runs on its own, so one failing doesn't stop the rest.</p>
     <ol class="finish-steps">${steps.map(([k, l]) => `<li data-k="${k}"><span class="fs-dot"></span><span class="fs-label">${esc(l)}</span><small class="fs-note"></small></li>`).join('')}</ol>
     <div id="finishOut"></div>
     <div class="modal-foot"><button id="finishStop">Stop</button><button class="primary" data-close>Done</button></div>`,
    { wide: true },
  );
  const box = els.modalBody;
  const abort = new AbortController();
  S.finishAbort = abort;
  $('#finishStop', box).onclick = () => abort.abort();
  const mark = (k, state, note = '') => {
    const li = box.querySelector(`.finish-steps [data-k="${k}"]`);
    if (!li || !box.isConnected) return;
    li.className = state;
    $('.fs-note', li).textContent = note;
  };
  const out = $('#finishOut', box);
  const step = async (k, fn) => {
    if (abort.signal.aborted) return mark(k, 'skip', 'stopped');
    mark(k, 'run');
    try {
      const note = await fn();
      mark(k, 'ok', note || '');
    } catch (e) {
      logEvent('finish', k, e.message);
      mark(k, 'fail', e.aborted || e.name === 'AbortError' ? 'stopped' : e.message);
    }
  };

  await step('stop', async () => {
    if (n.classResumedAt) toggleClass(false);
    else if (micOn()) stopMic();
    else return 'was not recording';
    await sleep(1200); // let the last phrase and the audio file land
  });

  await step('ai', async () => {
    for (let i = 0; S.aiBusy && i < 120; i++) await sleep(500);
    if (!n.transcript.length) return 'no transcript';
    const before = n.aiNotesUntil || 0;
    await runAiNotes({ note: n, minWords: 1 });
    return (n.aiNotesUntil || 0) > before ? 'updated' : 'already up to date';
  });

  await step('combine', async () => {
    if (!n.aiNotes?.trim()) return 'no AI notes to combine';
    if (n.combined && n.combinedSig === combineSig(n)) return 'already up to date';
    await runCombine();
    if (n.combinedSig !== combineSig(n)) throw new Error('could not build it');
    return 'saved in the Combined view';
  });

  await step('summary', async () => {
    if (!els.editor.value.trim() && !n.transcript.length) return 'nothing to summarize';
    await saveNow();
    const card = h(`<div class="result finish-sum"><h4>Study summary</h4><div class="md body typing"></div><div class="actions" hidden><button data-top>Add to top of my notes</button><button data-copy>Copy</button></div></div>`);
    out.append(card);
    let raf;
    const r = await runTool({
      tool: 'summary',
      course: S.course,
      sources: S.sources,
      note: { ...n, content: S.note === n ? els.editor.value : n.content },
      transcript: n.transcript,
      focusIds: n.focusIds,
      aiMode: aiMode(),
      signal: abort.signal,
      onUpdate: ({ text, cites }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => ($('.body', card).innerHTML = renderMarkdown(text, { cites })));
      },
    });
    cancelAnimationFrame(raf);
    n.reviews = n.reviews || {};
    n.reviews.summary = { text: r.text, cites: r.cites, at: Date.now() };
    await store.put('notes', n);
    $('.body', card).classList.remove('typing');
    $('.body', card).innerHTML = renderMarkdown(r.text, { cites: r.cites });
    $('.actions', card).hidden = false;
    $('[data-copy]', card).onclick = (e) => navigator.clipboard.writeText(r.text).then(() => flashOk(e.currentTarget));
    $('[data-top]', card).onclick = async (e) => {
      const btn = e.currentTarget;
      if (S.note !== n) return toast('Open the lecture first.');
      const clean = r.text.replace(/\s*\[\d+\]/g, '');
      els.editor.value = `## Summary\n\n${clean.trim()}\n\n---\n\n${els.editor.value}`;
      await saveNow();
      flashOk(btn);
      btn.disabled = true;
    };
    return 'also saved under Review';
  });

  let cards = [];
  await step('cards', async () => {
    const have = new Set(S.cards.map((c) => c.front.toLowerCase()));
    const re = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[\d:]+\]\s*)?(?:[⭐❓📌]\s*)?(.+?)\s+::\s+(.+)$/gmu;
    for (const m of `${S.note === n ? els.editor.value : n.content}\n${n.aiNotes || ''}`.matchAll(re)) {
      const front = m[1].replace(/\*\*/g, '').trim();
      if (!have.has(front.toLowerCase())) (have.add(front.toLowerCase()), cards.push({ front, back: m[2].trim() }));
    }
    if (els.editor.value.trim() || n.transcript.length) {
      const more = await makeFlashcards({ course: S.course, sources: S.sources, note: { ...n, content: S.note === n ? els.editor.value : n.content }, focusIds: n.focusIds, count: 10 });
      for (const c of more) if (!have.has(c.front.toLowerCase())) (have.add(c.front.toLowerCase()), cards.push(c));
    }
    if (!cards.length) return 'none suggested';
    const b = h(`<div class="result"><h4>${cards.length} flashcards ready</h4><div class="actions"><button class="primary" data-review>Review and add…</button></div></div>`);
    b.querySelector('[data-review]').onclick = () => cardEditor(cards, { title: `${cards.length} flashcards from this lecture` });
    out.append(b);
    return `${cards.length} ready to review`;
  });

  await step('todos', async () => {
    const mine = collectTodos().filter((t) => t.note.id === n.id && !t.done);
    if (!mine.length) return 'none found';
    const b = h(`<div class="result"><h4>To-dos from this lecture</h4><ul class="finish-todos">${mine
      .map((t) => `<li>${esc(t.text)}${t.date ? ` <small class="muted">· due ${t.date.toLocaleDateString()}</small>` : ''}</li>`)
      .join('')}</ul><div class="actions"><button data-dl>Open Deadlines</button></div></div>`);
    b.querySelector('[data-dl]').onclick = () => deadlinesDialog();
    out.append(b);
    return `${mine.length} open`;
  });

  S.finishAbort = null;
  if (box.isConnected) $('#finishStop', box).hidden = true;
  n.finishedAt = Date.now();
  await store.put('notes', n);
}
