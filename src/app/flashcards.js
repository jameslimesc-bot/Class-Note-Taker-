// Flashcards: making, editing and spaced-repetition review.
import { store, uid } from '../store.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { makeFlashcards } from '../ai.js';
import { hasInk } from '../ink.js';
import { $, $$, S, els } from '../main.js';
import { toast } from './util.js';
import { saveNow } from './lectures.js';
import { closeModal, openModal } from './modal.js';
import { sketchImage } from './drawing.js';

// ---------- Flashcards ----------

export const DAY = 86400000;
export function renderDue() {
  const due = S.cards.filter((c) => c.due <= Date.now()).length;
  $('#dueCount').textContent = due ? String(due) : '';
}
export function schedule(card, grade) {
  // Simplified SM-2. grade: 1 again, 2 hard, 3 good, 4 easy
  card.ease ||= 2.5;
  card.interval ||= 0;
  card.reps ||= 0;
  if (grade === 1) {
    card.reps = 0;
    card.lapses = (card.lapses || 0) + 1;
    card.ease = Math.max(1.3, card.ease - 0.2);
    card.interval = 0;
    card.due = Date.now() + 60000;
  } else {
    if (grade === 2) card.interval = Math.max(1, card.interval * 1.2);
    else if (card.reps === 0) card.interval = grade === 4 ? 4 : 1;
    else if (card.reps === 1) card.interval = grade === 4 ? 6 : 3;
    else card.interval = card.interval * card.ease * (grade === 4 ? 1.3 : 1);
    card.ease = Math.max(1.3, card.ease + (grade === 2 ? -0.15 : grade === 4 ? 0.15 : 0));
    card.reps++;
    card.due = Date.now() + Math.round(card.interval * DAY);
  }
  return card;
}
export async function addCards(list) {
  for (const c of list) {
    const card = { id: uid(), courseId: S.course.id, noteId: S.note?.id, front: c.front.trim(), back: c.back.trim(), due: Date.now(), interval: 0, ease: 2.5, reps: 0, createdAt: Date.now() };
    await store.put('cards', card);
    S.cards.push(card);
  }
  renderDue();
}
export function cardEditor(list, { title = 'New flashcards' } = {}) {
  openModal(`<h2>${esc(title)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p class="hint">Edit anything before adding. Untick cards you don't want. Markdown and $math$ work.</p>
    <div class="fc-list" id="fcNew">${list
      .map(
        (c, i) => `<div class="fc-row"><input type="checkbox" checked data-i="${i}" /><textarea data-f="front">${esc(c.front)}</textarea><textarea data-f="back">${esc(c.back)}</textarea><span></span></div>`,
      )
      .join('')}</div>
    <div class="modal-foot"><button data-close>Cancel</button><button class="primary" id="fcAdd">Add cards</button></div>`);
  $('#fcAdd').onclick = async () => {
    const picked = $$('#fcNew .fc-row')
      .filter((r) => $('input', r).checked)
      .map((r) => ({ front: $('[data-f=front]', r).value, back: $('[data-f=back]', r).value }))
      .filter((c) => c.front.trim() && c.back.trim());
    await addCards(picked);
    closeModal();
    toast(`Added ${picked.length} card${picked.length === 1 ? '' : 's'} · 🃏 Flashcards to review`);
  };
}
export async function generateCards() {
  if (!els.editor.value.trim() && !S.note?.aiNotes?.trim() && !hasInk(S.note?.ink)) return toast('Write some notes first.');
  const btn = $('#genCardsBtn');
  btn.disabled = true;
  btn.textContent = '🃏 Making flashcards…';
  try {
    await saveNow();
    const cards = await makeFlashcards({ course: S.course, sources: S.sources, note: S.note, focusIds: S.note.focusIds, sketch: await sketchImage() });
    if (!cards.length) toast('No flashcards suggested for these notes.');
    else cardEditor(cards, { title: `${cards.length} suggested flashcards` });
  } catch (e) {
    toast(e.message, { error: true, ms: 6000 });
  } finally {
    btn.disabled = false;
    btn.textContent = '🃏 Make flashcards from this lecture';
  }
}
export function extractDefCards() {
  const re = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[\d:]+\]\s*)?(?:[⭐❓📌]\s*)?(.+?)\s+::\s+(.+)$/gmu;
  const have = new Set(S.cards.map((c) => c.front.toLowerCase()));
  const list = [];
  for (const m of `${els.editor.value}\n${S.note?.aiNotes || ''}`.matchAll(re)) {
    const front = m[1].replace(/\*\*/g, '').trim();
    if (!have.has(front.toLowerCase())) list.push({ front, back: m[2].trim() });
  }
  if (!list.length) return toast('No new "term :: definition" lines found. Write one like:  mitosis :: cell division into two identical cells');
  cardEditor(list, { title: `${list.length} cards from your notes` });
}
export function flashcardsDialog() {
  const due = S.cards.filter((c) => c.due <= Date.now()).sort((a, b) => a.due - b.due);
  openModal(
    `<h2>Flashcards · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="row"><b>${due.length}</b> due · ${S.cards.length} total
       <span class="grow"></span>
       <button class="primary" id="fcStart" ${due.length ? '' : 'disabled'}>Review ${due.length ? due.length : ''} due</button>
       <button id="fcAll" ${S.cards.length ? '' : 'disabled'}>Cram all</button>
       <button id="fcNewBtn">＋ New card</button></div>
     <div id="fcBody"></div>`,
    { wide: true },
  );
  const body = $('#fcBody');
  const listView = () => {
    body.innerHTML = S.cards.length
      ? `<input type="search" id="fcFilter" placeholder="Filter cards…" style="width:100%" />
         <div class="fc-list">${S.cards
           .slice()
           .sort((a, b) => b.createdAt - a.createdAt)
           .map(
             (c) => `<div class="fc-row" data-id="${c.id}"><span class="muted" style="font-size:11px">${c.due <= Date.now() ? 'due' : 'in ' + Math.max(1, Math.round((c.due - Date.now()) / DAY)) + 'd'}</span><div class="md">${renderMarkdown(c.front)}</div><div class="md">${renderMarkdown(c.back)}</div><button class="icon-btn" data-del="${c.id}">🗑️</button></div>`,
           )
           .join('')}</div>`
      : '<p class="hint">No cards yet. In Assistant → Study tools, make cards from a lecture, or write lines like <code>term :: definition</code> in your notes.</p>';
    $('#fcFilter')?.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      $$('.fc-row', body).forEach((r) => (r.hidden = q && !r.textContent.toLowerCase().includes(q)));
    });
    $$('[data-del]', body).forEach(
      (b) =>
        (b.onclick = async () => {
          await store.del('cards', b.dataset.del);
          S.cards = S.cards.filter((c) => c.id !== b.dataset.del);
          renderDue();
          b.closest('.fc-row').remove();
        }),
    );
  };
  listView();
  $('#fcStart').onclick = () => reviewSession(due);
  $('#fcAll').onclick = () => reviewSession([...S.cards].sort(() => Math.random() - 0.5), { cram: true });
  $('#fcNewBtn').onclick = () => cardEditor([{ front: '', back: '' }], { title: 'New flashcard' });
}
export function reviewSession(queue, { cram = false } = {}) {
  queue = queue.slice(0, 100);
  let i = 0;
  let flipped = false;
  let reviewed = 0;
  const body = $('#fcBody');
  const show = () => {
    if (!els.modal.open || !body.isConnected || !$('#fcBody')) return; // dialog was closed mid-review
    if (i >= queue.length) {
      body.innerHTML = `<div class="fc-stage"><h3>Done. ${reviewed} card${reviewed === 1 ? '' : 's'} reviewed.</h3><button data-close class="primary">Close</button></div>`;
      $('[data-close]', body).onclick = closeModal;
      renderDue();
      return;
    }
    const c = queue[i];
    body.innerHTML = `<div class="fc-stage">
      <div class="muted">${i + 1} / ${queue.length}${cram ? ' · cram (no scheduling)' : ''}</div>
      <div class="fc-card" id="fcCard"><div class="md">${renderMarkdown(c.front)}</div>${flipped ? `<div class="back md">${renderMarkdown(c.back)}</div>` : '<div class="muted" style="font-size:13px;margin-top:14px">Space / click to show answer</div>'}</div>
      ${flipped ? `<div class="fc-rate"><button data-g="1">1 · Again</button><button data-g="2">2 · Hard</button><button data-g="3" class="primary">3 · Good</button><button data-g="4">4 · Easy</button></div>` : ''}
    </div>`;
    $('#fcCard').onclick = () => {
      flipped = true;
      show();
    };
    $$('[data-g]', body).forEach((b) => (b.onclick = () => rate(Number(b.dataset.g))));
  };
  const rate = async (g) => {
    const c = queue[i];
    if (!cram) {
      schedule(c, g);
      await store.put('cards', c);
      if (g === 1) queue.push(c);
    }
    reviewed++;
    i++;
    flipped = false;
    show();
  };
  S.reviewKeyHandler = (e) => {
    if (!els.modal.open) return;
    if (e.key === ' ' && !flipped) {
      e.preventDefault();
      flipped = true;
      show();
    } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) rate(Number(e.key));
  };
  document.addEventListener('keydown', S.reviewKeyHandler);
  show();
}
