// Deadlines and to-dos gathered from 📌 lines and checkboxes.
import { store } from '../store.js';
import { icon } from '../icons.js';
import { renderMarkdown, esc } from '../render.js';
import { $, $$, S, els } from '../main.js';
import { openNote } from './lectures.js';
import { closeModal, openModal } from './modal.js';

// ---------- Deadlines & to-dos (📌 lines and unchecked boxes across lectures) ----------

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function parseDue(text, baseDate) {
  const base = baseDate ? new Date(`${baseDate}T12:00:00`) : new Date();
  const t = text.toLowerCase();
  let m = /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const fix = (d) => {
    // A date without a year that is far in the past probably means next year.
    if (d < new Date(base.getTime() - 60 * 86400000)) d.setFullYear(d.getFullYear() + 1);
    return d;
  };
  m = new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  if (m) return fix(new Date(base.getFullYear(), MONTHS.indexOf(m[1]), Number(m[2])));
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}`).exec(t);
  if (m) return fix(new Date(base.getFullYear(), MONTHS.indexOf(m[2]), Number(m[1])));
  m = /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/.exec(t);
  if (m) {
    const us = /^en-us/i.test(navigator.language);
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [mo, d] = us ? [a, b] : [b, a];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : base.getFullYear();
      return m[3] ? new Date(y, mo - 1, d) : fix(new Date(y, mo - 1, d));
    }
  }
  if (/\btomorrow\b/.test(t)) return new Date(base.getTime() + 86400000);
  if (/\btoday|tonight\b/.test(t)) return base;
  m = /\b(next\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/.exec(t);
  if (m) {
    let diff = (DAYS.indexOf(m[2]) - base.getDay() + 7) % 7 || 7;
    if (m[1]) diff += diff < 7 ? 7 : 0;
    return new Date(base.getTime() + diff * 86400000);
  }
  return null;
}
export function collectTodos() {
  const done = new Set(S.course?.doneTodos || []);
  const items = [];
  for (const n of S.notes) {
    const content = n.id === S.note?.id ? els.editor.value : n.content;
    for (const line of content.split('\n')) {
      const pin = line.includes('📌');
      const box = /^\s*[-*+]\s+\[ \]\s+\S/.test(line);
      if (!pin && !box) continue;
      const text = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\[[\d:]+\]\s*/, '').trim();
      if (!text || text === '📌') continue;
      const key = `${n.id}:${text}`;
      const date = parseDue(text, n.date);
      items.push({ key, text, note: n, date, done: done.has(key), box });
    }
  }
  return items;
}
export function renderTodoCount() {
  if (!S.course) return;
  const soon = Date.now() + 7 * 86400000;
  const n = collectTodos().filter((t) => !t.done && t.date && t.date.getTime() < soon).length;
  const el = $('#todoCount');
  if (!el) return;
  el.textContent = n ? String(n) : '';
  el.title = n ? `${n} due within a week (or overdue)` : '';
}
export function deadlinesDialog() {
  if (!S.course) return;
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const render = () => {
    const items = collectTodos().sort((a, b) => Number(a.done) - Number(b.done) || (a.date ? a.date.getTime() : Infinity) - (b.date ? b.date.getTime() : Infinity));
    const startOfToday = new Date(new Date().toDateString()).getTime();
    const rel = (d) => {
      const days = Math.round((d.getTime() - startOfToday) / 86400000);
      if (days < 0) return `<span class="due over">overdue ${-days}d</span>`;
      if (days === 0) return '<span class="due soon">today</span>';
      if (days === 1) return '<span class="due soon">tomorrow</span>';
      return `<span class="due ${days <= 7 ? 'soon' : ''}">${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${days}d</span>`;
    };
    $('#todoList').innerHTML = items.length
      ? items
          .map((t, i) => {
            const cal = t.date
              ? `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${S.course.name}: ${t.text.replace(/📌/g, '').trim()}`.slice(0, 200))}&dates=${ymd(t.date)}/${ymd(new Date(t.date.getTime() + 86400000))}&details=${encodeURIComponent(`From lecture "${t.note.title}" (${t.note.date || ''}) in Class Notes.`)}`
              : '';
            return `<div class="todo ${t.done ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${t.done ? 'checked' : ''} /><span class="md txt">${renderMarkdown(t.text).replace(/^<p>|<\/p>\s*$/g, '')}</span>${t.date ? rel(t.date) : ''}<button class="link" data-go="${t.note.id}" title="Open lecture">${esc(t.note.title)}</button>${cal ? `<a href="${cal}" target="_blank" rel="noopener" title="Add to Google Calendar">${icon('deadlines', 15)}</a>` : ''}</div>`;
          })
          .join('')
      : '<p class="hint">Nothing yet. In your notes, press <kbd>Alt A</kbd> to mark a line 📌 (e.g. "📌 Problem set 3 due Mar 14"), or add a checkbox <code>- [ ] read chapter 4</code>. They show up here, with dates detected automatically.</p>';
    $$('#todoList [data-i]').forEach(
      (cb) =>
        (cb.onchange = async () => {
          const t = items[Number(cb.dataset.i)];
          const done = new Set(S.course.doneTodos || []);
          if (cb.checked) done.add(t.key);
          else done.delete(t.key);
          S.course.doneTodos = [...done];
          await store.put('courses', S.course);
          renderTodoCount();
          render();
        }),
    );
    $$('#todoList [data-go]').forEach(
      (b) =>
        (b.onclick = () => {
          closeModal();
          openNote(b.dataset.go);
        }),
    );
  };
  openModal(`<h2>Deadlines · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p class="hint">Collected from 📌 lines and unchecked <code>- [ ]</code> boxes in all lectures. Tick to mark done; the calendar button adds it to Google Calendar.</p>
    <div id="todoList" class="todo-list"></div>`);
  render();
}
