// Calendar: month, week and agenda views of classes, activities, events, deadlines and Google Calendar.
import { getSettings, setSettings } from '../settings.js';
import { occurrences, startOfDay, startOfWeek, addDays, sameDay, fmtTime, fmtDay, ymd, minutes, WEEKDAYS, EVENT_KINDS } from './data.js';
import { $, $$, esc, icon, occRow } from './ui.js';
import { refreshHub } from './hub.js';
import { eventDialog, openOccurrence } from './events.js';
import { fetchRange, enabled as gcalOn } from './gcal.js';
import { feedOccurrences, shownFeeds } from './feeds.js';
import { sourcesDialog } from './discover.js';
import { canvasOn } from './canvas.js';

const cal = { view: getSettings().calView || 'month', anchor: new Date() };
const SHOW_DEFAULT = { class: true, activity: true, google: true, todo: true, canvas: true, feed: false };

function range() {
  if (cal.view === 'month') {
    const first = new Date(cal.anchor.getFullYear(), cal.anchor.getMonth(), 1);
    const from = startOfWeek(first);
    return [from, addDays(from, 42)];
  }
  if (cal.view === 'week') {
    const from = startOfWeek(cal.anchor);
    return [from, addDays(from, 7)];
  }
  const from = startOfDay(cal.anchor);
  return [from, addDays(from, 30)];
}

function step(n) {
  const a = cal.anchor;
  cal.anchor = cal.view === 'month' ? new Date(a.getFullYear(), a.getMonth() + n, 1) : addDays(a, n * (cal.view === 'week' ? 7 : 30));
}

