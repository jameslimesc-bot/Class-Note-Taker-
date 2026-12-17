// The freehand drawing page.
import { getSettings, setSettings } from '../settings.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { readHandwriting } from '../ai.js';
import { hasInk, fileToDataUrl } from '../ink.js';
import { $, $$, S, els, ink, inkVersion } from '../main.js';
import { safeName, toast } from './util.js';
import { setView } from './lectures.js';
import { setAskSelection } from './chat.js';
import { closeModal, openModal } from './modal.js';
import { switchTab } from './panels.js';

// ---------- Freehand drawing ----------

export const INK_COLORS = ['#1b1d24', '#d92d4f', '#2563eb', '#16a34a', '#facc15', '#7c3aed'];
/** The current lecture's sketch page as a JPEG data URL (cached until it changes), or null. */
export async function sketchImage() {
  if (!S.note || !hasInk(S.note.ink)) return null;
  const key = `${S.note.id}:${inkVersion}`;
  if (S.sketchCache.key !== key) S.sketchCache = { key, url: await ink.exportImage() };
  return S.sketchCache.url;
}
export function renderInkBar() {
  const s = getSettings();
  ink.setTool(s.inkTool);
  // The highlighter keeps its own color (yellow by default) so it never comes out as a grey smear.
  const color = s.inkTool === 'hl' ? s.inkHlColor : s.inkColor;
  ink.color = color;
  ink.width = s.inkWidth;
  $$('#inkTools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === s.inkTool));
  $$('#inkColors button').forEach((b) => b.classList.toggle('active', b.dataset.color === color));
  $('#inkWidth').value = s.inkWidth;
  $('#inkPenOnly').classList.toggle('on', !!s.penOnly);
  $('#inkBg').value = ink.data.bg || 'lined';
  ink.applyTouchMode();
}
export async function addInkImage(file) {
  if (!file?.type?.startsWith('image/')) return;
  try {
    ink.setTool('move');
    setSettings({ inkTool: 'move' });
    renderInkBar();
    ink.selected = await ink.addImage(await fileToDataUrl(file));
    ink.drawLive();
    $('#inkDelImg').hidden = false;
    toast('Image added. Drag to move, drag the corner to resize, then pick the pen to annotate.');
  } catch (e) {
    toast(e.message, { error: true });
  }
}
export async function inkToText() {
  const img = await sketchImage();
  if (!img) return toast('Nothing drawn on this page yet.');
  openModal(
    `<h2>Handwriting to text <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="md" id="htOut"><p class="muted">Reading your handwriting…</p></div>
     <div class="modal-foot"><button data-close>Close</button><button class="primary" id="htInsert" disabled>↳ Add to my typed notes</button></div>`,
    { wide: true },
  );
  const out = $('#htOut');
  try {
    const r = await readHandwriting({ course: S.course, image: img, onUpdate: ({ text }) => out.isConnected && (out.innerHTML = renderMarkdown(text || '…')) });
    const btn = $('#htInsert');
    if (!btn) return;
    btn.disabled = false;
    btn.onclick = () => {
      closeModal();
      setView('edit');
      els.editor.appendBlock(`## From my handwritten page\n${r.text.trim()}`);
      toast('Added to your typed notes');
    };
  } catch (e) {
    if (out.isConnected) out.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
  }
}
export function inkKeys(e, mod, k) {
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable]')) return false;
  if (mod && k === 'z') ink[e.shiftKey ? 'redo' : 'undo']();
  else if (mod && k === 'y') ink.redo();
  else if (!mod && !e.altKey && { p: 'pen', h: 'hl', e: 'eraser', v: 'move' }[k]) {
    setSettings({ inkTool: { p: 'pen', h: 'hl', e: 'eraser', v: 'move' }[k] });
    renderInkBar();
  } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && ink.selected) {
    ink.deleteSelected();
    $('#inkDelImg').hidden = true;
  } else return false;
  e.preventDefault();
  return true;
}
export function wireInk() {
  $('#inkColors').innerHTML = INK_COLORS.map((c) => `<button data-color="${c}" style="--c:${c}" title="${c}"></button>`).join('');
  $('#inkTools').onclick = (e) => {
    const t = e.target.closest('button')?.dataset.tool;
    if (!t) return;
    setSettings({ inkTool: t });
    renderInkBar();
  };
  $('#inkColors').onclick = (e) => {
    const c = e.target.closest('button')?.dataset.color;
    if (!c) return;
    const tool = getSettings().inkTool;
    const patch = tool === 'hl' ? { inkHlColor: c } : { inkColor: c };
    if (!['pen', 'hl'].includes(tool)) patch.inkTool = 'pen';
    setSettings(patch);
    renderInkBar();
  };
  $('#inkWidth').oninput = (e) => {
    setSettings({ inkWidth: Number(e.target.value) });
    ink.width = Number(e.target.value);
  };
  $('#inkUndo').onclick = () => ink.undo();
  $('#inkRedo').onclick = () => ink.redo();
  $('#inkBg').onchange = (e) => ink.setBackground(e.target.value);
  $('#inkImage').onchange = (e) => {
    addInkImage(e.target.files[0]);
    e.target.value = '';
  };
  $('#inkDelImg').onclick = () => {
    ink.deleteSelected();
    $('#inkDelImg').hidden = true;
  };
  $('#inkToText').onclick = inkToText;
  $('#inkAsk').onclick = () => {
    if (!hasInk(S.note?.ink)) return toast('Draw or write something first.');
    setAskSelection('');
    switchTab('ask');
    els.askInput.placeholder = 'Ask about your sketch page… (it is sent along while you are in Draw view)';
    els.askInput.focus();
  };
  $('#inkPenOnly').onclick = () => {
    setSettings({ penOnly: !getSettings().penOnly });
    renderInkBar();
    toast(getSettings().penOnly ? 'Pen-only: only a stylus draws, fingers scroll.' : 'Fingers and mouse draw too.');
  };
  $('#inkExport').onclick = async () => {
    const url = await ink.exportImage({ type: 'image/png', maxSide: 3000 });
    if (!url) return toast('Nothing drawn yet.');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName(`${S.note.date} ${S.note.title}`)} sketch.png`;
    a.click();
  };
  $('#inkClear').onclick = () => {
    if (!hasInk(ink.data)) return;
    if (confirm('Clear this page? (You can undo with Ctrl+Z.)')) ink.clear();
  };
  document.addEventListener('paste', (e) => {
    if (getSettings().viewMode !== 'draw' || els.modal.open) return;
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      addInkImage(file);
    }
  });
  const sc = $('#inkScroll');
  sc.addEventListener('dragover', (e) => e.preventDefault());
  sc.addEventListener('drop', (e) => {
    e.preventDefault();
    addInkImage([...e.dataTransfer.files].find((f) => f.type.startsWith('image/')));
  });
  renderInkBar();
}
