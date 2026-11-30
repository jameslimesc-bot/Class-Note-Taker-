// Diagrams and charts (Mermaid) and pictures inside notes.
// Diagrams are kept as ```mermaid code blocks in the Markdown, so the assistant can read and write
// them and they survive export. Pictures are kept with the note, and the Markdown refers to them
// as img:<id> so the text stays small.
import { Node, mergeAttributes } from '@tiptap/core';
import Image from '@tiptap/extension-image';

// ---------- Rendering ----------

let mermaidP = null;
// Apple-style system colours for chart series and slices.
const PALETTE = ['#0071e3', '#34c759', '#ff9f0a', '#af52de', '#ff375f', '#5ac8fa', '#ffcc00', '#8e8e93'];
let mermaidTheme = '';
let seq = 0;
const svgCache = new Map();

const isDark = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

async function mermaid() {
  // A failed load is not remembered, so the next diagram tries again.
  if (!mermaidP) mermaidP = import('mermaid').then((m) => m.default).catch((e) => ((mermaidP = null), Promise.reject(e)));
  const m = await mermaidP;
  const theme = isDark() ? 'dark' : 'neutral';
  if (theme !== mermaidTheme) {
    mermaidTheme = theme;
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif',
      themeVariables: {
        fontSize: '14px',
        ...Object.fromEntries(PALETTE.map((c, i) => [`pie${i + 1}`, c])),
        pieStrokeColor: isDark() ? '#1c1c1e' : '#ffffff',
        pieOuterStrokeWidth: '0px',
        cScale0: PALETTE[0], cScale1: PALETTE[1], cScale2: PALETTE[2], cScale3: PALETTE[3], cScale4: PALETTE[4], cScale5: PALETTE[5],
        xyChart: { plotColorPalette: PALETTE.join(', '), backgroundColor: 'transparent' },
      },
      flowchart: { htmlLabels: false, curve: 'basis' },
      suppressErrorRendering: true,
    });
  }
  return m;
}

/** Mermaid code → SVG markup. Throws a readable error if the code is not valid. */
export async function renderDiagram(code) {
  const src = (code || '').trim();
  if (!src) throw new Error('Empty diagram.');
  const m = await mermaid();
  const key = `${mermaidTheme}\n${src}`;
  if (svgCache.has(key)) return svgCache.get(key);
  try {
    const { svg } = await m.render(`dgm${++seq}`, src);
    if (svgCache.size > 80) svgCache.clear();
    svgCache.set(key, svg);
    return svg;
  } catch (e) {
    document.getElementById(`dgm${seq}`)?.remove();
    document.getElementById(`ddgm${seq}`)?.remove();
    throw new Error(String(e?.message || e).split('\n')[0].slice(0, 200) || 'Could not draw this diagram.');
  }
}

