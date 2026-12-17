// The "/" menu in the editor.
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { $, els, h } from '../main.js';
import { toast } from './util.js';
import { getTimestamp, setView } from './lectures.js';
import { QUICK, focusAsk, sendQuestion } from './chat.js';
import { fuzzy } from './palette.js';
import { openDiagramEditor } from './pictures.js';
import { openRewrite } from './rewrite.js';

// ---------- Slash menu ("/" at the start of a line) ----------

export const SLASH = [
  { k: 'title h1', label: 'Title', icon: 'type', run: (c) => c.setNode('heading', { level: 1 }) },
  { k: 'heading h2', label: 'Heading', icon: 'type', run: (c) => c.setNode('heading', { level: 2 }) },
  { k: 'subheading h3', label: 'Subheading', icon: 'type', run: (c) => c.setNode('heading', { level: 3 }) },
  { k: 'bullet list', label: 'Bulleted list', icon: 'bullets', run: (c) => c.toggleBulletList() },
  { k: 'numbered list', label: 'Numbered list', icon: 'numbers', run: (c) => c.toggleOrderedList() },
  { k: 'todo checkbox checklist', label: 'Checklist', icon: 'checklist', run: (c) => c.toggleTaskList() },
  { k: 'definition flashcard term', label: 'Definition (becomes a flashcard)', icon: 'book', text: ' :: ', caretBack: 4 },
  { k: 'important star', label: 'Important point', icon: 'star', text: '⭐ ' },
  { k: 'confusing question', label: 'Confusing: explain later', icon: 'question', text: '❓ ' },
  { k: 'deadline assignment exam pin', label: 'Deadline or exam info', icon: 'pin', text: '📌 ' },
  { k: 'timestamp time', label: 'Timestamp', icon: 'clock', text: () => `${getTimestamp()} ` },
  { k: 'math equation formula', label: 'Equation', icon: 'math', run: (c) => c.insertInlineMath({ latex: 'x^2' }) },
  { k: 'table', label: 'Table', icon: 'table', run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { k: 'image picture photo screenshot', label: 'Picture', icon: 'image', action: () => $('#noteImageInput').click() },
  { k: 'chart graph bar line pie plot data', label: 'Chart', icon: 'chart', action: () => openDiagramEditor({ kind: 'chart' }) },
  { k: 'diagram flowchart mind map timeline process cycle visual', label: 'Diagram', icon: 'diagram', action: () => openDiagramEditor({ kind: 'diagram' }) },
  { k: 'quote', label: 'Quote', icon: 'quote', run: (c) => c.toggleBlockquote() },
  { k: 'code', label: 'Code block', icon: 'code', run: (c) => c.toggleCodeBlock() },
  { k: 'divider line rule', label: 'Divider', icon: 'rule', run: (c) => c.setHorizontalRule() },
  { k: 'ask ai question', label: 'Ask the assistant', icon: 'chat', action: () => focusAsk() },
  { k: 'rewrite standardize tidy clean format', label: 'Rewrite and standardize notes', icon: 'wand', action: () => openRewrite() },
  { k: 'explain ai', label: 'Explain the line above', icon: 'sparkles', action: () => explainAbove() },
  { k: 'draw sketch', label: 'Switch to Draw', icon: 'pencil', action: () => setView('draw') },
];
export const slash = { open: false, len: 0, sel: 0, items: [] };
export function explainAbove() {
  const prev = els.editor.previousBlockText();
  if (!prev.trim()) return toast('Nothing above to explain.');
  sendQuestion(QUICK.explain(prev.replace(/^\[[\d:]+\]\s*/, '').trim()), { selection: '' });
}
export function slashUpdate() {
  const ed = els.editor.editor;
  const { $from, empty } = ed.state.selection;
  if (!empty || !ed.isFocused) return slashClose();
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', ' ');
  const m = /^\/([\w ]{0,24})$/.exec(before);
  if (!m || $from.parent.type.name === 'codeBlock') return slashClose();
  const q = m[1].trim().toLowerCase();
  const items = q
    ? SLASH.map((it) => ({ it, sc: fuzzy(`${it.k} ${it.label}`, q) }))
        .filter((x) => x.sc)
        .sort((a, b) => b.sc - a.sc)
        .map((x) => x.it)
    : SLASH;
  if (!items.length) return slashClose();
  slash.open = true;
  slash.len = before.length;
  slash.items = items;
  slash.sel = Math.min(slash.sel, items.length - 1);
  let menu = $('#slashMenu');
  if (!menu) {
    menu = h('<div id="slashMenu" class="slash-menu" role="listbox"></div>');
    document.body.appendChild(menu);
    menu.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const i = e.target.closest('[data-i]')?.dataset.i;
      if (i !== undefined) slashPick(Number(i));
    });
  }
  menu.innerHTML = `<div class="slash-hint">Insert</div>${items.map((it, i) => `<div class="slash-item ${i === slash.sel ? 'sel' : ''}" data-i="${i}"><span class="si">${icon(it.icon, 15)}</span>${esc(it.label)}</div>`).join('')}`;
  const c = els.editor.coordsAtCursor();
  menu.style.left = `${Math.min(c.left, window.innerWidth - 270)}px`;
  menu.style.top = `${Math.min(c.bottom + 6, window.innerHeight - Math.min(360, menu.offsetHeight) - 8)}px`;
  menu.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}
export function slashClose() {
  slash.open = false;
  slash.sel = 0;
  $('#slashMenu')?.remove();
}
export function slashPick(i) {
  const it = slash.items[i];
  const len = slash.len;
  slashClose();
  if (!it) return;
  els.editor.deleteBefore(len);
  if (it.action) return it.action();
  const ed = els.editor.editor;
  if (it.run) return it.run(ed.chain().focus()).run();
  const text = typeof it.text === 'function' ? it.text() : it.text;
  ed.chain().focus().insertContent(text).run();
  if (it.caretBack) {
    const { from } = ed.state.selection;
    ed.commands.setTextSelection(from - it.caretBack);
  }
}
export function wireSlash() {
  const ed = els.editor.editor;
  ed.on('update', slashUpdate);
  ed.on('selectionUpdate', () => slash.open && slashUpdate());
  ed.on('blur', () => setTimeout(slashClose, 120));
  $('#editor').addEventListener('scroll', () => slash.open && slashClose());
  // Capture phase: the menu gets Enter / arrows before the editor does.
  els.editor.dom.addEventListener(
    'keydown',
    (e) => {
      if (!slash.open) return;
      if (e.key === 'ArrowDown') slash.sel = (slash.sel + 1) % slash.items.length;
      else if (e.key === 'ArrowUp') slash.sel = (slash.sel - 1 + slash.items.length) % slash.items.length;
      else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return slashPick(slash.sel);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return slashClose();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      slashUpdate();
    },
    true,
  );
}
