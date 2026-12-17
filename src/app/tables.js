// Table editing bar.
import { getSettings } from '../settings.js';
import { icon } from '../icons.js';
import { $, els } from '../main.js';

// ---------- Wiring ----------


// ---------- Table editing ----------
// A small bar above the table you're in: add/remove rows and columns, header row, merge cells.
// Drag a column's right edge to resize it.
export function renderTableBar() {
  const bar = $('#tableBar');
  const ed = els.editor.editor;
  const inTable = ed.isActive('table') && getSettings().viewMode !== 'draw';
  if (!inTable) return (bar.hidden = true);
  const { $from } = ed.state.selection;
  let tablePos = null;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'table') { tablePos = $from.before(d); break; }
  const dom = tablePos != null ? ed.view.nodeDOM(tablePos) : null;
  const el = dom?.nodeType === 1 ? dom : null;
  if (!el) return (bar.hidden = true);
  bar.hidden = false;
  const r = el.getBoundingClientRect();
  const box = $('#editor').getBoundingClientRect();
  const h = bar.offsetHeight || 34;
  const top = Math.max(box.top + 4, Math.min(r.top - h - 6, r.bottom - h));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(Math.max(box.left + 8, Math.min(r.left, box.right - bar.offsetWidth - 8)))}px`;
  bar.style.visibility = r.bottom < box.top || r.top > box.bottom ? 'hidden' : '';
  const m = bar.querySelector('[data-tb=merge]');
  const split = ed.can().splitCell();
  m.innerHTML = icon(split ? 'cells-split' : 'cells-merge');
  m.title = split ? 'Split this merged cell' : 'Merge the selected cells (drag across cells to select them)';
  m.disabled = !split && !ed.can().mergeCells();
}
export function wireTableBar() {
  const bar = $('#tableBar');
  const ed = els.editor.editor;
  ed.on('selectionUpdate', renderTableBar);
  ed.on('update', renderTableBar);
  ed.on('blur', () => setTimeout(() => !bar.contains(document.activeElement) && !ed.isFocused && (bar.hidden = true), 150));
  $('#editor').addEventListener('scroll', () => !bar.hidden && renderTableBar(), { passive: true });
  window.addEventListener('resize', () => !bar.hidden && renderTableBar());
  bar.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor in the table
  bar.onclick = (e) => {
    const b = e.target.closest('[data-tb]');
    if (!b) return;
    const c = () => ed.chain().focus();
    ({
      rowBefore: () => c().addRowBefore().run(),
      rowAfter: () => c().addRowAfter().run(),
      delRow: () => c().deleteRow().run(),
      colBefore: () => c().addColumnBefore().run(),
      colAfter: () => c().addColumnAfter().run(),
      delCol: () => c().deleteColumn().run(),
      header: () => c().toggleHeaderRow().run(),
      merge: () => (ed.can().splitCell() ? c().splitCell().run() : c().mergeCells().run()),
      fit: () => {
        // Clear every stored column width in this table.
        const { $from } = ed.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name !== 'table') continue;
          const start = $from.before(d);
          const tr = ed.state.tr;
          $from.node(d).descendants((n, p) => {
            if (n.attrs?.colwidth) tr.setNodeMarkup(start + 1 + p, null, { ...n.attrs, colwidth: null });
          });
          ed.view.dispatch(tr);
          // The table view doesn't clear widths it already drew; do it here.
          const el = ed.view.nodeDOM(start);
          el?.querySelectorAll?.('col').forEach((col) => (col.style.width = ''));
          const t = el?.querySelector?.('table');
          if (t) t.style.width = '';
          break;
        }
      },
      delTable: () => c().deleteTable().run(),
    })[b.dataset.tb]?.();
    renderTableBar();
  };
}
