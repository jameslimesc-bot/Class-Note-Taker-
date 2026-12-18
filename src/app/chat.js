// The assistant chat and citation popups.
import { store, uid } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { icon } from '../icons.js';
import { renderMarkdown, plainWithCites, esc } from '../render.js';
import { ask, webState } from '../ai.js';
import * as drive from '../drive.js';
import { logEvent } from '../diag.js';
import { $, $$, S, editor, els, h } from '../main.js';
import { toast } from './util.js';
import { elapsed, persistNote, saveNow } from './lectures.js';
import { jumpToTranscript, micOn } from './transcript.js';
import { fmtClock } from './util.js';
import { linkFolder, renderSources, viewSource } from './sources.js';
import { cardEditor } from './flashcards.js';
import { askMode } from './dialogs.js';
import { sketchImage } from './drawing.js';
import { switchTab } from './panels.js';
import { hubForChat, toolStatus } from '../hub/tools-ui.js';

export function renderChat() {
  const thread = S.note?.chat || [];
  els.chat.innerHTML = '';
  if (!thread.length) {
    const noKey = !getSettings().anthropicKey;
    els.chat.innerHTML = `<div class="chat-empty">
      <h3>Ask anything about ${esc(S.course?.name || 'your course')}</h3>
      ${noKey ? '<p><b>First:</b> add your Anthropic API key in <button class="link" data-open-settings>Settings</button>.</p>' : ''}
      <p class="muted">Answers cite your course sources. <kbd>Ctrl K</kbd> jumps here from your notes (with any selected text); <kbd>Ctrl E</kbd> explains the line you're on; <kbd>Ctrl Shift U</kbd> catches you up on the last few minutes.</p></div>`;
    return;
  }
  for (const m of thread) els.chat.appendChild(messageEl(m));
  els.chat.scrollTop = els.chat.scrollHeight;
}
export function messageEl(m) {
  if (m.role === 'user') {
    const el = h(`<div class="msg user">${m.selection ? `<span class="sel">“${esc(m.selection.slice(0, 140))}”</span>` : ''}${esc(m.display)}${m.clock ? `<button class="q-time" title="Asked at ${esc(m.clock)} in the lecture: show the transcript and play the recording from just before">${icon('play', 10)} ${esc(m.clock)}</button>` : ''}</div>`);
    const t = $('.q-time', el);
    if (t) t.onclick = () => jumpToTranscript({ at: (m.at || Date.now()) - 20000, clock: m.clock });
    return el;
  }
  if (m.role === 'error') return h(`<div class="msg error">${esc(m.display)}</div>`);
  const el = h(`<div class="msg assistant"><div class="md body"></div><div class="actions">
      <button data-a="insert" title="Insert into notes at the cursor">Insert in notes</button>
      <button data-a="copy">Copy</button>
      <button data-a="card" title="Turn into a flashcard">Flashcard</button>
      <button data-a="deeper" title="Ask again in depth">Go deeper</button>
    </div></div>`);
  $('.body', el).innerHTML = renderMarkdown(m.display, { cites: m.cites });
  bindCites(el, m.cites);
  if (m.outcome) $('.body', el).insertAdjacentHTML('afterend', `<div class="ai-confirm decided"><div class="ac-head">${icon('check', 14)} ${esc(m.outcome)}</div></div>`);
  el.querySelector('.actions').onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    const thread = S.note.chat;
    const q = thread[thread.indexOf(m) - 1]?.display || '';
    const plain = plainWithCites(m.display, m.cites);
    if (a === 'insert') {
      editor.insertBlock(`> **${q.replace(/\n/g, ' ')}**\n` + plain.split('\n').map((l) => `> ${l}`).join('\n'));
      toast('Inserted into notes');
    } else if (a === 'copy') {
      navigator.clipboard.writeText(plain).then(() => toast('Copied'));
    } else if (a === 'card') {
      cardEditor([{ front: q, back: plain.slice(0, 600) }]);
    } else if (a === 'deeper') {
      sendQuestion(q, { style: 'deep', selection: thread[thread.indexOf(m) - 1]?.selection });
    }
  };
  return el;
}
export function bindCites(root, cites = []) {
  $$('.cite', root).forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const c = cites.find((x) => x.n === Number(b.dataset.cite));
      if (c) showCite(c, b);
    };
  });
}
export function showCite(c, anchor) {
  const pop = els.citePop;
  // Dialogs sit in the browser's top layer, so the popup must live inside the dialog to show above it.
  const host = els.modal.open ? els.modal : document.body;
  if (pop.parentElement !== host) host.appendChild(pop);
  if (c.web) {
    pop.innerHTML = `<div class="src">${icon('globe', 14)} ${esc(c.name || 'Web page')}</div><div class="where">${esc(c.where || '')} · from the web, not your course material</div>
      ${c.quote ? `<blockquote>${esc(c.quote.slice(0, 900))}</blockquote>` : ''}<div class="row"><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Open page ↗</a></div>`;
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = Math.min(380, window.innerWidth - 20);
    pop.style.left = `${Math.max(10, Math.min(r.left - w / 2, window.innerWidth - w - 10))}px`;
    pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 260)}px`;
    return;
  }
  const src = S.sources.find((s) => s.id === c.sourceId);
  const quote = (c.quote || '').replace(/^\[[^\]\n]+\]\n/, '').trim();
  pop.innerHTML = `<div class="src">${esc(c.name || 'Source')}</div>
    <div class="where">${esc(c.where || '')}</div>
    ${quote ? `<blockquote>${esc(quote.slice(0, 900))}${quote.length > 900 ? '…' : ''}</blockquote>` : ''}
    <div class="row">${src ? '<button data-open>Open source</button>' : c.driveId ? '<span class="muted">From your Google Drive</span>' : '<span class="muted">Source no longer in this course.</span>'}
    ${src?.link || c.link ? `<a href="${esc(src?.link || c.link)}" target="_blank" rel="noopener">Open in Drive ↗</a>` : ''}
    ${!src && c.driveId ? `<button data-adddrive>Add to course sources</button>` : ''}</div>`;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 20);
  pop.style.left = `${Math.max(10, Math.min(r.left - w / 2, window.innerWidth - w - 10))}px`;
  pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 260)}px`;
  const open = $('[data-open]', pop);
  if (open) open.onclick = () => viewSource(src, quote);
  const add = $('[data-adddrive]', pop);
  if (add) add.onclick = () => ((pop.hidden = true), addDriveFile(c.driveId));
}
/** The Google Drive tools the assistant may use (only once Drive is set up in Settings). */
export function driveForChat() {
  if (!getSettings().googleClientId) return null;
  return {
    search: async (q) => {
      await driveReady();
      return drive.searchFiles(q);
    },
    read: async (ref) => {
      await driveReady();
      const id = drive.parseFileId(ref);
      if (!id) throw new Error('That is not a Google Drive file id or link.');
      const file = await drive.getFile(id);
      return { file, sections: await drive.fetchSections(file) };
    },
  };
}
/** Drive needs a sign-in now and then; ask once, from a button, since browsers block pop-ups that weren't clicked. */
export async function driveReady() {
  if (drive.isConnected()) return;
  try {
    await drive.connect({ silent: true });
  } catch {
    toast('Sign in to Google Drive so the assistant can read your files.', { ms: 12000, action: { label: 'Sign in', run: () => drive.connect().then(() => toast('Google Drive connected. Ask again.')).catch((e) => toast(e.message, { error: true })) } });
    throw new Error("Google Drive isn't signed in right now. Tell the student to press Sign in on the message at the bottom of the screen, then ask again.");
  }
}
/** Add one Drive file (by id or link) to this course's sources. */
export async function addDriveFile(ref) {
  const course = S.course;
  try {
    await driveReady();
    const id = drive.parseFileId(ref) || drive.parseFolderId(ref);
    if (!id) return toast('Paste a Google Docs, Slides, Sheets or Drive file link.', { error: true });
    const f = await drive.getFile(id);
    if (f.mimeType === 'application/vnd.google-apps.folder') return linkFolder({ id: f.id, name: f.name });
    if (!drive.isUsable(f)) return toast(`${f.name} can't be read as text.`, { error: true });
    toast(`Reading ${f.name} from Drive…`, { ms: 20000 });
    const sections = await drive.fetchSections(f);
    const prev = S.sources.find((s) => s.driveId === f.id);
    const src = { id: prev?.id || uid(), courseId: course.id, name: f.name, path: '', origin: 'drive', driveId: f.id, single: true, mimeType: f.mimeType, modifiedTime: f.modifiedTime, link: f.webViewLink, sections, error: sections.length ? '' : 'No text found', addedAt: prev?.addedAt || Date.now(), updatedAt: Date.now() };
    await store.put('sources', src);
    course.driveFiles = [...new Set([...(course.driveFiles || []), f.id])];
    await store.put('courses', course);
    if (S.course === course) S.sources = S.sources.filter((s) => s.id !== src.id).concat(src);
    renderSources();
    toast(`Added ${f.name} to this course's sources`);
  } catch (e) {
    toast(e.message, { error: true, ms: 7000 });
  }
}
export const QUICK = {
  explain: (s) => (s ? `Explain this: "${s}"` : 'Explain what is being discussed right now.'),
  example: (s) => (s ? `Give me a concrete example of: "${s}"` : 'Give me a concrete example of what is being discussed right now.'),
  simpler: (s) => (s ? `Explain this more simply, like I'm new to it: "${s}"` : 'Explain the current topic more simply.'),
  why: (s) => (s ? `Why is this true / why does it matter? "${s}"` : 'Why does the current topic matter?'),
  connect: (s) => (s ? `How does this connect to earlier material in the course? "${s}"` : 'How does the current topic connect to earlier material in the course?'),
};
export function setAskSelection(text) {
  S.askSelection = (text || '').trim().slice(0, 4000);
  const chip = $('#selChip');
  chip.hidden = !S.askSelection;
  $('span', chip).textContent = S.askSelection ? `About: “${S.askSelection.replace(/\s+/g, ' ')}”` : '';
}
export function setStyle(style) {
  setSettings({ answerStyle: style });
  $$('#styleSeg button').forEach((b) => b.classList.toggle('active', b.dataset.style === style));
}
export function setBusy(busy) {
  S.busy = busy;
  els.askSend.innerHTML = icon(busy ? 'stop' : 'send', busy ? 13 : 17);
  els.askSend.title = busy ? 'Stop' : 'Send';
  els.askSend.classList.toggle('stop', busy);
}
export async function sendQuestion(question, { style, selection, sketch: sketchOverride } = {}) {
  question = question.trim();
  if (!question || !S.note) return;
  if (S.busy) return toast('Still answering… press ■ to stop it first.');
  const note = S.note;
  selection = selection ?? S.askSelection;
  setAskSelection('');
  switchTab('ask');
  if (!note.chat.length) els.chat.innerHTML = '';
  // When the lecture is being recorded, remember the moment the question was asked.
  const recording = micOn() && note.transcript.length;
  const clock = recording || note.classResumedAt ? fmtClock(Math.max(0, elapsed())) : '';
  els.chat.appendChild(messageEl({ role: 'user', display: question, selection, clock, at: Date.now() }));
  const live = h(`<div class="msg assistant"><div class="md body"></div><div class="status-line">Reading your sources…</div></div>`);
  els.chat.appendChild(live);
  els.chat.scrollTop = els.chat.scrollHeight;
  setBusy(true);
  S.abort = new AbortController();
  await saveNow();
  let raf;
  // The hub tools: the assistant can look at the calendar, campus events, other lectures and grades,
  // and propose changes the student approves on a card here.
  const hub = hubForChat({
    signal: S.abort.signal,
    place: (card) => {
      live.insertBefore(card, $('.status-line', live));
      els.chat.scrollTop = els.chat.scrollHeight;
    },
  });
  try {
    const res = await ask({
      course: S.course,
      sources: S.sources,
      note: { ...note, content: els.editor.value },
      transcript: note.transcript,
      thread: note.chat.filter((m) => m.role !== 'error'),
      question,
      selection,
      focusIds: note.focusIds,
      style,
      aiMode: askMode(),
      sketch: sketchOverride ?? (getSettings().viewMode === 'draw' ? await sketchImage() : null),
      drive: driveForChat(),
      hub,
      interim: recording ? $('#interim')?.textContent || '' : '',
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const stick = els.chat.scrollHeight - els.chat.scrollTop - els.chat.clientHeight < 60;
          $('.body', live).innerHTML = renderMarkdown(text, { cites });
          $('.body', live).classList.toggle('typing', status !== 'done');
          $('.status-line', live).textContent = toolStatus(status) || { searching: 'Searching the web…', 'searching-drive': 'Searching your Google Drive…', 'reading-drive': 'Reading a file from your Google Drive…' }[status] || (status === 'thinking' && !text ? 'Thinking…' : '');
          bindCites(live, cites);
          if (stick) els.chat.scrollTop = els.chat.scrollHeight;
        });
      },
    });
    cancelAnimationFrame(raf);
    note.chat = note.chat.filter((m) => m.role !== 'error');
    if (res.fresh) {
      // The old thread couldn't be continued: start a new one from this question.
      note.chatArchive = [...(note.chatArchive || []), ...note.chat];
      note.chat = [];
      toast('Started a fresh conversation (the earlier one could not be continued). Your old messages are kept in the note backup.', { ms: 7000 });
    }
    if (clock) res.userMsg.clock = clock;
    if (hub.cards.length) res.assistantMsg.outcome = hub.cards.map((c) => c.textContent.trim()).join(' · ');
    note.chat.push(res.userMsg, res.assistantMsg);
    if (getSettings().webSearch && webState.unavailable && !S.webWarned) {
      S.webWarned = true;
      toast("Web search isn't switched on for your Anthropic account, so this answer was written without it. An admin can turn on web search in the Anthropic Console (organization settings).", { ms: 10000 });
    }
    await persistNote();
    if (S.note === note && res.fresh) renderChat();
    else if (S.note === note) {
      live.replaceWith(messageEl(res.assistantMsg));
      els.chat.scrollTop = els.chat.scrollHeight;
    }
  } catch (e) {
    cancelAnimationFrame(raf);
    live.remove();
    if (!e.aborted) {
      logEvent('chat', e.status || '', e.message);
      els.chat.appendChild(messageEl({ role: 'error', display: e.message }));
      if (note.chat.length) els.chat.appendChild(h(`<div class="msg error-help">If this keeps happening, <button class="link" data-newchat>start a new chat</button>.</div>`));
      $('[data-newchat]', els.chat)?.addEventListener('click', () => $('#newChatBtn').click());
      els.chat.scrollTop = els.chat.scrollHeight;
    } else toast('Stopped');
  } finally {
    setBusy(false);
    S.abort = null;
  }
}
export function focusAsk() {
  if (els.editor.hasFocus && els.editor.selectedText()) setAskSelection(els.editor.selectedText());
  switchTab('ask');
  els.askInput.focus();
}
export function explainHere() {
  const sel = els.editor.selectedText();
  const target = sel || els.editor.currentLine().replace(/^\[[\d:]+\]\s*/, '');
  if (!target.trim()) return toast('Put the cursor on a line (or select text) to explain it.');
  sendQuestion(QUICK.explain(target.trim()), { selection: '' });
  els.editor.focus();
}
