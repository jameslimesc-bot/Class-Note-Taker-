// Reading-response drafter: pick a reading (Google Drive, a file, or one of the course's files) and the
// prompt, and Claude writes a first draft in your voice. The parts that need your own judgment are left
// as "Your turn" questions, and the draft becomes a note in the course for you to rewrite.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { S } from '../main.js';
import * as drive from '../drive.js';
import { draftReadingResponse } from '../ai.js';
import { extractSections } from '../extract.js';
import { H, loadHub, loadNotes, ymd } from './data.js';
import { $, $$, esc, icon, courseOptions } from './ui.js';

const prefs = () => ({ words: 500, lectures: true, voice: '', prompts: {}, ...(getSettings().readingDrafter || {}) });
const savePrefs = (patch) => setSettings({ readingDrafter: { ...prefs(), ...patch } });
const wordCount = (s) => (String(s || '').match(/\S+/g) || []).length;
const sectionsText = (secs) => secs.map((s) => (s.label ? `[${s.label}]\n${s.text}` : s.text)).join('\n\n');
const base64 = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** The course's lectures, newest first, as compact text for context. */
export function lectureDigest(courseId, budget = 40000) {
  const notes = (H.notes || []).filter((n) => n.courseId === courseId && !n.deleted).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  let out = '';
  for (const n of notes) {
    const body = (n.aiNotes || '').trim() || (n.content || '').trim();
    if (!body) continue;
    const piece = `### ${n.title || 'Lecture'}${n.date ? ` (${n.date})` : ''}\n${body.slice(0, 2500)}\n\n`;
    if (out.length + piece.length > budget) break;
    out += piece;
  }
  return out.trim();
}

/** [[YOUR TURN: …]] markers → bold inline prompts that stand out in the editor. */
export function markTurns(draft) {
  return String(draft || '').replace(/\[\[\s*YOUR TURN:\s*([^\]]+?)\s*\]\]/gi, (_, q) => `**🤔 Your turn: ${q.trim()}**`);
}

/** The note's Markdown: the draft, then the questions, quotes and fit with the prompt. */
export function draftMarkdown(r, readingName) {
  const parts = [`> ✍️ First draft by Claude from *${readingName}*. Rewrite it in your own words before you hand anything in; the 🤔 parts are for you to answer.`, '', markTurns(r.draft).trim()];
  if (r.your_turn?.length) parts.push('', '---', '', '## 🤔 Your turn', ...r.your_turn.map((t, i) => `${i + 1}. **${t.question}**${t.why ? ` ${t.why}` : ''}`));
  if (r.quotes?.length) parts.push('', '## Quotes to check', ...r.quotes.map((q) => `- "${q.quote}"${q.page ? ` (p. ${String(q.page).replace(/^p\.?\s*/i, '')})` : ''}${q.use ? `: ${q.use}` : ''}`));
  if (r.fit) parts.push('', '## Against the prompt', r.fit);
  return parts.join('\n');
}

let ctl = null;

