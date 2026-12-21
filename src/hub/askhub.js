// "Ask Claude" on Home: the assistant with the whole hub in view (calendar, campus events, notes across
// courses, grades), in a side panel with its own conversation.
import { ask } from '../ai.js';
import { getSettings } from '../settings.js';
import { renderMarkdown, plainWithCites } from '../render.js';
import { logEvent } from '../diag.js';
import { toast } from '../app/util.js';
import { bindCites, driveForChat } from '../app/chat.js';
import { $, esc, icon } from './ui.js';
import { hubForChat, toolStatus } from './tools-ui.js';

const KEY = 'cnt-hub-chat';
const A = { busy: false, abort: null };

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};
const save = (thread) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(thread.slice(-40)));
  } catch {}
};

const EXAMPLES = ["What's on this week, and what's due?", 'Find career or economics events I could go to on Thursday', 'Plan my week', 'Draft a reading response', 'Where in my notes did we cover…'];

export function askOpen() {
  return !$('#hubAsk')?.hidden;
}
export function toggleAsk(open = !askOpen()) {
  const pane = $('#hubAsk');
  if (!pane) return;
  pane.hidden = !open;
  $('#hubAskBtn')?.classList.toggle('active', open);
  if (open) {
    render();
    $('#hubAskInput').focus();
  }
}

function msgEl(m) {
  const el = document.createElement('div');
  if (m.role === 'user') {
    el.className = 'msg user';
    el.textContent = m.display;
    return el;
  }
  if (m.role === 'error') {
    el.className = 'msg error';
    el.textContent = m.display;
    return el;
  }
  el.className = 'msg assistant';
  el.innerHTML = `<div class="md body"></div><div class="actions"><button data-a="copy">Copy</button></div>`;
  el.querySelector('.body').innerHTML = renderMarkdown(m.display, { cites: m.cites });
  bindCites(el, m.cites);
  if (m.outcome) el.insertAdjacentHTML('beforeend', `<div class="ai-confirm decided"><div class="ac-head">${icon('check', 14)} ${esc(m.outcome)}</div></div>`);
  el.querySelector('[data-a=copy]').onclick = () => navigator.clipboard.writeText(plainWithCites(m.display, m.cites)).then(() => toast('Copied'));
  return el;
}

function render() {
  const box = $('#hubChat');
  const thread = load();
  box.innerHTML = '';
  if (!thread.length) {
    box.innerHTML = `<div class="chat-empty"><h3>Ask about your schedule, events, notes or grades</h3>
      ${getSettings().anthropicKey ? '' : '<p><b>First:</b> add your Anthropic API key in <button class="link" data-settings>Settings</button>.</p>'}
      <p class="muted">Claude looks at your calendar, campus events, notes and grades. It asks before adding or hiding anything.</p>
      <div class="ask-examples">${EXAMPLES.map((q) => `<button type="button" data-ex>${esc(q)}</button>`).join('')}</div></div>`;
    box.querySelector('[data-settings]')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('cnt-open-settings', { detail: 'assistant' })));
    box.querySelectorAll('[data-ex]').forEach(
      (b) =>
        (b.onclick = () => {
          const t = b.textContent;
          if (t === 'Plan my week') import('./planner.js').then((m) => m.plannerDialog());
          else if (t === 'Draft a reading response') import('./reading.js').then((m) => m.readingDialog());
          else if (t.endsWith('…')) {
            $('#hubAskInput').value = t.replace('…', ' ');
            $('#hubAskInput').focus();
          } else askHub(t);
        }),
    );
    return;
  }
  for (const m of thread) box.appendChild(msgEl(m));
  box.scrollTop = box.scrollHeight;
}

function setBusy(b) {
  A.busy = b;
  $('#hubAskSend').hidden = b;
  $('#hubAskStop').hidden = !b;
}

/**
 * Ask Claude something. `display` is what the chat shows for a long prepared request; `fresh` starts a new
 * conversation; `onDone(answer)` gets the finished answer text.
 */
