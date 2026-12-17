// Rewrite and standardize notes.
import { getSettings, setSettings } from '../settings.js';
import { imageRegistry } from '../diagrams.js';
import { icon } from '../icons.js';
import { renderMarkdown, plainWithCites, esc } from '../render.js';
import { rewriteNotes, REWRITE_STYLES } from '../ai.js';
import { $, $$, S, els } from '../main.js';
import { toast } from './util.js';
import { duplicateLecture, onEdit, saveNow, setView } from './lectures.js';
import { closeModal, openModal } from './modal.js';
import { aiMode } from './dialogs.js';

// ---------- Rewrite and standardize ----------

/** The AI reads this lecture's notes and rewrites them in a consistent format. Preview first; replace only if you like it. */
export function openRewrite() {
  const n = S.note;
  if (!n) return;
  if (!getSettings().anthropicKey) return toast('Add your Anthropic API key in Settings first.', { error: true });
  const notes = els.editor.value;
  if (!notes.trim()) return toast('Nothing to rewrite yet: this lecture has no notes.');
  const s = getSettings();
  let style = REWRITE_STYLES[s.rewriteStyle] ? s.rewriteStyle : 'standard';
  openModal(
    `<h2>Rewrite and standardize <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <p class="hint">The AI reads this lecture's notes and rewrites them in one consistent format. You see the result first; your current notes stay in ⋯ → Restore earlier version.</p>
     <div class="rw-styles" id="rwStyles">${Object.entries(REWRITE_STYLES)
       .map(([k, v]) => `<button type="button" data-style="${k}"><b>${esc(v.label)}</b><span>${esc(v.hint)}</span></button>`)
       .join('')}</div>
     <div class="row"><input id="rwExtra" placeholder="Anything else? e.g. British spelling, add a glossary at the end" style="flex:1" /></div>
     <label class="check"><input type="checkbox" id="rwFill" ${s.rewriteFill ? 'checked' : ''} /> Fill small gaps from the course material (marked <i>(added)</i>)</label>
     <div class="row"><button class="primary" id="rwGo">${icon('wand', 14)} Rewrite</button><span class="hint" id="rwMsg"></span><span class="grow"></span>
       <div class="seg small" id="rwView" hidden><button data-v="new" class="active">Rewritten</button><button data-v="old">Original</button></div></div>
     <div class="md merge-out" id="rwOut" hidden></div>
     <div class="modal-foot"><button data-close>Cancel</button><button id="rwNew" disabled>Save as a new lecture</button><button class="primary" id="rwUse" disabled>Replace my notes</button></div>`,
    { wide: true },
  );
  const pick = (k) => {
    style = k;
    $$('#rwStyles button').forEach((b) => b.classList.toggle('active', b.dataset.style === k));
  };
  $$('#rwStyles button').forEach((b) => (b.onclick = () => pick(b.dataset.style)));
  pick(style);
  let result = '';
  const out = $('#rwOut');
  const show = (v) => {
    $$('#rwView button').forEach((b) => b.classList.toggle('active', b.dataset.v === v));
    out.innerHTML = renderMarkdown(withImages(v === 'old' ? notes : result || '…'));
  };
  $$('#rwView button').forEach((b) => (b.onclick = () => show(b.dataset.v)));
  $('#rwGo').onclick = async () => {
    const fillGaps = $('#rwFill').checked;
    setSettings({ rewriteStyle: style, rewriteFill: fillGaps });
    S.rewriteAbort?.abort();
    S.rewriteAbort = new AbortController();
    result = '';
    $('#rwGo').disabled = true;
    $('#rwUse').disabled = $('#rwNew').disabled = true;
    $('#rwMsg').textContent = 'Rewriting…';
    out.hidden = false;
    $('#rwView').hidden = true;
    out.innerHTML = '<p class="muted">Reading your notes…</p>';
    let raf;
    try {
      const r = await rewriteNotes({
        course: S.course,
        sources: S.sources,
        note: n,
        notes,
        style,
        extra: $('#rwExtra').value,
        fillGaps,
        aiMode: aiMode(),
        signal: S.rewriteAbort.signal,
        onUpdate: ({ text }) => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => out.isConnected && (out.innerHTML = renderMarkdown(withImages(text || '…'))));
        },
      });
      cancelAnimationFrame(raf);
      if (!out.isConnected) return;
      if (r.stopReason === 'max_tokens') throw new Error('These notes are too long to rewrite in one go.');
      result = plainWithCites(r.text, r.cites).trim();
      if (!result) throw new Error('The AI returned nothing. Try again.');
      show('new');
      $('#rwView').hidden = false;
      $('#rwMsg').textContent = 'Done. Compare with Original, try another style, or use it.';
      $('#rwUse').disabled = $('#rwNew').disabled = false;
    } catch (e) {
      cancelAnimationFrame(raf);
      if (out.isConnected && !e.aborted) {
        $('#rwMsg').textContent = '';
        out.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
      }
    } finally {
      if ($('#rwGo')) {
        $('#rwGo').disabled = false;
        $('#rwGo').innerHTML = `${icon('wand', 14)} Rewrite again`;
      }
    }
  };
  $('#rwUse').onclick = async () => {
    if (!result) return;
    closeModal();
    if (S.note !== n) return;
    n.history.push({ at: Date.now(), content: notes, html: els.editor.html });
    S.lastSnapshotAt = Date.now();
    if (getSettings().viewMode !== 'edit') setView('edit');
    els.editor.value = result;
    onEdit();
    await saveNow();
    toast('Notes rewritten. ⋯ → Restore earlier version brings back the old ones.', { ms: 6000 });
  };
  $('#rwNew').onclick = async () => {
    if (!result) return;
    closeModal();
    const copy = await duplicateLecture(n, { content: result, title: `${n.title} (${REWRITE_STYLES[style].label.toLowerCase()})` });
    if (!copy) toast('Could not create the new lecture.', { error: true });
  };
  $('#rwGo').focus();
}
/** Markdown with img:<id> pictures swapped for the real images, for previews. */
export function withImages(md) {
  return (md || '').replace(/\]\(img:([a-z0-9]+)/g, (m, id) => (imageRegistry.has(id) ? `](${imageRegistry.get(id)}` : m));
}
