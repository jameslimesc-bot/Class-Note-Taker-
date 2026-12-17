// Merging the AI notes into my own notes.
import { getSettings } from '../settings.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { mergeNotes } from '../ai.js';
import { $, S, els } from '../main.js';
import { toast } from './util.js';
import { onEdit, saveNow, setView } from './lectures.js';
import { closeModal, openModal } from './modal.js';
import { aiMode } from './dialogs.js';
import { renderAiNotes } from './ainotes.js';
import { withImages } from './rewrite.js';

export const normLine = (l) =>
  l
    .replace(/^\s*(#+|[-*+]|\d+[.)]|>)\s*/, '')
    .replace(/^\[[ xX]\]\s*/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
/** Lines of my notes the merged version dropped (so nothing of mine can get lost). */
export function missingLines(mine, merged) {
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
export async function addAiBelow() {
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
export async function mergeIntoNotes() {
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
