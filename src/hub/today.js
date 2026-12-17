// Today: what's on now and next, today's timeline, what's due, what's coming up, and study.
import { store } from '../store.js';
import { getSettings } from '../settings.js';
import { toast } from '../app/util.js';
import { flashcardsDialog } from '../app/flashcards.js';
import { studyHub } from '../app/study.js';
import { selectCourse } from '../app/lectures.js';
import { H, occurrences, allTodos, startOfDay, addDays, fmtTime, fmtDay, relDay, termWeek, courseById, gpa, saveItem } from './data.js';
import { $, $$, esc, icon, occRow, dot } from './ui.js';
import { classNow, openLecture, setTab, refreshHub } from './hub.js';
import { eventDialog, openOccurrence, parseQuick, toggleTodo } from './events.js';
import { feedOccurrences, shownFeeds } from './feeds.js';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function renderToday(box) {
  const now = new Date();
  const d0 = startOfDay(now);
  const todayOcc = occurrences(d0, addDays(d0, 1));
  const on = classNow(now);
  const nextClass = todayOcc.find((o) => (o.kind === 'class' || o.kind === 'activity') && o.start > now && o !== on);
  const soon = occurrences(addDays(d0, 1), addDays(d0, 15), { todos: false }).filter((o) => !['class', 'activity', 'google'].includes(o.kind) || (o.kind === 'google' && daysAway(o) <= 2));
  const todos = allTodos({ days: 7 });
  const week = termWeek(now);
  const g = gpa();
  const campus = shownFeeds().length ? feedOccurrences(now, addDays(d0, 4)).slice(0, 6) : null;
  const hasSetup = H.courses.some((c) => c.meetings?.length);

  const nowCard = on
    ? `<div class="hub-card now-card" style="--c:${esc(on.color)}">
        <div class="now-label">${on.start <= now ? 'On now' : `Starts at ${fmtTime(on.start)}`} · until ${fmtTime(on.end)}</div>
        <div class="now-title">${esc(on.title)}</div>
        <div class="muted">${esc(on.sub)}${on.place ? ` · ${esc(on.place)}` : ''}</div>
        <div class="row"><button class="primary" data-rec="${on.courseId}">${icon('mic', 14)} Record class</button><button data-open="${on.courseId}">${icon('file', 14)} Open notes</button></div>
      </div>`
    : `<div class="hub-card now-card quiet">
        <div class="now-label">${nextClass ? `Next at ${fmtTime(nextClass.start)}` : hasSetup ? 'No more classes today' : 'Your classes'}</div>
        ${nextClass ? `<div class="now-title">${esc(nextClass.title)}</div><div class="muted">${esc(nextClass.sub)}${nextClass.place ? ` · ${esc(nextClass.place)}` : ''}</div>${nextClass.kind === 'class' ? `<div class="row"><button data-open="${nextClass.courseId}">${icon('file', 14)} Open notes</button></div>` : ''}` : hasSetup ? '<div class="muted">Enjoy the rest of your day.</div>' : `<div class="muted">Add your class times in <button class="link" data-tab="schedule">Schedule</button> and the right lecture opens when class starts.</div>`}
      </div>`;

  box.innerHTML = `
    <div class="today-head">
      <div><h1>${greeting()}</h1><div class="muted">${esc(fmtDay(now, { weekday: 'long', month: 'long', day: 'numeric' }))}${week ? ` · ${esc(week)}` : ''}</div></div>
      <form class="quick-add" id="quickAdd"><input id="quickText" placeholder="Add anything: “Chem quiz Fri 2pm”, “Lab report due Mar 14”…" autocomplete="off" /><button class="primary" type="submit">${icon('plus', 14)} Add</button></form>
    </div>
    <div class="today-grid">
      <div class="col">
        ${nowCard}
        <div class="hub-card"><h3>${icon('calendar', 15)} Today</h3>
          ${todayOcc.length ? `<div class="occ-list" data-list="today">${todayOcc.map((o) => occRow(o)).join('')}</div>` : '<p class="muted">Nothing scheduled today.</p>'}
          <div class="card-foot"><button class="link" data-tab="calendar">Open calendar</button></div>
        </div>
      </div>
      <div class="col">
        <div class="hub-card"><h3>${icon('checklist', 15)} Due soon ${todos.filter((t) => t.date && t.date < d0).length ? `<span class="pill warn">${todos.filter((t) => t.date && t.date < d0).length} overdue</span>` : ''}</h3>
          ${todos.length ? `<ul class="todo-list">${todos.slice(0, 12).map((t, i) => `<li class="${t.date && t.date < d0 ? 'overdue' : ''}"><label><input type="checkbox" data-todo="${i}" /> <span>${esc(t.text)}</span></label><small>${dot(t.color)}${esc(t.where)}${t.date ? ` · ${esc(relDay(t.date))}` : ''}</small></li>`).join('')}</ul>${todos.length > 12 ? `<p class="muted">+ ${todos.length - 12} more</p>` : ''}` : '<p class="muted">Nothing due in the next week. Mark to-dos in your notes with 📌 or a checkbox, or add one above.</p>'}
        </div>
        <div class="hub-card"><h3>${icon('cal-clock', 15)} Coming up</h3>
          ${soon.length ? `<div class="occ-list" data-list="soon">${soon.slice(0, 10).map((o) => occRow(o, { showDay: true })).join('')}</div>` : '<p class="muted">No exams, events or deadlines in the next two weeks.</p>'}
          <div class="card-foot"><button class="link" data-new-event>${icon('plus', 13)} Event or exam</button><button class="link" data-tab="activities">Activities</button></div>
        </div>
        ${campus ? `<div class="hub-card"><h3>${icon('ticket', 15)} Events around you</h3>
          ${campus.length ? `<div class="occ-list">${campus.map((o) => occRow(o, { showDay: true })).join('')}</div>` : '<p class="muted">Nothing in your event lists in the next few days.</p>'}
          <div class="card-foot"><button class="link" data-tab="events">All events</button></div>
        </div>` : ''}
      </div>
      <div class="col">
        <div class="hub-card"><h3>${icon('study', 15)} Study</h3>
          <div class="study-row"><span id="dueAll" class="muted">Flashcards…</span><button data-cards>Review</button></div>
          <div class="recent" id="recentLectures"></div>
          <div class="card-foot"><button class="link" data-study>Study hub</button></div>
        </div>
        <div class="hub-card"><h3>${icon('award', 15)} Grades</h3>
          ${g.term != null ? `<div class="gpa-big">${g.term.toFixed(2)}<small> term GPA · ${g.credits} credits</small></div>${g.cumulative != null ? `<div class="muted">Cumulative ${g.cumulative.toFixed(2)}</div>` : ''}` : '<p class="muted">Add grades and credits to see your running grade and GPA.</p>'}
          <div class="card-foot"><button class="link" data-tab="grades">Open grades</button></div>
        </div>
      </div>
    </div>`;

  // Lists: click to open
  const all = [...todayOcc, ...soon, ...(campus || [])];
  $$('.occ', box).forEach((el) => {
    const open = () => openOccurrence(all.find((o) => o.key === el.dataset.key));
    el.onclick = open;
    el.onkeydown = (e) => e.key === 'Enter' && open();
  });
  $$('[data-tab]', box).forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $$('[data-open]', box).forEach((b) => (b.onclick = () => openLecture(b.dataset.open)));
  $$('[data-rec]', box).forEach((b) => (b.onclick = () => openLecture(b.dataset.rec, null, { record: true })));
  $$('[data-todo]', box).forEach(
    (c) =>
      (c.onchange = async () => {
        c.closest('li').classList.add('ticked');
        await toggleTodo(todos[Number(c.dataset.todo)].src, true);
        toast('Done ✓');
      }),
  );
  $('[data-new-event]', box).onclick = () => eventDialog({});
  $('[data-study]', box).onclick = () => studyHub();
  $('[data-cards]', box).onclick = async () => {
    const due = await dueCards();
    const course = due.byCourse[0]?.[0];
    if (course) await selectCourse(course);
    flashcardsDialog();
  };
  $('#quickAdd', box).onsubmit = async (e) => {
    e.preventDefault();
    const text = $('#quickText', box).value.trim();
    if (!text) return;
    const ev = parseQuick(text);
    // A to-do-like line with no time and "due"/"deadline" becomes a deadline; anything else an event.
    const saved = await saveItem(ev);
    $('#quickText', box).value = '';
    toast(`Added ${saved.kind === 'event' ? 'event' : saved.kind}: ${saved.title} · ${relDay(new Date(saved.date + 'T12:00'))}${saved.start ? ` ${saved.start}` : ''}`, { ms: 6000, action: { label: 'Edit', run: () => eventDialog(saved) } });
    refreshHub();
  };
  fillStudy(box);
}

