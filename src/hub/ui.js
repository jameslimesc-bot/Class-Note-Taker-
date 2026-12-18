// Small shared pieces for the hub views: meeting-time editors, pickers and list rows.
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { uid } from '../store.js';
import { H, WEEKDAYS, newMeeting, meetingText, fmtTime, relDay, EVENT_KINDS } from './data.js';

export { esc, icon };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const html = (s) => {
  const t = document.createElement('template');
  t.innerHTML = s.trim();
  return t.content.firstElementChild;
};

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

/** Editable list of weekly meeting times. Returns { el, read() }. */
export function meetingsEditor(meetings = [], { labelHint = 'Lecture, Lab, Tutorial…' } = {}) {
  const list = meetings.map((m) => ({ ...m, days: [...(m.days || [])] }));
  const el = html('<div class="meet-ed"></div>');
  const row = (m) => {
    const r = html(`<div class="meet-row" data-id="${m.id}">
      <div class="day-pick">${ORDER.map((d) => `<label title="${WEEKDAYS[d]}"><input type="checkbox" value="${d}" ${m.days.includes(d) ? 'checked' : ''}/><span>${WEEKDAYS[d].slice(0, 2)}</span></label>`).join('')}</div>
      <input type="time" data-f="start" value="${esc(m.start)}" aria-label="Starts" />
      <span class="muted">–</span>
      <input type="time" data-f="end" value="${esc(m.end)}" aria-label="Ends" />
      <input type="text" data-f="place" value="${esc(m.place || '')}" placeholder="Room / place" />
      <input type="text" data-f="label" value="${esc(m.label || '')}" placeholder="${esc(labelHint)}" class="short" />
      <button type="button" class="icon-btn" data-del title="Remove this time">${icon('x', 14)}</button>
    </div>`);
    // The day letters are ambiguous (T, S): show the full name on hover and keep order Mon…Sun.
    $('[data-del]', r).onclick = () => r.remove();
    return r;
  };
  list.forEach((m) => el.append(row(m)));
  const add = html(`<button type="button" class="link add-meet">${icon('plus', 13)} Add a time</button>`);
  add.onclick = () => add.before(row(newMeeting({ days: [] })));
  el.append(add);
  const read = () =>
    $$('.meet-row', el)
      .map((r) => {
        const prev = list.find((m) => m.id === r.dataset.id) || {};
        return {
          ...prev,
          id: r.dataset.id || uid(),
          days: $$('.day-pick input:checked', r).map((i) => Number(i.value)),
          start: $('[data-f=start]', r).value,
          end: $('[data-f=end]', r).value,
          place: $('[data-f=place]', r).value.trim(),
          label: $('[data-f=label]', r).value.trim(),
        };
      })
      .filter((m) => m.days.length && m.start);
  const removed = () => list.filter((m) => !$$('.meet-row', el).some((r) => r.dataset.id === m.id));
  return { el, read, removed };
}

export const courseOptions = (sel = '', { none = 'No course' } = {}) =>
  `<option value="">${esc(none)}</option>${H.courses.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`;

export const dot = (color) => `<span class="hub-dot" style="background:${esc(color || '#8e8e93')}"></span>`;

/** One line for an occurrence in lists (Today, agenda). */
export function occRow(o, { showDay = false } = {}) {
  const time = o.allDay ? (showDay ? relDay(o.start) : 'All day') : `${showDay ? relDay(o.start) + ' · ' : ''}${fmtTime(o.start)}${o.end && o.kind !== 'todo' ? `–${fmtTime(o.end)}` : ''}`;
  const kindIcon = o.kind === 'class' ? 'book' : o.kind === 'activity' ? 'users' : o.kind === 'google' ? 'calendar' : o.kind === 'canvas' ? 'deadlines' : o.kind === 'todo' ? 'checklist' : o.kind === 'registerby' || o.kind === 'feed' ? 'ticket' : EVENT_KINDS[o.kind]?.icon || 'calendar';
  // Lists over several days put the day and time under the title, so long titles keep their room.
  if (showDay)
    return `<div class="occ stacked ${o.kind} ${o.done ? 'done' : ''}" data-key="${esc(o.key)}" tabindex="0">
    <span class="occ-bar" style="background:${esc(o.color || '#8e8e93')}"></span>
    <span class="occ-main"><b>${esc(o.title)}</b><small>${esc(time)}${o.sub ? ` · ${esc(o.sub)}` : ''}${o.place ? ` · ${icon('place', 11)} ${esc(o.place)}` : ''}</small></span>
  </div>`;
  return `<div class="occ ${o.kind} ${o.done ? 'done' : ''}" data-key="${esc(o.key)}" tabindex="0">
    <span class="occ-bar" style="background:${esc(o.color || '#8e8e93')}"></span>
    <span class="occ-time">${esc(time)}</span>
    <span class="occ-main"><b>${esc(o.title)}</b><small>${icon(kindIcon, 12)} ${esc(o.sub || '')}${o.place ? ` · ${icon('place', 11)} ${esc(o.place)}` : ''}</small></span>
  </div>`;
}

export { meetingText };
