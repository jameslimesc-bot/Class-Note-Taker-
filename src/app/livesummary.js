// The live AI summary during class.
import { store } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { liveSummary } from '../ai.js';
import { $, S, editor, els, h } from '../main.js';
import { fmtClock, toast } from './util.js';
import { elapsed, persistNote, saveNow } from './lectures.js';
import { sendQuestion } from './chat.js';
import { addCards } from './flashcards.js';
import { aiMode } from './dialogs.js';
import { switchTab } from './panels.js';

// ---------- Live AI summary ----------

export function renderLive() {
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
export function liveCard(it, idx) {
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
export async function runLive({ manual = false } = {}) {
  const note = S.note;
  if (!note || S.liveBusy) return manual && S.liveBusy && toast('A live summary is already being written…');
  if (!getSettings().anthropicKey) return manual && toast('Add your Anthropic API key in Settings first.', { error: true });
  const last = note.liveSummaries.at(-1);
  const sinceAt = last?.untilAt || 0;
  const fresh = note.transcript.filter((t) => t.at > sinceAt);
  const aiLen = (note.aiNotes || '').length;
  const aiSince = Math.min(last?.aiLen || 0, aiLen);
  const aiNew = aiLen > aiSince && (note.aiNotes || '').slice(aiSince).trim();
  if (!fresh.length && !aiNew && (!els.editor.value.trim() || (last && last.notesLen === els.editor.value.length)))
    return manual && toast(last ? 'Nothing new since the last summary.' : 'Nothing new to summarize yet: start recording, or write some notes.');
  S.liveBusy = true;
  S.liveNote = note;
  if (manual) switchTab('live');
  renderLive();
  try {
    await saveNow();
    const r = await liveSummary({ course: S.course, sources: S.sources, note: { ...note, content: els.editor.value }, transcript: note.transcript, sinceAt, aiSince, previous: note.liveSummaries, focusIds: note.focusIds, aiMode: aiMode() });
    note.liveSummaries.push({
      at: Date.now(),
      from: fresh[0]?.clock || last?.to || '00:00',
      to: fresh.at(-1)?.clock || fmtClock(elapsed()),
      untilAt: fresh.at(-1)?.at || sinceAt,
      notesLen: els.editor.value.length,
      aiLen,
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
export function liveTick() {
  const s = getSettings();
  const note = S.note;
  if (!note || !S.transcriber || !s.liveSummaryAuto || !s.liveSummaryMinutes || S.liveBusy) return;
  const last = note.liveSummaries.at(-1);
  const fresh = note.transcript.filter((t) => t.at > (last?.untilAt || 0));
  if (fresh.length < 3) return;
  const since = Math.max(last?.at || 0, fresh[0].at);
  if (Date.now() - since >= s.liveSummaryMinutes * 60000) runLive();
}
export function wireLive() {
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