export function renderCalendar(box) {
  const show = { ...SHOW_DEFAULT, ...(getSettings().calShow || {}) };
  const [from, to] = range();
  const occ = [...occurrences(from, to), ...(show.feed ? feedOccurrences(from, to) : [])].sort((a, b) => a.start - b.start).filter((o) => show[o.kind] !== false && !(o.kind === 'class' && cal.view === 'month' && !show.classMonth));
  const title =
    cal.view === 'month'
      ? cal.anchor.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : cal.view === 'week'
        ? `${fmtDay(from, { month: 'short', day: 'numeric' })} – ${fmtDay(addDays(to, -1), { month: 'short', day: 'numeric', year: 'numeric' })}`
        : `Next 30 days from ${fmtDay(from, { month: 'short', day: 'numeric' })}`;
  box.innerHTML = `
    <div class="hub-head cal-head">
      <div class="row"><button class="icon-btn" data-step="-1" title="Previous">${icon('left', 16)}</button><button data-today>Today</button><button class="icon-btn" data-step="1" title="Next">${icon('right', 16)}</button><h2>${esc(title)}</h2></div>
      <span class="grow"></span>
      <div class="seg small" id="calView">${['month', 'week', 'agenda'].map((v) => `<button data-v="${v}" class="${v === cal.view ? 'active' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div>
      <button class="icon-btn" data-sources title="Calendars & event lists">${icon('settings', 16)}</button>
      <button class="primary" data-new>${icon('plus', 14)} Event</button>
    </div>
    <div class="cal-filters">${[
      ['class', 'Classes'],
      ['activity', 'Activities'],
      ['todo', 'To-dos'],
      ...(gcalOn() ? [['google', 'Google Calendar']] : []),
      ...(canvasOn() ? [['canvas', 'Canvas']] : []),
      ...(shownFeeds().length ? [['feed', 'Event lists']] : []),
    ]
      .map(([k, l]) => `<label class="check"><input type="checkbox" data-show="${k}" ${show[k] !== false ? 'checked' : ''}/> ${l}</label>`)
      .join('')}${cal.view === 'month' ? `<label class="check"><input type="checkbox" data-show="classMonth" ${show.classMonth ? 'checked' : ''}/> Classes in month view</label>` : ''}</div>
    <div class="cal-body">${cal.view === 'month' ? monthHtml(from, occ) : cal.view === 'week' ? weekHtml(from, occ) : agendaHtml(from, to, occ)}</div>`;

  $$('[data-step]', box).forEach((b) => (b.onclick = () => (step(Number(b.dataset.step)), refreshHub(), loadGoogle())));
  $('[data-sources]', box).onclick = () => sourcesDialog();
  $('[data-today]', box).onclick = () => ((cal.anchor = new Date()), refreshHub());
  $$('#calView button', box).forEach((b) => (b.onclick = () => ((cal.view = b.dataset.v), setSettings({ calView: cal.view }), refreshHub(), loadGoogle())));
  $('[data-new]', box).onclick = () => eventDialog({ date: ymd(cal.view === 'month' ? (sameDay(new Date(), cal.anchor) ? new Date() : cal.anchor) : new Date()) });
  $$('[data-show]', box).forEach((c) => (c.onchange = () => (setSettings({ calShow: { ...show, [c.dataset.show]: c.checked } }), refreshHub())));
  $$('[data-key]', box).forEach((el) => {
    const open = (e) => {
      e.stopPropagation();
      openOccurrence(occ.find((o) => o.key === el.dataset.key));
    };
    el.onclick = open;
    el.onkeydown = (e) => e.key === 'Enter' && open(e);
  });
  $$('[data-day]', box).forEach((el) => {
    el.ondblclick = () => eventDialog({ date: el.dataset.day });
    const more = $('.more', el);
    if (more) more.onclick = (e) => (e.stopPropagation(), (cal.view = 'agenda'), (cal.anchor = new Date(el.dataset.day + 'T12:00')), refreshHub());
  });
  $$('[data-slot]', box).forEach(
    (el) =>
      (el.ondblclick = (e) => {
        const r = el.getBoundingClientRect();
        const min = Math.max(0, Math.round(((e.clientY - r.top) / PX + LO) / 30) * 30);
        const hh = String(Math.floor(min / 60)).padStart(2, '0');
        const mm = String(min % 60).padStart(2, '0');
        const end = `${String(Math.floor((min + 60) / 60)).padStart(2, '0')}:${mm}`;
        eventDialog({ date: el.dataset.slot, start: `${hh}:${mm}`, end });
      }),
  );
  // scroll the week view to the morning
  const wb = $('.wk-scroll', box);
  if (wb && !wb.dataset.scrolled) wb.scrollTop = Math.max(0, (7 * 60 - LO) * PX);
}

async function loadGoogle() {
  if (!gcalOn()) return;
  const [from, to] = range();
  try {
    await fetchRange(from, to);
    refreshHub();
  } catch {}
}

const chip = (o) =>
  `<button class="cal-chip ${o.kind} ${o.done ? 'done' : ''}" data-key="${esc(o.key)}" style="--c:${esc(o.color || '#8e8e93')}" title="${esc(`${o.title}${o.allDay ? '' : ` · ${fmtTime(o.start)}`}${o.place ? ` · ${o.place}` : ''}`)}">${o.allDay ? '' : `<span class="t">${esc(fmtTime(o.start).replace(/:00(?=\s|$)/, ''))}</span>`}${esc(o.title)}</button>`;

function monthHtml(from, occ) {
  const month = cal.anchor.getMonth();
  const today = new Date();
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(from, i);
    const list = occ.filter((o) => (o.allDay ? startOfDay(o.start) <= d && o.end > d : sameDay(o.start, d)));
    cells.push(`<div class="m-cell ${d.getMonth() !== month ? 'other' : ''} ${sameDay(d, today) ? 'today' : ''}" data-day="${ymd(d)}" title="Double-click to add an event">
      <span class="m-num">${d.getDate()}</span>${list.slice(0, 4).map(chip).join('')}${list.length > 4 ? `<button class="more link">+${list.length - 4} more</button>` : ''}</div>`);
  }
  return `<div class="month"><div class="m-head">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<span>${WEEKDAYS[d]}</span>`).join('')}</div><div class="m-grid">${cells.join('')}</div></div>`;
}

