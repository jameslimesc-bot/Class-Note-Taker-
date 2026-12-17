// Turns files (PDF, Word, PowerPoint, text, Google exports) into plain-text "sections"
// (one per page / slide / chunk of a document) so the assistant can cite precise locations.

const MAX_SECTION = 6000;

function splitLong(label, text) {
  const clean = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  if (clean.length <= MAX_SECTION) return [{ label, text: clean }];
  const parts = [];
  let i = 0;
  let n = 1;
  while (i < clean.length) {
    let end = Math.min(clean.length, i + MAX_SECTION);
    if (end < clean.length) {
      const para = clean.lastIndexOf('\n\n', end);
      if (para > i + MAX_SECTION / 2) end = para;
    }
    parts.push({ label: label ? `${label} (part ${n})` : `Part ${n}`, text: clean.slice(i, end).trim() });
    i = end;
    n++;
  }
  return parts;
}

/** Plain text → sections, splitting on markdown headings when present. */
export function textToSections(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const sections = [];
  let label = '';
  let buf = [];
  const flush = () => {
    sections.push(...splitLong(label, buf.join('\n')));
    buf = [];
  };
  for (const line of lines) {
    const h = /^#{1,3}\s+(.+)/.exec(line);
    if (h && buf.join('').trim().length > 400) {
      flush();
      label = h[1].trim().slice(0, 80);
    } else if (h && !label) {
      label = h[1].trim().slice(0, 80);
    }
    buf.push(line);
  }
  flush();
  return sections.length ? sections : [];
}

async function pdfToSections(buffer) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  return pdfDoc(doc);
}

async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

async function pdfDoc(doc) {
  const sections = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let text = '';
    let lastY = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = item.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) text += '\n';
      text += item.str;
      if (item.hasEOL) text += '\n';
      lastY = y;
    }
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text) sections.push(...splitLong(`Page ${p}`, text));
  }
  return sections;
}

async function docxToSections(buffer) {
  const mammoth = (await import('mammoth')).default;
  const { value } = await mammoth.extractRawText({ arrayBuffer: buffer });
  return textToSections(value);
}

function xmlText(xml, tag) {
  // Pull the text runs (<a:t>…</a:t>) out of Office XML.
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = doc.getElementsByTagName(tag === 'a:t' ? 'a:p' : 'w:p');
  const out = [];
  for (const p of paras) {
    const runs = p.getElementsByTagName(tag);
    const line = Array.from(runs, (r) => r.textContent).join('');
    if (line.trim()) out.push(line);
  }
  return out.join('\n');
}

async function pptxToSections(buffer) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
  const sections = [];
  for (const name of slideNames) {
    const num = parseInt(name.match(/slide(\d+)/)[1]);
    let text = xmlText(await zip.file(name).async('string'), 'a:t');
    const notesName = `ppt/notesSlides/notesSlide${num}.xml`;
    if (zip.file(notesName)) {
      const notes = xmlText(await zip.file(notesName).async('string'), 'a:t')
        .split('\n')
        .filter((l) => !/^\d+$/.test(l.trim()))
        .join('\n');
      if (notes.trim()) text += `\n[Speaker notes]\n${notes}`;
    }
    if (text.trim()) sections.push(...splitLong(`Slide ${num}`, text));
  }
  return sections;
}

/** Google Slides exported as text/plain separates slides with form feeds or blank runs. */
export function slidesTextToSections(text) {
  const parts = text.includes('\f') ? text.split('\f') : text.split(/\n{3,}/);
  const sections = [];
  parts.forEach((t, i) => {
    if (t.trim()) sections.push(...splitLong(`Slide ${i + 1}`, t));
  });
  return sections;
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
  return doc.body?.innerText || doc.body?.textContent || '';
}

export const SUPPORTED_EXT = ['pdf', 'docx', 'pptx', 'txt', 'md', 'markdown', 'csv', 'html', 'htm', 'json', 'tex', 'rtf'];

/** Extract sections from raw bytes, choosing a parser by mime type or extension. */
export async function extractSections(buffer, { name = '', mimeType = '' } = {}) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (mimeType === 'application/pdf' || ext === 'pdf') return pdfToSections(buffer);
  if (mimeType.includes('wordprocessingml') || ext === 'docx') return docxToSections(buffer);
  if (mimeType.includes('presentationml') || ext === 'pptx') return pptxToSections(buffer);
  const text = new TextDecoder().decode(buffer);
  if (mimeType.includes('html') || ext === 'html' || ext === 'htm') return textToSections(htmlToText(text));
  return textToSections(text);
}

export function canExtract(name = '', mimeType = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return (
    SUPPORTED_EXT.includes(ext) ||
    mimeType === 'application/pdf' ||
    mimeType.startsWith('text/') ||
    mimeType.includes('wordprocessingml') ||
    mimeType.includes('presentationml')
  );
}

/**
 * Draw a PDF's pages into `box` as images, page by page (each page drawn when it scrolls into view).
 * Works in every browser, unlike a built-in PDF viewer.
 */
export async function renderPdfInto(box, blob) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  box.innerHTML = '';
  const width = () => Math.max(200, box.clientWidth - 24);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const holder = document.createElement('div');
    holder.className = 'pdf-page';
    holder.dataset.page = String(i);
    holder.style.aspectRatio = '0.77';
    box.appendChild(holder);
    pages.push(holder);
  }
  const drawn = new Map();
  const draw = async (holder) => {
    const n = Number(holder.dataset.page);
    const w = width();
    if (drawn.get(n) === w) return;
    drawn.set(n, w);
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = (w / base.width) * Math.min(2, window.devicePixelRatio || 1);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    c.style.width = `${w}px`;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    holder.style.aspectRatio = `${base.width} / ${base.height}`;
    holder.replaceChildren(c);
  };
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && draw(e.target)), { root: box, rootMargin: '400px 0px' });
  pages.forEach((p) => io.observe(p));
  // Redraw sharper after the window is resized.
  let t;
  const ro = new ResizeObserver(() => {
    clearTimeout(t);
    t = setTimeout(() => pages.forEach((p) => p.getBoundingClientRect().bottom > 0 && p.firstChild && draw(p)), 250);
  });
  ro.observe(box);
  return { pages: doc.numPages, stop: () => (io.disconnect(), ro.disconnect(), doc.destroy()) };
}