/** Open the drafter, optionally for one course. */
export async function readingDialog(courseId = S.course?.id) {
  if (!H.loaded) await loadHub();
  if (!H.courses.length) return toast('Add a course first (sidebar → New course).', { error: true });
  const p = prefs();
  let reading = null; // { name, kind: 'drive'|'file'|'source', file|blob|id }
  openModal(
    `<h2>${icon('book', 18)} Draft a reading response <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="rd-dlg" id="rdForm">
      <p class="muted small">Claude reads it and writes a first draft in your voice. Where the response needs your own view, it leaves a <b>🤔 Your turn</b> question instead of deciding for you. The draft opens as a note in the course.</p>
      <label>Course <select id="rdCourse">${courseOptions(courseId || '', { none: 'Choose a course' })}</select></label>
      <fieldset class="rd-reading"><legend>The reading</legend>
        <div class="rd-chosen" id="rdChosen" hidden></div>
        <div id="rdPick">
          <div class="row"><input type="search" id="rdDrive" placeholder="Search Google Drive, or paste a Drive link" /><button type="button" id="rdDriveGo">Search</button></div>
          <div class="rd-results" id="rdResults"></div>
          <div class="row small"><label class="btn">${icon('file', 13)} Choose a file<input type="file" id="rdFile" accept=".pdf,.docx,.txt,.md,.html,.htm,.rtf,.pptx" hidden /></label>
          <span id="rdSrcBox" hidden><span class="muted">or this course's</span> <select id="rdSrc"></select> <button type="button" id="rdSrcGo">Use</button></span></div>
        </div>
      </fieldset>
      <label><span>The prompt <small class="muted">(optional, remembered for this course)</small></span><textarea id="rdPrompt" rows="3" placeholder="Paste the assignment prompt, e.g. “Summarize the author's argument and evaluate one of its assumptions.”"></textarea></label>
      <div class="rd-row">
        <label>Words <input type="number" id="rdWords" min="100" max="3000" step="50" value="${p.words}" /></label>
        <label class="check"><input type="checkbox" id="rdLect" ${p.lectures ? 'checked' : ''} /> Connect it to my lectures</label>
      </div>
      <label><span>Your angle <small class="muted">(optional)</small></span><input id="rdAngle" placeholder="What you want to argue or focus on" /></label>
      <details class="rd-voice"><summary>Your writing style <span class="muted small" id="rdVoiceInfo"></span></summary>
        <p class="muted small">Paste one or two things you've written (a past response or essay). Claude matches the style, not the content. Saved on this device.</p>
        <textarea id="rdVoice" rows="6" placeholder="Paste your own writing here">${esc(p.voice)}</textarea>
        <div class="row small"><input type="search" id="rdVoiceDrive" placeholder="Or add a Google Doc of yours: search or paste a link" /><button type="button" id="rdVoiceGo">Add</button></div>
        <div class="rd-results" id="rdVoiceResults"></div>
      </details>
      <div id="rdOut"></div>
    </form>
    <div class="modal-foot" id="rdFoot"></div>`,
    { wide: true },
  );
  const course = () => H.courses.find((c) => c.id === $('#rdCourse').value);
  const voiceInfo = () => {
    const n = wordCount($('#rdVoice').value);
    $('#rdVoiceInfo').textContent = n ? `· ${n} words of your writing` : '· none yet, so a plain student voice';
  };
  const foot = () => {
    $('#rdFoot').innerHTML = `<span class="muted small">Uses your Anthropic key, one request.</span><span class="grow"></span><button type="button" data-close>Cancel</button><button type="button" class="primary" id="rdGo" ${reading && course() ? '' : 'disabled'}>${reading ? (course() ? 'Write the draft' : 'Choose the course') : 'Choose the reading'}</button>`;
    $('#rdFoot [data-close]').onclick = () => closeModal();
    $('#rdGo').onclick = go;
  };
  const choose = (r) => {
    reading = r;
    $('#rdPick').hidden = !!r;
    $('#rdChosen').hidden = !r;
    if (r) {
      $('#rdChosen').innerHTML = `${icon('file', 14)} <b>${esc(r.name)}</b> <span class="muted small">${r.kind === 'drive' ? 'Google Drive' : r.kind === 'file' ? 'from this device' : 'course file'}</span> <button type="button" class="link small" id="rdChange">change</button>`;
      $('#rdChange').onclick = () => choose(null);
    }
    foot();
  };
  const fillCourse = async () => {
    const c = course();
    $('#rdPrompt').value = (c && prefs().prompts[c.id]) || '';
    const list = c ? (await store.byCourse('sources', c.id)).filter((s) => s.sections?.length) : [];
    list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || a.name.localeCompare(b.name));
    $('#rdSrcBox').hidden = !list.length;
    $('#rdSrc').innerHTML = list.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    foot();
  };
  $('#rdCourse').onchange = fillCourse;
  fillCourse();
  voiceInfo();
  $('#rdVoice').oninput = voiceInfo;
  $('#rdForm').onsubmit = (e) => e.preventDefault();

  // Drive search, used for the reading and for writing samples.
  const driveSearch = async (input, results, onPick) => {
    const q = input.value.trim();
    if (!q) return;
    results.innerHTML = '<div class="muted small">Searching…</div>';
    try {
      if (!drive.isConnected()) await drive.connect();
      const id = drive.parseFileId(q);
      if (id && /drive\.google|docs\.google|^[\w-]{25,}$/.test(q)) {
        results.innerHTML = '';
        return onPick(await drive.getFile(id));
      }
      const files = await drive.searchFiles(q, 10);
      results.innerHTML = files.length
        ? files.map((f, i) => `<button type="button" class="rd-hit" data-i="${i}">${icon('file', 13)} <span>${esc(f.name)}</span>${f.modifiedTime ? `<small class="muted">${esc(new Date(f.modifiedTime).toLocaleDateString())}</small>` : ''}</button>`).join('')
        : '<div class="muted small">Nothing found. Try another word from the title, or paste the link.</div>';
      $$('.rd-hit', results).forEach((b) => (b.onclick = () => ((results.innerHTML = ''), onPick(files[+b.dataset.i]))));
    } catch (e) {
      results.innerHTML = `<div class="warn small">${icon('warn', 13)} ${esc(e.message)}</div>`;
    }
  };
  const pickReading = (f) => choose({ name: f.name, kind: 'drive', file: f });
  $('#rdDriveGo').onclick = () => driveSearch($('#rdDrive'), $('#rdResults'), pickReading);
  $('#rdDrive').onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), $('#rdDriveGo').click());
  $('#rdFile').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) choose({ name: f.name, kind: 'file', blob: f });
  };
  $('#rdSrcGo').onclick = () => {
    const sel = $('#rdSrc');
    if (sel.value) choose({ name: sel.selectedOptions[0].textContent, kind: 'source', id: sel.value });
  };
  const addVoice = async (f) => {
    try {
      const text = sectionsText(await drive.fetchSections(f)).replace(/^\[[^\]\n]*\]\n/gm, '').trim();
      if (!text) return toast('No text found in that file.', { error: true });
      const box = $('#rdVoice');
      box.value = `${box.value.trim()}${box.value.trim() ? '\n\n' : ''}${text.slice(0, 8000)}`.trim();
      voiceInfo();
      toast(`Added ${wordCount(text.slice(0, 8000))} words from ${f.name}.`);
    } catch (e) {
      toast(e.message, { error: true });
    }
  };
  $('#rdVoiceGo').onclick = () => driveSearch($('#rdVoiceDrive'), $('#rdVoiceResults'), addVoice);
  $('#rdVoiceDrive').onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), $('#rdVoiceGo').click());
  foot();

  /** The reading as { name, text } (page-labelled) or { name, pdf } when it has no text layer. */
  async function load(r) {
    const asPdf = async (blob) => {
      if (blob.size > 25e6) throw new Error('That PDF has no readable text and is over 25 MB. Try a smaller scan.');
      return { name: r.name, pdf: await base64(blob) };
    };
    if (r.kind === 'drive') {
      if (!drive.isConnected()) await drive.connect();
      const text = sectionsText(await drive.fetchSections(r.file));
      if (text.trim().length > 200 || r.file.mimeType !== 'application/pdf') return { name: r.name, text };
      const blob = await drive.downloadFile(r.file.id, 'blob').catch(() => null);
      return blob ? asPdf(blob) : { name: r.name, text };
    }
    if (r.kind === 'file') {
      const text = sectionsText(await extractSections(await r.blob.arrayBuffer(), { name: r.name, mimeType: r.blob.type }));
      if (text.trim().length > 200 || !/\.pdf$/i.test(r.name)) return { name: r.name, text };
      return asPdf(r.blob);
    }
    const src = await store.get('sources', r.id);
    const text = sectionsText(src?.sections || []);
    if (text.trim().length > 200 || !/\.pdf$/i.test(r.name)) return { name: r.name, text };
    const file = await store.get('files', r.id).catch(() => null);
    return file?.blob ? asPdf(file.blob) : { name: r.name, text };
  }

  async function go() {
    const c = course();
    if (!c || !reading) return;
    const assignment = $('#rdPrompt').value.trim();
    const words = Math.min(3000, Math.max(100, Number($('#rdWords').value) || 500));
    const useLect = $('#rdLect').checked;
    const voice = $('#rdVoice').value.trim();
    savePrefs({ words, lectures: useLect, voice, prompts: { ...prefs().prompts, [c.id]: assignment } });
    ctl?.abort();
    ctl = new AbortController();
    const my = ctl;
    const form = $('#rdForm');
    $$('input, select, textarea, button', form).forEach((x) => (x.disabled = true));
    $('#rdOut').innerHTML = `<div class="sy-wait"><span class="spinner"></span> <span id="rdState">Reading ${esc(reading.name)}…</span> <span class="muted small">usually under a minute</span></div>`;
    $('#rdFoot').innerHTML = `<span class="grow"></span><button type="button" id="rdStop">Stop</button>`;
    $('#rdStop').onclick = () => my.abort();
    try {
      const doc = await load(reading);
      if (!doc.pdf && !doc.text.trim()) throw new Error('No text found in that reading.');
      if (my.signal.aborted) throw Object.assign(new Error('Stopped'), { aborted: true });
      let lectures = '';
      if (useLect) {
        if (!H.notes) await loadNotes();
        lectures = lectureDigest(c.id);
      }
      if ($('#rdState')) $('#rdState').textContent = 'Writing the draft…';
      const r = await draftReadingResponse({ course: c, reading: doc, assignment, words, angle: $('#rdAngle').value.trim(), voice, lectures, signal: my.signal });
      if (!r.draft?.trim()) throw new Error('The draft came back empty. Try again.');
      const note = {
        id: uid(),
        courseId: c.id,
        title: `Response: ${(r.title || reading.name.replace(/\.[a-z0-9]+$/i, '')).slice(0, 110)}`,
        date: ymd(new Date()),
        content: draftMarkdown(r, reading.name),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        classElapsed: 0,
        classResumedAt: null,
        transcript: [],
        chat: [],
        focusIds: reading.kind === 'source' ? [reading.id] : [],
        reviews: {},
        history: [],
        liveSummaries: [],
        ink: null,
        aiNotes: '',
        reading: { name: reading.name, fileId: reading.file?.id || '', link: reading.file?.webViewLink || '', draftedAt: Date.now() },
      };
      await store.put('notes', note);
      (H.notes ||= []).push(note);
      if (S.course?.id === c.id) {
        S.notes.unshift(note);
        import('../app/lectures.js').then((m) => (m.sortNotes?.(), m.renderNoteList())).catch(() => {});
      }
      document.dispatchEvent(new CustomEvent('cnt-library-changed'));
      if (my.signal.aborted || !$('#rdOut')) return;
      closeModal();
      const { openLecture } = await import('./hub.js');
      await openLecture(c.id, note.id);
      toast(`Draft ready: about ${wordCount(r.draft)} words, ${r.your_turn?.length || 0} parts for you to answer.`, { ms: 7000 });
    } catch (e) {
      if (!$('#rdOut')) return;
      $$('input, select, textarea, button', form).forEach((x) => (x.disabled = false));
      $('#rdOut').innerHTML = e.aborted || my.signal.aborted ? '' : `<p class="warn small">${icon('warn', 13)} ${esc(e.message)}</p>`;
      foot();
    }
  }
}