/** Draw into an element; on failure show a small note with the code. */
export async function drawInto(el, code, { quietErrors = false } = {}) {
  try {
    el.innerHTML = await renderDiagram(code);
    el.classList.remove('diagram-error');
    return true;
  } catch (e) {
    el.classList.add('diagram-error');
    // The app was updated while this page was open: its drawing code moved. A reload fixes it.
    if (/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(e.message || '')) {
      el.innerHTML = `<div class="diagram-msg">The app was updated while it was open, so this diagram can't be drawn until you reload. Your notes are saved. <button type="button" class="link" onclick="window.__cntReload ? window.__cntReload() : location.reload()">Reload now</button></div>`;
      return false;
    }
    el.innerHTML = quietErrors
      ? '<div class="diagram-msg">Drawing…</div>'
      : `<div class="diagram-msg">This diagram could not be drawn: ${escapeHtml(e.message)}</div><details><summary>Show the code</summary><pre>${escapeHtml(code)}</pre></details>`;
    return false;
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Marked extension: ```mermaid blocks in answers and AI notes become diagram placeholders. */
export const markedDiagrams = {
  renderer: {
    code(token) {
      if (!/^mermaid\b/i.test((token.lang || '').trim())) return false;
      return `<div class="diagram-view" data-code="${escapeHtml(encodeURIComponent(token.text))}"><div class="diagram-msg">Drawing…</div></div>`;
    },
  },
};

/**
 * Draw every diagram placeholder that appears anywhere on the page (answers, AI notes, study
 * results). Waits until a placeholder has stayed put for a moment, so streaming text that is still
 * being written isn't redrawn on every token.
 */
export function watchDiagramPlaceholders({ onInsert } = {}) {
  const pending = new Set();
  let timer = 0;
  const flush = () => {
    for (const el of pending) {
      pending.delete(el);
      if (!el.isConnected || el.dataset.drawn) continue;
      el.dataset.drawn = '1';
      const code = decodeURIComponent(el.dataset.code || '');
      // A diagram that is still being written fails to parse: say "Drawing…" and only show the
      // error if it still fails once the text has stopped changing.
      drawInto(el, code, { quietErrors: true }).then(async (ok) => {
        if (!ok) {
          await new Promise((r) => setTimeout(r, 2500));
          if (!el.isConnected) return;
          ok = await drawInto(el, code);
        }
        if (!ok || !onInsert || el.closest('.rich')) return;
        const b = document.createElement('button');
        b.className = 'diagram-add';
        b.type = 'button';
        b.textContent = 'Add to notes';
        b.onclick = (e) => {
          e.stopPropagation();
          onInsert(code);
        };
        el.appendChild(b);
      });
    }
  };
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    const found = root.matches?.('.diagram-view') ? [root] : root.querySelectorAll?.('.diagram-view:not([data-drawn])') || [];
    for (const el of found) pending.add(el);
  };
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) scan(n);
    if (pending.size) {
      clearTimeout(timer);
      timer = setTimeout(flush, 450);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

// ---------- Resizing (pictures, charts, diagrams) ----------

/** Width stored on a node: a percentage of the page ("60%"), or null for the natural size. */
const widthAttr = {
  default: null,
  parseHTML: (el) => el.getAttribute('data-width') || (el.style.width?.endsWith('%') ? el.style.width : null),
  renderHTML: (a) => (a.width ? { 'data-width': a.width, style: `width:${a.width}` } : {}),
};

/** Width written into Markdown as {width=60%}, so it survives the AI rewriting the notes. */
const widthFrom = (s) => /(?:^|\s)width=(\d{1,3}%)/.exec(s || '')?.[1] || null;

/**
 * Give a node view a drag handle on its right edge. The element stays centred, so dragging the
 * right edge by d pixels changes its width by 2d. The result is saved as a % of the page width.
 */
function addResizeHandle(dom, { editor, getPos, min = 60 }) {
  const handle = document.createElement('span');
  handle.className = 'resize-handle';
  handle.contentEditable = 'false';
  handle.title = 'Drag to resize (double-click to reset)';
  dom.appendChild(handle);
  const commit = (width) => {
    const pos = typeof getPos === 'function' ? getPos() : null;
    if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'width', width));
  };
  handle.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dom.style.width = '';
    commit(null);
  });
  handle.addEventListener('pointerdown', (e) => {
    if (!editor.isEditable) return;
    e.preventDefault();
    e.stopPropagation();
    const page = dom.closest('.rich') || dom.parentElement;
    const cs = getComputedStyle(page);
    const pageW = page.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const startW = dom.getBoundingClientRect().width;
    const x0 = e.clientX;
    let pct = Math.round((startW / pageW) * 100);
    dom.classList.add('resizing');
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const w = Math.max(min, Math.min(pageW, startW + (ev.clientX - x0) * 2));
      pct = Math.max(10, Math.min(100, Math.round((w / pageW) * 100)));
      dom.style.width = `${pct}%`;
      handle.dataset.pct = `${pct}%`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      dom.classList.remove('resizing');
      delete handle.dataset.pct;
      commit(pct >= 100 ? '100%' : `${pct}%`);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  return handle;
}

// ---------- Editor: diagram block ----------

/**
 * A diagram or chart inside the notes. Stored as Mermaid code; shown drawn. Click it to edit.
 * In Markdown it is a ```mermaid code block (the code block parser hands those over to this node).
 */
export const DiagramNode = Node.create({
  name: 'diagram',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions: () => ({ onEdit: null }),
  addAttributes() {
    return { code: { default: '' }, width: widthAttr };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="diagram"]', getAttrs: (el) => ({ code: el.getAttribute('data-code') || el.textContent || '', width: el.getAttribute('data-width') || null }) }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'diagram', 'data-code': node.attrs.code, class: 'diagram-node' })];
  },
  renderMarkdown: (node) => '```mermaid' + (node.attrs?.width ? ` width=${node.attrs.width}` : '') + '\n' + (node.attrs?.code || '').trim() + '\n```',
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'diagram-node';
      dom.dataset.code = node.attrs.code;
      if (node.attrs.width) dom.style.width = node.attrs.width;
      dom.contentEditable = 'false';
      const art = document.createElement('div');
      art.className = 'diagram-art';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'diagram-edit';
      edit.textContent = 'Edit';
      dom.append(art, edit);
      const handle = addResizeHandle(dom, { editor, getPos, min: 160 });
      let code = node.attrs.code;
      drawInto(art, code);
      const open = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.options.onEdit?.({ code, pos: typeof getPos === 'function' ? getPos() : null, editor });
      };
      edit.onclick = open;
      dom.ondblclick = open;
      return {
        dom,
        update(n) {
          if (n.type.name !== 'diagram') return false;
          dom.style.width = n.attrs.width || '';
          if (n.attrs.code !== code) {
            code = n.attrs.code;
            dom.dataset.code = code;
            drawInto(art, code);
          }
          return true;
        },
        stopEvent: (e) => e.target === edit || e.target === handle,
        ignoreMutation: () => true,
      };
    };
  },
});

