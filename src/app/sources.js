// Course sources: upload, Google Drive files and folders, the source viewer window.
import { store, uid } from '../store.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { contextMode } from '../ai.js';
import { sourceChars } from '../retrieval.js';
import { extractSections, canExtract, textToSections, renderPdfInto } from '../extract.js';
import * as drive from '../drive.js';
import { $, $$, S, els, h } from '../main.js';
import { ago, kChars, toast } from './util.js';
import { persistNote, saveNow } from './lectures.js';
import { addDriveFile } from './chat.js';
import { closeModal, openModal } from './modal.js';
import { fullMarkdown } from './ainotes.js';

// ---------- Sources ----------

export function renderSources() {
  const v = $('#sourcesView');
  if (!S.course) return (v.innerHTML = '');
  const total = S.sources.reduce((a, s) => a + sourceChars(s), 0);
  const mode = contextMode(S.sources);
  $('#ctxMode').textContent = S.sources.length
    ? `${S.sources.length} sources · ${mode === 'full' ? 'all sent to the assistant' : 'smart search'}`
    : 'No sources yet';
  const folders = S.course.driveFolders || [];
  const focus = new Set(S.note?.focusIds || []);
  const sorted = [...S.sources].sort((a, b) => Number(focus.has(b.id)) - Number(focus.has(a.id)) || (a.path || '').localeCompare(b.path || '') || a.name.localeCompare(b.name));
  const files = (S.course.driveFiles || []).length;
  v.innerHTML = `
    <div class="box">
      <h4>Add material</h4>
      <div class="drop-zone" id="dropZone">
        <span class="src-add">
          <button class="btn" id="addFolderBtn" title="Link a Google Drive folder: every file in it is read, and new files come in when you sync">${icon('cloud', 14)} Drive folder</button>
          <button class="btn" id="addDriveFileBtn" title="Add one Google Doc, Slides, Sheet or Drive file by its link">${icon('link', 14)} Drive file</button>
          <label class="btn" title="PDF, Word, PowerPoint, text">${icon('file', 14)} Files<input type="file" id="fileInput" multiple hidden accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.html,.htm,.tex,.json" /></label>
          <label class="btn" title="Every file inside, sub-folders included">${icon('folder', 14)} Folder<input type="file" id="dirInput" webkitdirectory multiple hidden /></label>
          <button class="btn" id="pasteSrcBtn">${icon('clipboard', 14)} Paste</button>
        </span>
        <span class="hint">or drop files here</span>
      </div>
      ${folders.map((f) => `<div class="row"><span>${icon('folder', 14)} ${esc(f.name)}</span><span class="grow"></span><button class="icon-btn" data-unlink="${f.id}" title="Unlink">${icon('x', 14)}</button></div>`).join('')}
      ${files ? `<p class="hint">${files} file${files === 1 ? '' : 's'} added from Drive.</p>` : ''}
      ${folders.length || files ? `<div class="row"><button id="syncBtn" ${S.syncing ? 'disabled' : ''}>${icon('refresh', 14)} ${S.syncing ? 'Syncing…' : 'Sync'}</button><span class="muted small">Last sync: ${ago(S.course.lastSync)}</span></div><div class="progress" id="syncProg" ${S.syncing ? '' : 'hidden'}><div style="width:0"></div></div><div class="hint" id="syncMsg"></div>` : ''}
    </div>
    <div class="box" ${S.sources.length ? '' : 'hidden'}>
      <h4>${S.sources.length} source${S.sources.length === 1 ? '' : 's'} <span class="muted small" style="font-weight:400">${kChars(total)} characters · ${mode === 'retrieval' ? 'searched per question' : 'all read per question'}</span></h4>
      <p class="hint">${icon('star', 11)} Star today's slides or reading: they're used first.</p>
      <input type="search" id="srcFilter" placeholder="Filter sources…" ${S.sources.length > 8 ? '' : 'hidden'} />
      <div class="src-list" id="srcList">
        ${sorted
          .map(
            (s) => `<div class="src-item" data-id="${s.id}">
          <button class="star ${focus.has(s.id) ? 'on' : ''}" data-star="${s.id}" title="Material for this lecture">${icon('star', 15)}</button>
          <span class="name" data-view="${s.id}" title="${esc((s.path || '') + s.name)}">${s.path ? `<span class="path">${esc(s.path)}</span>` : ''}${esc(s.name)}</span>
          ${s.error ? `<span class="warn" title="${esc(s.error)}">${icon('warn', 14)}</span>` : ''}
          <span class="size">${s.sections?.length ? kChars(sourceChars(s)) : 'no text'}</span>
          <button class="icon-btn" data-view="${s.id}" title="View this source in a window">${icon('eye', 14)}</button>
          <button class="icon-btn" data-del="${s.id}" title="Remove">${icon('x', 14)}</button>
        </div>`,
          )
          .join('')}
      </div>
    </div>`;

  $('#addFolderBtn').onclick = folderPicker;
  $('#addDriveFileBtn').onclick = () => {
    const link = prompt('Paste the link to a Google Doc, Slides, Sheet or Drive file (a folder link works too):');
    if (link?.trim()) addDriveFile(link.trim());
  };
  $$('[data-unlink]', v).forEach(
    (b) =>
      (b.onclick = async () => {
        const id = b.dataset.unlink;
        if (!confirm('Unlink this folder? Its files will be removed from this course\'s sources.')) return;
        S.course.driveFolders = S.course.driveFolders.filter((f) => f.id !== id);
        for (const s of S.sources.filter((s) => s.folderId === id)) await store.del('sources', s.id);
        S.sources = S.sources.filter((s) => s.folderId !== id);
        await store.put('courses', S.course);
        renderSources();
      }),
  );
  const sync = $('#syncBtn');
  if (sync) sync.onclick = () => syncDrive();
  $('#pasteSrcBtn').onclick = pasteSource;
  const dz = $('#dropZone');
  const fi = $('#fileInput');
  fi.onchange = () => addFiles([...fi.files]);
  const di = $('#dirInput');
  di.onchange = () => addFiles([...di.files]);
  dz.ondragover = (e) => {
    e.preventDefault();
    dz.classList.add('over');
  };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    droppedFiles(e.dataTransfer).then(addFiles);
  };
  $('#srcFilter').oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $$('.src-item', v).forEach((row) => (row.hidden = q && !row.textContent.toLowerCase().includes(q)));
  };
  $('#srcList').onclick = async (e) => {
    const star = e.target.closest('[data-star]');
    const view = e.target.closest('[data-view]');
    const del = e.target.closest('[data-del]');
    if (star) {
      const id = star.dataset.star;
      const f = S.note.focusIds;
      S.note.focusIds = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
      persistNote();
      star.classList.toggle('on');
    } else if (view) viewSource(S.sources.find((s) => s.id === view.dataset.view));
    else if (del) {
      const s = S.sources.find((x) => x.id === del.dataset.del);
      if (!confirm(`Remove "${s.name}" from this course?${s.origin === 'drive' ? ' (It will come back on the next sync unless you remove it from the Drive folder.)' : ''}`)) return;
      await store.del('sources', s.id);
      store.del('files', s.id).catch(() => {});
      if (s.single && S.course.driveFiles?.includes(s.driveId)) {
        S.course.driveFiles = S.course.driveFiles.filter((x) => x !== s.driveId);
        await store.put('courses', S.course);
      }
      S.sources = S.sources.filter((x) => x.id !== s.id);
      if (S.srcWin?.id === s.id) closeSourceWindow();
      renderSources();
    }
  };
}
// Each item is a File, or { file, path } when it came from a chosen/dropped folder.
export async function addFiles(items) {
  const course = S.course;
  const entries = items.map((x) => (x instanceof File ? { file: x, path: relDir(x) } : x));
  const usable = [];
  let gdocs = 0;
  let skipped = 0;
  for (const e of entries) {
    const n = e.file.name;
    if (n.startsWith('.') || n.startsWith('~$') || n === 'desktop.ini') continue; // system / lock files
    if (/\.(gdoc|gslides|gsheet)$/i.test(n)) gdocs++;
    else if (!canExtract(n, e.file.type)) skipped++;
    else usable.push(e);
  }
  if (!usable.length) {
    toast(gdocs ? 'Google Docs, Slides and Sheets on your computer are only shortcuts. Link the folder from Google Drive instead (Link folder, above) so they can be read.' : 'No readable files found. Supported: PDF, Word, PowerPoint, text, Markdown, CSV, HTML.', { error: true, ms: 9000 });
    return;
  }
  const many = usable.length > 1;
  let added = 0;
  let failed = 0;
  let done = 0;
  const progress = () => many && toast(`Reading ${done + 1} of ${usable.length}: ${usable[Math.min(done, usable.length - 1)].file.name}`, { ms: 60000 });
  const queue = [...usable];
  const worker = async () => {
    while (queue.length) {
      const { file, path } = queue.shift();
      if (!many) toast(`Reading ${file.name}…`, { ms: 20000 });
      else progress();
      try {
        const sections = await extractSections(await file.arrayBuffer(), { name: file.name, mimeType: file.type });
        const existing = S.sources.find((s) => s.origin === 'upload' && s.name === file.name && (s.path || '') === path);
        const src = {
          id: existing?.id || uid(),
          courseId: course.id,
          name: file.name,
          path,
          origin: 'upload',
          mimeType: file.type,
          sections,
          addedAt: existing?.addedAt || Date.now(),
          updatedAt: Date.now(),
          error: sections.length ? '' : 'No text found (scanned PDF or image-only file?)',
        };
        await store.put('sources', src);
        // The file itself, so it can be viewed as it looks (PDF pages, images). Skipped if storage is full.
        if (file.size < 60e6) await store.put('files', { id: src.id, courseId: course.id, name: file.name, type: file.type, blob: file }).catch(() => {});
        if (S.course === course) S.sources = S.sources.filter((s) => s.id !== src.id).concat(src);
        added++;
      } catch (e) {
        console.error(e);
        failed++;
        if (!many) toast(`Could not read ${file.name}: ${e.message}`, { error: true });
      }
      done++;
      if (many && done % 5 === 0 && S.course === course) renderSources();
    }
  };
  await Promise.all([worker(), worker()]);
  if (S.course === course) renderSources();
  const extra = [skipped && `${skipped} skipped (unsupported type)`, failed && `${failed} could not be read`, gdocs && `${gdocs} Google Docs shortcuts skipped (link the Drive folder to read those)`].filter(Boolean);
  toast(`Added ${added} file${added === 1 ? '' : 's'}${extra.length ? ` · ${extra.join(' · ')}` : ''}`, { ms: extra.length ? 8000 : 4000 });
}
/** Folder part of a file chosen through the folder picker ("Biology/Week 2/"). */
export function relDir(file) {
  const p = file.webkitRelativePath || '';
  return p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
}
/** Every file in a drag-and-drop, opening dropped folders (and their sub-folders). */
export async function droppedFiles(dt) {
  const roots = [...(dt.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.length) return [...dt.files];
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej)).catch(() => null);
      if (file) out.push({ file, path });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej)).catch(() => []);
        for (const child of batch) await walk(child, `${path}${entry.name}/`);
      } while (batch.length);
    }
  };
  for (const r of roots) await walk(r, '');
  return out;
}
export function pasteSource() {
  openModal(`<h2>Paste text as a source</h2>
    <form class="form" id="pasteForm">
      <label>Name<input type="text" name="name" required placeholder="e.g. Syllabus, Lecture 4 handout" /></label>
      <label>Text<textarea name="text" rows="12" required placeholder="Paste text from the e-class page, an email, a handout…"></textarea></label>
      <div class="modal-foot"><button type="button" data-close>Cancel</button><button class="primary">Add source</button></div>
    </form>`);
  $('#pasteForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const src = { id: uid(), courseId: S.course.id, name: f.get('name').trim(), path: '', origin: 'paste', sections: textToSections(f.get('text')), addedAt: Date.now(), updatedAt: Date.now() };
    await store.put('sources', src);
    S.sources.push(src);
    closeModal();
    renderSources();
  };
}
/**
 * Show a source in a floating window you can move and resize while you keep writing.
 * Uploaded PDFs and images show as they look; Drive files use Drive's preview; everything else as text.
 * `highlight` (a cited passage) opens the text view scrolled to that passage.
 */
