// Combined view: my notes and the AI notes merged into one.
import { store } from '../store.js';
import { getSettings } from '../settings.js';
import { renderMarkdown } from '../render.js';
import { mergeNotes } from '../ai.js';
import { $, S, els } from '../main.js';
import { toast } from './util.js';
import { duplicateLecture, onEdit, persistNote, saveNow } from './lectures.js';
import { aiMode } from './dialogs.js';
import { linkTimestamps } from './audio.js';
import { renderAiNotes } from './ainotes.js';
import { withImages } from './rewrite.js';

// ---------- Combined view: my notes + the AI's, merged into one ----------

export function combineSig(n) {
  const s = `${els.editor.value}\u0000${n.aiNotes || ''}`;
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}
export function renderCombined({ auto = false } = {}) {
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
export async function runCombine() {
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
export function wireCombined() {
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