/** Redraw diagrams already on screen (after switching light/dark). */
export function redrawDiagrams(root = document) {
  mermaidTheme = '';
  for (const el of root.querySelectorAll('.diagram-view[data-drawn]')) drawInto(el, decodeURIComponent(el.dataset.code || ''));
  for (const el of root.querySelectorAll('.diagram-node .diagram-art')) {
    const code = el.closest('[data-code]')?.dataset.code;
    if (code) drawInto(el, code);
  }
}

// ---------- Editor: pictures ----------

/** id → data URL for pictures in the open note (filled from note.images when a note opens). */
export const imageRegistry = new Map();

function hashId(s) {
  let h1 = 0x811c9dc5;
  let h2 = 0;
  for (let i = 0; i < s.length; i += Math.max(1, Math.floor(s.length / 4096))) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619);
    h2 = (h2 * 31 + s.charCodeAt(i)) | 0;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + s.length.toString(36);
}

/** Remember a picture and return its short id. */
export function registerImage(dataUrl) {
  const id = hashId(dataUrl);
  imageRegistry.set(id, dataUrl);
  return id;
}

/** Pictures referenced by this Markdown, for saving with the note. */
export function imagesUsed(md) {
  const out = {};
  for (const m of (md || '').matchAll(/\]\(img:([a-z0-9]+)[\s)]/g)) if (imageRegistry.has(m[1])) out[m[1]] = imageRegistry.get(m[1]);
  return out;
}

export const NoteImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: widthAttr,
    };
  },
  parseMarkdown: (token, helpers) => {
    const href = token.href || '';
    const src = href.startsWith('img:') ? imageRegistry.get(href.slice(4)) || '' : href;
    const width = widthFrom(token.title);
    return helpers.createNode('image', { src, alt: token.text || null, title: width ? null : token.title || null, width });
  },
  renderMarkdown: (node) => {
    let src = node.attrs?.src || '';
    if (src.startsWith('data:')) src = `img:${registerImage(src)}`;
    const alt = (node.attrs?.alt || 'image').replace(/[[\]]/g, '');
    return node.attrs?.width ? `![${alt}](${src} "width=${node.attrs.width}")` : `![${alt}](${src})`;
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'img-node';
      const img = document.createElement('img');
      img.draggable = false;
      const apply = (n) => {
        if (img.getAttribute('src') !== n.attrs.src) img.src = n.attrs.src || '';
        img.alt = n.attrs.alt || '';
        dom.style.width = n.attrs.width || '';
      };
      apply(node);
      dom.appendChild(img);
      const handle = addResizeHandle(dom, { editor, getPos, min: 48 });
      return {
        dom,
        update(n) {
          if (n.type.name !== 'image') return false;
          apply(n);
          return true;
        },
        stopEvent: (e) => e.target === handle,
        ignoreMutation: () => true,
      };
    };
  },
}).configure({ allowBase64: true, inline: false });

