// Markdown + math rendering with sanitizing, and citation chips.
import { Marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import DOMPurify from 'dompurify';
import 'katex/dist/katex.min.css';
import { markedDiagrams } from './diagrams.js';

const md = new Marked({ gfm: true, breaks: true });
md.use(markedKatex({ throwOnError: false, nonStandard: true }));
md.use(markedDiagrams);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export { esc };

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** Render markdown to safe HTML. Citation markers ⟦n⟧ become clickable chips. */
export function renderMarkdown(text, { cites = [] } = {}) {
  let html = md.parse(text || '');
  html = DOMPurify.sanitize(html, {
    ADD_TAGS: ['details', 'summary', 'math', 'semantics', 'annotation', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt', 'mtext', 'mspace', 'mover', 'munder', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'menclose', 'mroot', 'msubsup', 'munderover'],
    ADD_ATTR: ['target', 'encoding', 'aria-hidden', 'mathvariant', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'displaystyle', 'scriptlevel', 'columnalign', 'rowspacing', 'columnspacing', 'width', 'height', 'depth', 'voffset'],
  });
  // Collapse runs of the same marker and render chips.
  html = html.replace(/(⟦(\d+)⟧)(\s*⟦\2⟧)+/g, '$1');
  html = html.replace(/⟦(\d+)⟧/g, (_, n) => {
    const c = cites.find((x) => x.n === Number(n));
    const tip = c ? `${c.name}${c.where ? ' · ' + c.where : ''}` : 'source';
    return `<button class="cite${c?.web ? ' web' : ''}" data-cite="${n}" title="${esc(tip)}">${n}</button>`;
  });
  return html;
}

/** Strip markers for copying / inserting into notes, turning them into [Source, Page] text. */
export function plainWithCites(text, cites = []) {
  return (text || '')
    .replace(/(⟦(\d+)⟧)(\s*⟦\2⟧)+/g, '$1')
    .replace(/⟦(\d+)⟧/g, (_, n) => {
      const c = cites.find((x) => x.n === Number(n));
      if (!c) return '';
      return c.web ? ` *([${c.name}](${c.url}))*` : ` *[${c.name}${c.where ? ', ' + c.where : ''}]*`;
    });
}
