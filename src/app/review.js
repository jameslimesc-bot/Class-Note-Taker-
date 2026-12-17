// One-click review tools (catch me up, summary, gaps…).
import { icon } from '../icons.js';
import { renderMarkdown, plainWithCites, esc } from '../render.js';
import { runTool, TOOLS } from '../ai.js';
import { hasInk } from '../ink.js';
import { $, S, editor, els, h } from '../main.js';
import { ago, toast } from './util.js';
import { newNote, onEdit, persistNote, saveNow } from './lectures.js';
import { bindCites, setBusy } from './chat.js';
import { aiMode } from './dialogs.js';
import { sketchImage } from './drawing.js';
import { switchTab } from './panels.js';
import { openRewrite } from './rewrite.js';

// ---------- Review tools ----------

export const TOOL_META = {
  catchup: { icon: 'rewind', desc: 'What was said in the last few minutes (needs the transcript)' },
  summary: { icon: 'file', desc: 'A clean study summary of the lecture' },
  gaps: { icon: 'search', desc: "Important points you didn't write down" },
  confusions: { icon: 'question', desc: 'Answers to every line you marked as confusing' },
  quiz: { icon: 'check', desc: 'Six practice questions, answers hidden' },
  cleanup: { icon: 'wand', desc: 'Rewrite in one standard format (preview first)' },
};
export function renderReview() {
  const grid = $('#toolGrid');
  grid.innerHTML = '';
  for (const [key, t] of Object.entries(TOOLS)) {
    const m = TOOL_META[key] || { icon: 'brain', desc: '' };
    const b = h(`<button data-tool="${key}" class="tool-card ${S.note?.reviews?.[key] ? 'done' : ''}" title="${esc(m.desc)}"><span class="tc-t">${icon(m.icon, 15)} ${esc(t.label)}</span><span class="tc-d">${esc(m.desc)}</span></button>`);
    b.onclick = () => (key === 'cleanup' ? openRewrite() : runReview(key));
    grid.appendChild(b);
  }
  const out = $('#reviewOut');
  out.innerHTML = '';
  const reviews = S.note?.reviews || {};
  const order = Object.entries(reviews).sort((a, b) => b[1].at - a[1].at);
  if (!order.length) out.innerHTML = '<p class="hint">Run a tool above during or after class. Results are saved with this lecture.</p>';
  for (const [key, r] of order) out.appendChild(resultEl(key, r));
}
export function resultEl(key, r, liveEl) {
  const el =
    liveEl ||
    h(`<div class="result" data-key="${key}"><h4>${esc(TOOLS[key]?.label || key)} <span class="muted" style="font-weight:400;font-size:12px">${r ? ago(r.at) : ''}</span></h4><div class="md body"></div><div class="actions"></div></div>`);
  if (r) {
    $('.body', el).innerHTML = renderMarkdown(r.text, { cites: r.cites });
    bindCites(el, r.cites);
    const actions = $('.actions', el);
    actions.innerHTML = `<button data-a="insert">Insert in notes</button><button data-a="copy">Copy</button>${
      key === 'cleanup' ? '<button data-a="replace" class="primary">Replace my notes with this</button>' : '<button data-a="newnote">Save as new note</button>'
    }<button data-a="again">Run again</button><button data-a="del" class="icon-btn" title="Remove">${icon('trash')}</button>`;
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
export async function runReview(key) {
  if (S.busy) return toast('The assistant is busy; wait for it to finish or stop it.');
  const note = S.note;
  if (key === 'catchup' && !note.transcript.length) {
    return toast('Catch-up needs the live transcript. Press Record to start it.', { error: true, ms: 4500 });
  }
  if (key !== 'catchup' && !els.editor.value.trim() && !note.aiNotes?.trim() && !note.transcript.length && !hasInk(note.ink)) return toast('Write some notes first.');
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
      aiMode: aiMode(),
      sketch: key === 'catchup' ? null : await sketchImage(),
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