/** Shrink a picture file to a sensible size for notes (long side ≤ 1600 px) and return a data URL. */
export async function imageFileToDataUrl(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new window.Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(`Could not open ${file.name || 'the image'}.`));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const png = /png|gif|svg/.test(file.type);
    if (!png) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- Starter templates ----------

export const DIAGRAM_TEMPLATES = {
  flowchart: { label: 'Flowchart', code: 'flowchart TD\n  A[Start] --> B{Decision?}\n  B -- Yes --> C[Do this]\n  B -- No --> D[Do that]\n  C --> E[End]\n  D --> E' },
  process: { label: 'Process (left to right)', code: 'flowchart LR\n  A[Step 1] --> B[Step 2] --> C[Step 3] --> D[Result]' },
  mindmap: { label: 'Mind map', code: 'mindmap\n  root((Main idea))\n    Branch A\n      Detail 1\n      Detail 2\n    Branch B\n      Detail 3\n    Branch C' },
  timeline: { label: 'Timeline', code: 'timeline\n  title Key events\n  1914 : Event one\n  1918 : Event two\n  1929 : Event three' },
  sequence: { label: 'Sequence (who talks to whom)', code: 'sequenceDiagram\n  participant A as Cell\n  participant B as Receptor\n  A->>B: Signal\n  B-->>A: Response' },
  cycle: { label: 'Cycle', code: 'flowchart LR\n  A[Stage 1] --> B[Stage 2] --> C[Stage 3] --> D[Stage 4] --> A' },
  bar: { label: 'Bar chart', chart: true, code: 'xychart-beta\n  title "Title"\n  x-axis [A, B, C, D]\n  y-axis "Value"\n  bar [12, 19, 7, 15]' },
  line: { label: 'Line chart', chart: true, code: 'xychart-beta\n  title "Title"\n  x-axis [2019, 2020, 2021, 2022, 2023]\n  y-axis "Value"\n  line [3, 5, 4, 8, 9]' },
  pie: { label: 'Pie chart', chart: true, code: 'pie title Title\n  "Part A" : 45\n  "Part B" : 30\n  "Part C" : 25' },
  quadrant: { label: '2×2 matrix', chart: true, code: 'quadrantChart\n  title Title\n  x-axis Low --> High\n  y-axis Low --> High\n  quadrant-1 Top right\n  quadrant-2 Top left\n  quadrant-3 Bottom left\n  quadrant-4 Bottom right\n  Item A: [0.3, 0.6]\n  Item B: [0.75, 0.8]' },
};

/** Build chart code from a simple table the student types: one "label, value" per line. */
export function chartFromRows(kind, title, rows) {
  const data = rows
    .split('\n')
    .map((l) => l.split(/[,\t:;]/).map((x) => x.trim()))
    .filter((p) => p[0] && p[1] !== undefined && !isNaN(parseFloat(p[1])));
  if (!data.length) throw new Error('Enter one "label, value" per line.');
  const q = (s) => `"${String(s).replace(/"/g, "'")}"`;
  if (kind === 'pie') return `pie title ${title || 'Chart'}\n${data.map(([l, v]) => `  ${q(l)} : ${parseFloat(v)}`).join('\n')}`;
  // Start the value axis at zero so bars are honest (Mermaid otherwise starts it near the smallest value).
  const vals = data.map(([, v]) => parseFloat(v));
  const lo = Math.min(0, ...vals);
  const hi = Math.max(...vals);
  const top = hi <= 0 ? 1 : niceCeil(hi * 1.08);
  return `xychart-beta\n  title ${q(title || 'Chart')}\n  x-axis [${data.map(([l]) => q(l)).join(', ')}]\n  y-axis "Value" ${lo < 0 ? -niceCeil(-lo * 1.08) : 0} --> ${top}\n  ${kind === 'line' ? 'line' : 'bar'} [${vals.join(', ')}]`;
}

/** Round up to a tidy axis maximum (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^n). */
function niceCeil(x) {
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= x) return +(m * p).toPrecision(6);
  return x;
}
