// AI notes written live from the transcript.
import { store } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { renderMarkdown } from '../render.js';
import { liveNotes } from '../ai.js';
import { $, $$, S, els, persistAiNotes } from '../main.js';
import { toast } from './util.js';
import { onEdit, renderNoteList, saveNow, setView } from './lectures.js';
import { markTranscriptHits } from './transcript.js';
import { settingsDialog } from './settings-ui.js';
import { aiMode } from './dialogs.js';
import { linkTimestamps, playAt } from './audio.js';
import { addAiBelow, mergeIntoNotes } from './onepage.js';

// ---------- AI live notes (in the notes page) ----------

/** The lecture's notes for export: my notes, then the AI live notes. */
export function fullMarkdown(n) {
  const mine = n.content || '';
  return n.aiNotes?.trim() ? `${mine.trimEnd()}\n\n---\n\n## AI notes\n\n${n.aiNotes.trim()}\n` : mine;
}
export const wordCount = (lines) => lines.reduce((a, t) => a + (t.text.match(/\S+/g) || []).length, 0);
export function aiVisible() {
  return getSettings().viewMode === 'ai';
}
export function aiInline() {
  return getSettings().aiNotesPlace !== 'separate';
}
/** One page: hide the AI notes view unless this lecture still has a separate AI page; offer to merge it. */
export function renderAiPlace() {
  const n = S.note;
  if (!n) return;
  const has = !!n.aiNotes?.trim();
  $('#aiMoveIn').hidden = !els.editor.hasAiBlocks;
  $('#mergeBar').hidden = !(aiInline() && has) || (getSettings().viewMode || 'edit') !== 'edit';
}
export function renderAiNotes() {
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
export function autoSizeAiEdit() {
  const edit = $('#aiEdit');
  const body = $('#aiBody');
  const top = body.scrollTop;
  edit.style.height = 'auto';
  edit.style.height = `${edit.scrollHeight + 4}px`;
  body.scrollTop = top;
}
export function renderAiStatus() {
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
export function renderAiRow() {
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
  $('#aiRowNow').hidden = !S.aiBusy && !fresh.length; // only when there's new transcript to write up
}
/** Turn the newest transcript lines into notes and append them. */
export async function runAiNotes({ note = S.note, manual = false, minWords = 1, rewrite = false } = {}) {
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
      model: rewrite ? getSettings().model : undefined,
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
export function aiNotesTick() {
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
export function wireAiNotes() {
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