export async function viewSource(src, highlight = '') {
  if (!src) return;
  els.citePop.hidden = true;
  closeSourceWindow();
  const rec = src.origin === 'upload' ? await store.get('files', src.id).catch(() => null) : null;
  const type = rec?.type || src.mimeType || '';
  const name = src.name || '';
  const isPdf = /pdf/i.test(type) || /\.pdf$/i.test(name);
  const isImg = /^image\//.test(type);
  const url = rec?.blob ? URL.createObjectURL(rec.blob) : '';
  const drivePreview = src.driveId ? `https://drive.google.com/file/d/${encodeURIComponent(src.driveId)}/preview` : '';
  const original = url && (isPdf || isImg) ? (isPdf ? `<div class="pdf-pages"><p class="muted">Loading the PDF…</p></div>` : `<img src="${url}" alt="${esc(name)}" />`) : drivePreview ? `<iframe src="${drivePreview}" title="${esc(name)}" allow="autoplay"></iframe>` : '';
  const text = (src.sections || []).map((x) => `${x.label ? `<span class="sec-label">${esc(x.label)}</span>` : ''}${esc(x.text)}`).join('\n\n');
  const win = h(`<div class="src-win" role="dialog" aria-label="${esc(name)}">
    <div class="src-win-head">
      <span class="src-win-title" title="${esc((src.path || '') + name)}">${icon('file', 14)} ${esc(name)}</span>
      <div class="seg small" id="srcWinSeg">
        <button data-sv="orig" ${original ? '' : 'disabled title="Only the text is available for this file. Re-add it from your computer to see it as it looks."'}>Original</button>
        <button data-sv="text">Text</button>
      </div>
      ${url ? `<a class="icon-btn" href="${url}" target="_blank" rel="noopener" title="Open in a new tab">${icon('external', 14)}</a>` : src.link ? `<a class="icon-btn" href="${esc(src.link)}" target="_blank" rel="noopener" title="Open in Google Drive">${icon('external', 14)}</a>` : ''}
      <button class="icon-btn" data-sw="max" title="Bigger / smaller">${icon('focus', 14)}</button>
      <button class="icon-btn" data-sw="close" title="Close (Esc)">${icon('x', 14)}</button>
    </div>
    <div class="src-win-body">
      <div class="src-orig">${original}</div>
      <div class="source-view src-text">${text || '<p class="muted">No text could be extracted from this file.</p>'}</div>
    </div>
  </div>`);
  document.body.appendChild(win);
  S.srcWin = { id: src.id, el: win, url };
  if (url && isPdf) {
    renderPdfInto($('.pdf-pages', win), rec.blob)
      .then((r) => (S.srcWin?.el === win ? (S.srcWin.stop = r.stop) : r.stop()))
      .catch((e) => ($('.pdf-pages', win).innerHTML = `<p class="muted">This PDF couldn't be shown (${esc(e.message)}). <a href="${url}" target="_blank" rel="noopener">Open it in a new tab</a>.</p>`));
  }
  // Where and how big it was last time.
  try {
    const g = JSON.parse(localStorage.getItem('cnt-src-win') || 'null');
    if (g) Object.assign(win.style, { left: `${Math.min(g.x, innerWidth - 120)}px`, top: `${Math.min(Math.max(0, g.y), innerHeight - 60)}px`, width: `${g.w}px`, height: `${g.h}px` });
  } catch {}
  const show = (v) => {
    win.dataset.view = v;
    $$('#srcWinSeg button', win).forEach((x) => x.classList.toggle('active', x.dataset.sv === v));
  };
  show(original && !highlight ? 'orig' : 'text');
  $$('#srcWinSeg button', win).forEach((x) => (x.onclick = () => show(x.dataset.sv)));
  win.querySelector('[data-sw=close]').onclick = closeSourceWindow;
  win.querySelector('[data-sw=max]').onclick = () => win.classList.toggle('max');
  const save = () => {
    if (win.classList.contains('max')) return;
    const r = win.getBoundingClientRect();
    try { localStorage.setItem('cnt-src-win', JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) })); } catch {}
  };
  new ResizeObserver(save).observe(win);
  // Drag by the title bar.
  const head = $('.src-win-head', win);
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a') || win.classList.contains('max')) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const r = win.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    document.body.classList.add('dragging-win');
    const move = (ev) => {
      win.style.left = `${Math.min(Math.max(ev.clientX - dx, 60 - r.width), innerWidth - 60)}px`;
      win.style.top = `${Math.min(Math.max(ev.clientY - dy, 0), innerHeight - 40)}px`;
      win.style.right = 'auto';
      win.style.bottom = 'auto';
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', () => {
      head.removeEventListener('pointermove', move);
      document.body.classList.remove('dragging-win');
      save();
    }, { once: true });
  });
  if (highlight) {
    const needle = highlight.replace(/^\[[^\]\n]+\]\n/, '').trim().slice(0, 160);
    const view = $('.src-text', win);
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    const probe = needle.slice(0, 60);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const i = node.nodeValue.indexOf(probe);
      if (i >= 0) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, Math.min(node.nodeValue.length, i + needle.length));
        const mark = document.createElement('mark');
        range.surroundContents(mark);
        setTimeout(() => mark.scrollIntoView({ block: 'center' }), 50);
        break;
      }
    }
  }
}
export function closeSourceWindow() {
  if (!S.srcWin) return;
  S.srcWin.el.remove();
  try { S.srcWin.stop?.(); } catch {}
  const u = S.srcWin.url;
  S.srcWin = null;
  if (u) URL.revokeObjectURL(u);
}
export async function syncDrive() {
  if (S.syncing) return;
  const course = S.course;
  S.syncing = true;
  renderSources();
  const setProg = (done, total, msg) => {
    const bar = $('#syncProg');
    if (bar && S.course === course) {
      bar.hidden = false;
      bar.firstElementChild.style.width = `${total ? Math.round((done / total) * 100) : 5}%`;
      $('#syncMsg').textContent = msg;
    }
  };
  try {
    setProg(0, 0, 'Listing files…');
    const existing = await store.byCourse('sources', course.id);
    const byDrive = new Map(existing.filter((s) => s.driveId).map((s) => [s.driveId, s]));
    const files = [];
    const skipped = [];
    for (const folder of course.driveFolders || []) {
      setProg(0, 0, `Listing files in ${folder.name}…`);
      for (const f of await drive.listFolderFiles(folder.id, '', 0, new Set(), skipped)) files.push({ ...f, folderId: folder.id, path: `${folder.name}/${f.path}` });
    }
    for (const id of course.driveFiles || []) {
      try {
        const f = await drive.getFile(id);
        files.push({ ...f, folderId: null, path: '' });
      } catch {
        /* no longer shared with you or deleted: keep the last copy */
        const prev = existing.find((s) => s.driveId === id);
        if (prev) files.push({ id, name: prev.name, mimeType: prev.mimeType, modifiedTime: prev.modifiedTime, webViewLink: prev.link, folderId: null, path: '' });
      }
    }
    const todo = files.filter((f) => byDrive.get(f.id)?.modifiedTime !== f.modifiedTime);
    let done = 0;
    let failed = 0;
    const queue = [...todo];
    const worker = async () => {
      while (queue.length) {
        const f = queue.shift();
        setProg(done, todo.length, `Reading ${f.name}… (${done + 1}/${todo.length})`);
        const prev = byDrive.get(f.id);
        const src = {
          id: prev?.id || uid(),
          courseId: course.id,
          name: f.name,
          path: f.path,
          origin: 'drive',
          driveId: f.id,
          folderId: f.folderId,
          mimeType: f.mimeType,
          modifiedTime: f.modifiedTime,
          link: f.webViewLink,
          addedAt: prev?.addedAt || Date.now(),
          updatedAt: Date.now(),
        };
        try {
          src.sections = await drive.fetchSections(f);
          src.error = src.sections.length ? '' : 'No text found (scanned PDF or image-only file?)';
        } catch (e) {
          failed++;
          src.sections = prev?.sections || [];
          src.error = e.message;
          src.modifiedTime = prev?.modifiedTime || '';
        }
        await store.put('sources', src);
        done++;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // Remove files that were deleted from Drive.
    const live = new Set(files.map((f) => f.id));
    let removed = 0;
    for (const s of existing) {
      if (s.origin === 'drive' && !live.has(s.driveId)) {
        await store.del('sources', s.id);
        removed++;
      }
    }
    course.lastSync = Date.now();
    await store.put('courses', course);
    if (S.course === course) S.sources = await store.byCourse('sources', course.id);
    toast(`Sync done: ${todo.length - failed} updated, ${files.length - todo.length} unchanged${removed ? `, ${removed} removed` : ''}${failed ? `, ${failed} failed (marked with a warning)` : ''}${skipped.length ? `, ${skipped.length} skipped (not text: ${[...new Set(skipped.map((f) => (f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : 'other')))].slice(0, 4).join(', ')})` : ''}.`, { ms: skipped.length ? 9000 : 5000 });
  } catch (e) {
    toast(e.message, { error: true, ms: 7000 });
  } finally {
    S.syncing = false;
    if (S.course === course) renderSources();
  }
}
/** Pick a Drive folder. By default it's linked to the course; `onPick(folder)` uses it for something else. */
export async function folderPicker(opts = {}) {
  const pick = typeof opts?.onPick === 'function' ? opts.onPick : linkFolder;
  const act = opts?.action || 'Link this folder';
  try {
    if (!drive.isConnected()) await drive.connect();
  } catch (e) {
    return toast(e.message, { error: true, ms: 7000 });
  }
  const crumbs = [{ id: 'root', name: 'My Drive' }];
  openModal(`<h2>${esc(opts?.title || 'Link a Google Drive folder')} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="row"><input type="search" id="folderSearch" placeholder="Search folders by name, or paste a folder link" style="flex:1" /><button id="folderGo">Search</button></div>
    <div class="row"><button class="link" data-root="root">My Drive</button> · <button class="link" data-root="shared">Shared with me</button></div>
    <div class="crumbs" id="crumbs"></div>
    <div class="folder-list" id="folderList"><div class="muted">Loading…</div></div>
    <div class="modal-foot"><button data-close>Cancel</button><button class="primary" id="linkHere">${esc(act)}</button></div>`);
  const list = $('#folderList');
  const show = async (folders, files = []) => {
    list.innerHTML = folders.length || files.length ? '' : '<div class="muted">This folder is empty.</div>';
    for (const f of folders) {
      const row = h(`<div>${icon('folder', 15)} <span>${esc(f.name)}</span><button class="open link">${opts?.action ? 'Use' : 'Link'}</button></div>`);
      row.onclick = (e) => {
        if (e.target.closest('.open')) return pick(f);
        crumbs.push({ id: f.id, name: f.name });
        load();
      };
      list.appendChild(row);
    }
    const readable = files.filter(drive.isUsable);
    for (const f of readable.slice(0, 50)) list.appendChild(h(`<div class="file-row">${icon('file', 14)} <span>${esc(f.name)}</span></div>`));
    if (readable.length > 50) list.appendChild(h(`<div class="file-row muted">…and ${readable.length - 50} more</div>`));
    const n = readable.length;
    $('#linkHere').textContent = ['root', 'shared'].includes(crumbs[crumbs.length - 1].id) || crumbs[0].name.startsWith('Search') ? act : `${act}${n ? ` (${n} file${n === 1 ? '' : 's'} here${folders.length ? ' + sub-folders' : ''})` : ''}`;
  };
  const renderCrumbs = () => {
    $('#crumbs').innerHTML = crumbs.map((c, i) => `<button data-i="${i}">${esc(c.name)}</button>`).join(' › ');
    $$('#crumbs button').forEach((b) => (b.onclick = () => {
      crumbs.splice(Number(b.dataset.i) + 1);
      load();
    }));
    $('#linkHere').disabled = ['root', 'shared'].includes(crumbs[crumbs.length - 1].id);
  };
  const load = async () => {
    renderCrumbs();
    list.innerHTML = '<div class="muted">Loading…</div>';
    try {
      const id = crumbs[crumbs.length - 1].id;
      if (['root', 'shared'].includes(id)) show(await drive.listFolders(id));
      else {
        const all = await drive.listChildren(id);
        show(all.filter((f) => f.mimeType === 'application/vnd.google-apps.folder'), all.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder'));
      }
    } catch (e) {
      list.innerHTML = `<div class="danger">${esc(e.message)}</div>`;
    }
  };
  const search = async () => {
    const q = $('#folderSearch').value.trim();
    if (!q) return;
    const id = drive.parseFolderId(q);
    try {
      if (id && /drive\.google|^[\w-]{20,}$/.test(q)) {
        const f = await drive.getFile(id);
        return pick(f);
      }
      crumbs.splice(1);
      crumbs[0] = { id: 'root', name: `Search: ${q}` };
      renderCrumbs();
      show(await drive.searchFolders(q));
    } catch (e) {
      list.innerHTML = `<div class="danger">${esc(e.message)}</div>`;
    }
  };
  $('#folderGo').onclick = search;
  $('#folderSearch').onkeydown = (e) => e.key === 'Enter' && search();
  $$('[data-root]', els.modalBody).forEach((b) => (b.onclick = () => {
    crumbs.splice(0, crumbs.length, { id: b.dataset.root, name: b.textContent });
    load();
  }));
  $('#linkHere').onclick = () => pick(crumbs[crumbs.length - 1]);
  load();
}
export async function linkFolder(f) {
  S.course.driveFolders ||= [];
  if (!S.course.driveFolders.some((x) => x.id === f.id)) S.course.driveFolders.push({ id: f.id, name: f.name });
  await store.put('courses', S.course);
  closeModal();
  renderSources();
  syncDrive();
}
export async function saveToDrive({ quiet = false } = {}) {
  const n = S.note;
  if (!n) return;
  try {
    if (!drive.isConnected()) {
      if (quiet) return;
      await drive.connect();
    }
    await saveNow();
    const args = { title: `${n.date || ''} ${n.title}`.trim(), markdown: fullMarkdown(n), courseName: S.course.name, fileId: n.driveFileId };
    let r;
    try {
      r = await drive.saveNoteToDrive(args);
    } catch (e) {
      if (!args.fileId || !/not found|404/i.test(e.message)) throw e;
      r = await drive.saveNoteToDrive({ ...args, fileId: null }); // the Drive copy was deleted: create a new one
    }
    n.driveFileId = r.id;
    n.driveLink = r.webViewLink;
    await persistNote();
    if (!quiet) toast('Saved to Google Drive → Class Notes/' + S.course.name);
  } catch (e) {
    if (!quiet) toast(e.message, { error: true, ms: 6000 });
    else console.warn('Drive autosave failed', e);
  }
}
