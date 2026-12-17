// The formatting bar.
import { getSettings } from '../settings.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { $, $$, S, els } from '../main.js';
import { toast } from './util.js';
import { getTimestamp, setView } from './lectures.js';
import { explainHere, focusAsk, setAskSelection } from './chat.js';
import { runReview } from './review.js';
import { clockToMs, playAt } from './audio.js';
import { openDiagramEditor } from './pictures.js';

// ---------- Formatting bar ----------

export const TEXT_COLORS = [
  ['Automatic', ''], ['Gray', '#8e8e93'], ['Red', '#e0352b'], ['Orange', '#e8830c'], ['Yellow', '#b38f00'], ['Green', '#2a9d4b'],
  ['Teal', '#1c9bb3'], ['Blue', '#0a6fd8'], ['Indigo', '#5145d6'], ['Purple', '#9c46c9'], ['Pink', '#e0245e'], ['Brown', '#8a6a4b'],
];
export const HIGHLIGHTS = [['None', ''], ['Yellow', '#fff1a6'], ['Green', '#cbf2c9'], ['Blue', '#d3e8ff'], ['Pink', '#ffd9e6'], ['Purple', '#e8ddff'], ['Orange', '#ffe2bf']];
export function fmtCmd(cmd) {
  const ed = els.editor.editor;
  const c = () => ed.chain().focus();
  if (getSettings().viewMode === 'draw') setView('edit');
  switch (cmd) {
    case 'undo': return c().undo().run();
    case 'redo': return c().redo().run();
    case 'bold': return c().toggleBold().run();
    case 'italic': return c().toggleItalic().run();
    case 'underline': return c().toggleUnderline().run();
    case 'strike': return c().toggleStrike().run();
    case 'sup': return c().toggleSuperscript().run();
    case 'sub': return c().toggleSubscript().run();
    case 'code-inline': return c().toggleCode().run();
    case 'align-left': case 'align-center': case 'align-right': case 'align-justify':
      return c().setTextAlign(cmd.slice(6)).run();
    case 'bullets': return c().toggleBulletList().run();
    case 'numbers': return c().toggleOrderedList().run();
    case 'checklist': return c().toggleTaskList().run();
    case 'indent': return c().sinkListItem(ed.isActive('taskItem') ? 'taskItem' : 'listItem').run() || toast('Indent works inside lists. Start a list first.');
    case 'outdent': return c().liftListItem(ed.isActive('taskItem') ? 'taskItem' : 'listItem').run();
    case 'rule': return c().setHorizontalRule().run();
    case 'table': return c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case 'image': return $('#noteImageInput').click();
    case 'chart': return openDiagramEditor({ kind: 'chart' });
    case 'diagram': return openDiagramEditor({ kind: 'diagram' });
    case 'table-row': return c().addRowAfter().run() || toast('Put the cursor in a table first.');
    case 'table-col': return c().addColumnAfter().run() || toast('Put the cursor in a table first.');
    case 'table-del': return c().deleteTable().run() || toast('Put the cursor in a table first.');
    case 'clear': return c().unsetAllMarks().clearNodes().run();
    case 'link': {
      const prev = ed.getAttributes('link').href || '';
      const url = prompt('Link address (leave empty to remove the link):', prev || 'https://');
      if (url === null) return;
      if (!url.trim() || url.trim() === 'https://') return c().extendMarkRange('link').unsetLink().run();
      if (ed.state.selection.empty && !prev) return c().insertContent(`<a href="${esc(url.trim())}">${esc(url.trim())}</a>`).run();
      return c().extendMarkRange('link').setLink({ href: url.trim() }).run();
    }
    case 'math': {
      const sel = els.editor.selectedText().trim();
      const latex = sel || prompt('Equation (LaTeX), e.g.  E = mc^2   or   \\frac{a}{b}', '');
      if (!latex) return;
      return c().insertInlineMath({ latex }).run();
    }
    case 'time': return c().insertContent(`${getTimestamp()} `).run();
    case 'star': return els.editor.togglePrefix('⭐ ');
    case 'confused': return els.editor.togglePrefix('❓ ');
    case 'todo-pin': return els.editor.togglePrefix('📌 ');
    case 'def': {
      if (els.editor.currentLine().includes('::')) return toast('This line is already a definition (term :: meaning).');
      if (!els.editor.currentLine().trim()) {
        c().insertContent(' :: ').run();
        const { from } = ed.state.selection;
        return ed.commands.setTextSelection(from - 4);
      }
      return els.editor.appendToBlock(' :: ');
    }
    case 'explain': return explainHere();
    case 'ask': {
      const sel = els.editor.selectedText();
      if (sel) setAskSelection(sel);
      return focusAsk();
    }
    case 'catchup': return runReview('catchup');
  }
}
export function applyStyle(v) {
  const c = els.editor.editor.chain().focus();
  if (v === 'p') c.setParagraph();
  else if (v === 'quote') c.setParagraph().toggleBlockquote();
  else if (v === 'code') c.toggleCodeBlock();
  else c.setHeading({ level: Number(v.slice(1)) });
  c.run();
}
export function onMathClick(node, pos, kind) {
  const latex = prompt('Edit equation (LaTeX). Leave empty to delete it.', node.attrs.latex);
  if (latex === null) return;
  const ed = els.editor.editor;
  if (!latex.trim()) return ed.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
  const cmd = kind === 'block' ? 'updateBlockMath' : 'updateInlineMath';
  if (ed.commands[cmd]) ed.chain().focus().setNodeSelection(pos)[cmd]({ latex }).run();
}
/** Keep the bar in sync with the text under the cursor (bold lit up, current style, font, size…). */
export function renderRibbon() {
  const ed = els.editor.editor;
  if (!ed) return;
  const active = {
    bold: ed.isActive('bold'), italic: ed.isActive('italic'), underline: ed.isActive('underline'), strike: ed.isActive('strike'),
    bullets: ed.isActive('bulletList'), numbers: ed.isActive('orderedList'), checklist: ed.isActive('taskList'), link: ed.isActive('link'),
    sup: ed.isActive('superscript'), sub: ed.isActive('subscript'), 'code-inline': ed.isActive('code'),
  };
  $$('#toolbar [data-cmd]').forEach((b) => b.classList.toggle('active', !!active[b.dataset.cmd]));
  $('#fmtStyle').value = ed.isActive('heading', { level: 1 }) ? 'h1' : ed.isActive('heading', { level: 2 }) ? 'h2' : ed.isActive('heading', { level: 3 }) ? 'h3' : ed.isActive('blockquote') ? 'quote' : ed.isActive('codeBlock') ? 'code' : 'p';
  const ts = ed.getAttributes('textStyle');
  const font = $('#fmtFont');
  font.value = [...font.options].some((o) => o.value === (ts.fontFamily || '')) ? ts.fontFamily || '' : '';
  $('#fmtSize').value = ts.fontSize ? String(parseInt(ts.fontSize, 10)) : '';
  $('#colorBar').style.background = ts.color || 'currentColor';
  $('#hlBar').style.background = ed.getAttributes('highlight').color || 'transparent';
  const align = ['center', 'right', 'justify'].find((a) => ed.isActive({ textAlign: a })) || 'left';
  if ($('#alignIcon').dataset.a !== align) {
    $('#alignIcon').dataset.a = align;
    $('#alignIcon').innerHTML = icon(`align-${align}`);
  }
  $$('#toolbar [data-cmd^="align-"]').forEach((b) => b.classList.toggle('active', b.dataset.cmd === `align-${align}`));
}
export function wireRibbon() {
  const bar = $('#toolbar');
  // Keep the editor's selection when clicking buttons.
  bar.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault());
  bar.addEventListener('click', (e) => {
    const pop = e.target.closest('[data-pop]');
    if (pop) {
      const panel = $(`[data-popover="${pop.dataset.pop}"]`, bar);
      const open = panel.hidden;
      $$('.popover', bar).forEach((p) => (p.hidden = true));
      panel.hidden = !open;
      if (open) {
        // The bar scrolls sideways, so menus are positioned on screen rather than inside it.
        const r = pop.getBoundingClientRect();
        panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8))}px`;
        panel.style.top = `${r.bottom + 2}px`;
      }
      return;
    }
    const b = e.target.closest('[data-cmd]');
    if (b) {
      $$('.popover', bar).forEach((p) => (p.hidden = true));
      fmtCmd(b.dataset.cmd);
      return;
    }
    const sw = e.target.closest('[data-color], [data-hl]');
    if (sw) {
      const c = els.editor.editor.chain().focus();
      if (sw.dataset.color !== undefined) (sw.dataset.color ? c.setColor(sw.dataset.color) : c.unsetColor()).run();
      else (sw.dataset.hl ? c.setHighlight({ color: sw.dataset.hl }) : c.unsetHighlight()).run();
      $$('.popover', bar).forEach((p) => (p.hidden = true));
    }
  });
  document.addEventListener('mousedown', (e) => !e.target.closest('#toolbar .pop-wrap') && $$('#toolbar .popover').forEach((p) => (p.hidden = true)));
  $('[data-popover="color"]', bar).innerHTML = `<div class="pop-title">Text colour</div><div class="swatch-grid">${TEXT_COLORS.map(([n, c]) => `<button data-color="${c}" title="${n}" class="sw ${c ? '' : 'auto'}" style="--c:${c || 'transparent'}">${c ? '' : 'A'}</button>`).join('')}</div>`;
  $('[data-popover="highlight"]', bar).innerHTML = `<div class="pop-title">Highlight</div><div class="swatch-grid">${HIGHLIGHTS.map(([n, c]) => `<button data-hl="${c}" title="${n}" class="sw ${c ? '' : 'none'}" style="--c:${c || 'transparent'}"></button>`).join('')}</div>`;
  $('#fmtStyle').onchange = (e) => applyStyle(e.target.value);
  $('#fmtFont').onchange = (e) => {
    const c = els.editor.editor.chain().focus();
    (e.target.value ? c.setFontFamily(e.target.value) : c.unsetFontFamily()).run();
  };
  $('#fmtSize').onchange = (e) => {
    const c = els.editor.editor.chain().focus();
    (e.target.value ? c.setFontSize(`${e.target.value}px`) : c.unsetFontSize()).run();
  };
  const ed = els.editor.editor;
  ed.on('selectionUpdate', renderRibbon);
  ed.on('transaction', renderRibbon);
  // Timestamp chips: click to replay the recording from that moment.
  els.editor.dom.addEventListener('click', (e) => {
    const chip = e.target.closest('.ts-chip');
    if (!chip || !S.audio.length) return;
    const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(chip.dataset.ts);
    if (m && !playAt(clockToMs(m[1], m[2], m[3]))) toast('No recording covers that timestamp.');
  });
  renderRibbon();
}