const daysAway = (o) => Math.round((startOfDay(o.start) - startOfDay(new Date())) / 86400000);

async function dueCards() {
  const cards = await store.all('cards');
  const due = cards.filter((c) => c.due <= Date.now());
  const counts = {};
  for (const c of due) counts[c.courseId] = (counts[c.courseId] || 0) + 1;
  return { total: due.length, all: cards.length, byCourse: Object.entries(counts).sort((a, b) => b[1] - a[1]) };
}

async function fillStudy(box) {
  const due = await dueCards();
  const el = $('#dueAll', box);
  if (!el) return;
  el.innerHTML = due.total
    ? `<b>${due.total}</b> flashcard${due.total === 1 ? '' : 's'} due${due.byCourse.length ? ` · ${due.byCourse.slice(0, 3).map(([id, n]) => `${esc(courseById(id)?.name || '')} ${n}`).join(', ')}` : ''}`
    : due.all
      ? 'No flashcards due. 🎉'
      : 'No flashcards yet.';
  const recent = [...H.notes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4);
  const r = $('#recentLectures', box);
  r.innerHTML = recent.length
    ? `<div class="muted small-head">Recent lectures</div>${recent.map((n) => `<button class="recent-row" data-n="${n.id}" data-c="${n.courseId}">${dot(courseById(n.courseId)?.color)}<span>${esc(n.title || 'Untitled')}</span><small class="muted">${esc(courseById(n.courseId)?.name || '')}</small></button>`).join('')}`
    : '';
  $$('[data-n]', r).forEach((b) => (b.onclick = () => openLecture(b.dataset.c, b.dataset.n)));
  if (!getSettings().anthropicKey) return;
}