const LO = 0;
const PX = 0.8; // px per minute

function weekHtml(from, occ) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const today = new Date();
  const allDay = days.map((d) => occ.filter((o) => o.allDay && startOfDay(o.start) <= d && o.end > d));
  const timed = days.map((d) => layout(occ.filter((o) => !o.allDay && sameDay(o.start, d))));
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const nowTop = (today.getHours() * 60 + today.getMinutes() - LO) * PX;
  return `<div class="week">
    <div class="wk-head"><span></span>${days.map((d) => `<span class="${sameDay(d, today) ? 'today' : ''}">${WEEKDAYS[d.getDay()]} <b>${d.getDate()}</b></span>`).join('')}</div>
    <div class="wk-allday"><span class="muted small">all day</span>${allDay.map((l, i) => `<div data-day="${ymd(days[i])}">${l.map(chip).join('')}</div>`).join('')}</div>
    <div class="wk-scroll"><div class="wk-grid" style="height:${24 * 60 * PX}px">
      <div class="wk-hours">${hours.map((h) => `<span style="top:${h * 60 * PX}px">${h ? new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }) : ''}</span>`).join('')}</div>
      ${days
        .map(
          (d, i) => `<div class="wk-day ${sameDay(d, today) ? 'today' : ''}" data-slot="${ymd(d)}" title="Double-click to add an event">${hours.map((h) => `<i style="top:${h * 60 * PX}px"></i>`).join('')}
          ${sameDay(d, today) ? `<div class="now-line" style="top:${nowTop}px"></div>` : ''}
          ${timed[i]
            .map(({ o, col, cols }) => {
              const top = (o.start.getHours() * 60 + o.start.getMinutes() - LO) * PX;
              const end = sameDay(o.end, o.start) ? o.end.getHours() * 60 + o.end.getMinutes() : 24 * 60;
              const h = Math.max(16, (end - (o.start.getHours() * 60 + o.start.getMinutes())) * PX);
              return `<button class="wk-ev ${o.kind}" data-key="${esc(o.key)}" style="top:${top}px;height:${h}px;left:${(col / cols) * 100}%;width:${100 / cols}%;--c:${esc(o.color || '#8e8e93')}"><b>${esc(o.title)}</b><small>${esc(fmtTime(o.start))}${o.place ? ` · ${esc(o.place)}` : ''}</small></button>`;
            })
            .join('')}</div>`,
        )
        .join('')}
    </div></div></div>`;
}

/** Side-by-side columns for overlapping events. */
function layout(list) {
  const out = [];
  let group = [];
  let groupEnd = 0;
  const flush = () => {
    const cols = [];
    for (const o of group) {
      let c = cols.findIndex((end) => end <= o.start.getTime());
      if (c < 0) c = cols.push(0) - 1;
      cols[c] = o.end.getTime();
      out.push({ o, col: c, cols: 0 });
    }
    out.slice(-group.length).forEach((x) => (x.cols = cols.length));
    group = [];
  };
  for (const o of list) {
    if (group.length && o.start.getTime() >= groupEnd) flush();
    group.push(o);
    groupEnd = Math.max(groupEnd, o.end.getTime());
  }
  if (group.length) flush();
  return out;
}

function agendaHtml(from, to, occ) {
  const out = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    const list = occ.filter((o) => (o.allDay ? startOfDay(o.start) <= d && o.end > d : sameDay(o.start, d)));
    if (!list.length) continue;
    out.push(`<div class="ag-day" data-day="${ymd(d)}"><div class="ag-date ${sameDay(d, new Date()) ? 'today' : ''}"><b>${d.getDate()}</b><span>${esc(fmtDay(d, { weekday: 'short', month: 'short' }))}</span></div><div class="occ-list">${list.map((o) => occRow(o)).join('')}</div></div>`);
  }
  return out.join('') || '<p class="muted">Nothing in the next 30 days.</p>';
}

export { minutes, EVENT_KINDS };