export async function askHub(question, { display = '', fresh = false, onDone } = {}) {
  question = (question || '').trim();
  if (!question) return;
  if (A.busy) return toast('Still answering… press ■ to stop it first.');
  if (!askOpen()) toggleAsk(true);
  const box = $('#hubChat');
  if (fresh) save([]);
  let thread = load().filter((m) => m.role !== 'error');
  if (!thread.length) box.innerHTML = '';
  const shown = display || question;
  box.appendChild(msgEl({ role: 'user', display: shown }));
  const live = document.createElement('div');
  live.className = 'msg assistant';
  live.innerHTML = '<div class="md body"></div><div class="status-line">Thinking…</div>';
  box.appendChild(live);
  box.scrollTop = box.scrollHeight;
  setBusy(true);
  A.abort = new AbortController();
  const hub = hubForChat({
    signal: A.abort.signal,
    place: (card) => {
      live.insertBefore(card, live.querySelector('.status-line'));
      box.scrollTop = box.scrollHeight;
    },
  });
  let raf;
  try {
    const res = await ask({
      course: null,
      sources: [],
      note: null,
      transcript: [],
      thread,
      question,
      style: 'quick',
      aiMode: 'open',
      drive: driveForChat(),
      hub,
      home: true,
      signal: A.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
          live.querySelector('.body').innerHTML = renderMarkdown(text, { cites });
          live.querySelector('.body').classList.toggle('typing', status !== 'done');
          live.querySelector('.status-line').textContent =
            toolStatus(status) || { searching: 'Searching the web…', 'searching-drive': 'Searching your Google Drive…', 'reading-drive': 'Reading a file from your Google Drive…' }[status] || (status === 'thinking' && !text ? 'Thinking…' : '');
          bindCites(live, cites);
          if (stick) box.scrollTop = box.scrollHeight;
        });
      },
    });
    cancelAnimationFrame(raf);
    const outcome = hub.cards.map((c) => c.textContent.trim()).join(' · ');
    const userMsg = { role: 'user', display: shown, api: [], at: Date.now() };
    const assistantMsg = { role: 'assistant', display: res.assistantMsg.display, cites: res.assistantMsg.cites, api: [], outcome, at: Date.now() };
    thread = res.fresh ? [] : thread;
    save([...thread, userMsg, assistantMsg]);
    live.replaceWith(msgEl(assistantMsg));
    box.scrollTop = box.scrollHeight;
    try {
      onDone?.(assistantMsg.display, outcome);
    } catch {}
    document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: { type: 'ask-done' } }));
  } catch (e) {
    cancelAnimationFrame(raf);
    live.remove();
    if (e.aborted || A.abort?.signal.aborted) toast('Stopped');
    else {
      logEvent('hub-ask', e.status || '', e.message);
      box.appendChild(msgEl({ role: 'error', display: e.message }));
      box.scrollTop = box.scrollHeight;
    }
  } finally {
    setBusy(false);
    A.abort = null;
  }
}

/** Wire the panel (once). */
export function wireAsk() {
  const form = $('#hubAskForm');
  if (!form || form.dataset.wired) return;
  form.dataset.wired = '1';
  const input = $('#hubAskInput');
  form.onsubmit = (e) => {
    e.preventDefault();
    const q = input.value;
    input.value = '';
    askHub(q);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      toggleAsk(false);
    }
  };
  $('#hubAskStop').onclick = () => A.abort?.abort();
  $('#hubAskBtn').onclick = () => toggleAsk();
  $('#hubAskClose').onclick = () => toggleAsk(false);
  $('#hubAskNew').onclick = () => {
    if (A.busy) return;
    save([]);
    render();
    input.focus();
  };
}

/** A line typed in Today's box that reads like a question goes to Claude instead of becoming an event. */
export const looksLikeQuestion = (t) => /\?\s*$/.test(t) || /^(what|whats|what's|when|where|which|who|how|why|can|could|should|do|does|is|are|find|show|list|plan|help|suggest|tell|give|recommend|any)\b/i.test(t.trim());
