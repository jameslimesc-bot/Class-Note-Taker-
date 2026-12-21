// Today: what's on now and next, today's timeline, what's due, what's coming up, and study.
import { store } from '../store.js';
import { toast } from '../app/util.js';
import { flashcardsDialog } from '../app/flashcards.js';
import { studyHub } from '../app/study.js';
import { selectCourse } from '../app/lectures.js';
import { H, occurrences, allTodos, startOfDay, addDays, fmtTime, fmtDay, relDay, termWeek, courseById, gpa, saveItem } from './data.js';
import { $, $$, esc, icon, occRow, dot } from './ui.js';
import { classNow, openLecture, setTab, refreshHub } from './hub.js';
import { eventDialog, openOccurrence, parseQuick, toggleTodo } from './events.js';
import { feedOccurrences, shownFeeds } from './feeds.js';
import { askHub, looksLikeQuestion } from './askhub.js';
import { canvasOn, canvasAnnouncements, CV } from './canvas.js';
import { P as PL } from './plaud.js';
import { plannerCards } from './planner.js';
import { pomo } from '../app/pomodoro.js';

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
  const soon = occurrences(addDays(d0, 1), addDays(d0, 15), { todos: false }).filter((o) => (!['class', 'activity', 'google', 'canvas'].includes(o.kind) || (o.kind === 'google' && daysAway(o) <= 2) || (o.kind === 'canvas' && !o.done && (!o.canvas.task || daysAway(o) > 7))));
  const todos = allTodos({ days: 7 });
  const week = termWeek(now);
  const g = gpa();
  const campus = shownFeeds().length ? feedOccurrences(now, addDays(d0, 4)).slice(0, 6) : null;
  const hasSetup = H.courses.some((c) => c.meetings?.length);
  const news = canvasOn() ? canvasAnnouncements(4).slice(0, 4) : [];
  const plan = plannerCards(now);
  const focus = !on && todayOcc.find((o) => o.kind === 'study' && o.end > now && o.start - now < 15 * 60000);

  const nowCard = focus
    ? `<div class="hub-card now-card" style="--c:${esc(focus.color || '#34c759')}">
        <div class="now-label">${focus.start <= now ? 'Focus block now' : `Focus block at ${fmtTime(focus.start)}`} · until ${fmtTime(focus.end)}</div>
        <div class="now-title">${esc(focus.title)}</div>${focus.courseId ? `<div class="muted">${esc(courseById(focus.courseId)?.name || '')}</div>` : ''}
        <div class="row">${pomo.running ? `<span class="muted small">${icon('timer', 13)} Focus timer running</span>` : `<button class="primary" data-focus>${icon('timer', 14)} Start focus timer</button>`}${focus.courseId ? `<button data-open="${focus.courseId}">${icon('file', 14)} Open notes</button>` : ''}</div>
      </div>`
    : on
    ? `<div class="hub-card now-card" style="--c:${esc(on.color)}">
        <div class="now-label">${on.start <= now ? 'On now' : `Starts at ${fmtTime(on.start)}`} · until ${fmtTime(on.end)}</div>
        <div class="now-title">${esc(on.title)}</div>
        <div class="muted">${esc(on.sub)}${on.place ? ` · ${esc(on.place)}` : ''}</div>
        <div class="row"><button class="primary" data-rec="${on.courseId}">${icon('mic', 14)} Record class</button><button data-open="${on.courseId}">${icon('file', 14)} Open notes</button></div>
      </div>`
    : nextClass
      ? `<div class="hub-card now-card quiet">
        <div class="now-label">Next at ${fmtTime(nextClass.start)}</div>
        <div class="now-title">${esc(nextClass.title)}</div><div class="muted">${esc(nextClass.sub)}${nextClass.place ? ` · ${esc(nextClass.place)}` : ''}</div>${nextClass.kind === 'class' ? `<div class="row"><button data-open="${nextClass.courseId}">${icon('file', 14)} Open notes</button></div>` : ''}
      </div>`
      : '';
  const overdue = todos.filter((t) => t.date && t.date < d0).length;
  // Only cards with something in them. Empty ones would just say "nothing here".
  const cards = {
    now: nowCard,
    today: todayOcc.length
      ? `<div class="hub-card"><h3>${icon('calendar', 15)} Today</h3><div class="occ-list" data-list="today">${todayOcc.map((o) => occRow(o)).join('')}</div></div>`
      : '',
    due: todos.length
      ? `<div class="hub-card"><h3>${icon('checklist', 15)} Due soon ${overdue ? `<span class="pill warn">${overdue} overdue</span>` : ''}</h3>
          <ul class="todo-list">${todos.slice(0, 12).map((t, i) => `<li class="${t.date && t.date < d0 ? 'overdue' : ''}"><label><input type="checkbox" data-todo="${i}" /> <span>${esc(t.text)}</span></label><small>${dot(t.color)}${esc(t.where)}${t.date ? ` · ${esc(relDay(t.date))}` : ''}${t.canvas ? `${t.canvas.missing ? ' · <b class="warn">Missing</b>' : ''} · <a href="${esc(t.url)}" target="_blank" rel="noopener" class="cv-link">Canvas ${icon('external', 11)}</a>` : ''}</small></li>`).join('')}</ul>${todos.length > 12 ? `<p class="muted">+ ${todos.length - 12} more</p>` : ''}</div>`
      : '',
    soon: soon.length
      ? `<div class="hub-card"><h3>${icon('cal-clock', 15)} Coming up</h3><div class="occ-list" data-list="soon">${soon.slice(0, 10).map((o) => occRow(o, { showDay: true })).join('')}</div></div>`
      : '',
    plan: plan.nudge + plan.plan,
    plaud: PL.fresh?.length
      ? `<div class="hub-card lb-card"><h3>${icon('audio', 15)} ${PL.fresh.length} new recording${PL.fresh.length === 1 ? '' : 's'}</h3><p class="muted small">${esc(PL.fresh.slice(0, 3).map((f) => f.name).join(' · '))}</p><div class="row"><button class="primary" data-plaud>${icon('sparkles', 14)} Turn into notes</button></div></div>`
      : '',
    canvas: news.length
      ? `<div class="hub-card"><h3>${icon('study', 15)} New on Canvas</h3><div class="cv-news">${news
          .map((a) => `<a class="cv-ann" href="${esc(a.url)}" target="_blank" rel="noopener">${dot(a.color)}<span><b>${esc(a.title)}</b><small class="muted">${esc(a.course)} · ${esc(relDay(a.when))}${a.author ? ` · ${esc(a.author)}` : ''}</small></span></a>`)
          .join('')}</div></div>`
      : canvasOn() && CV.error && !CV.data
        ? `<div class="hub-card quiet-card"><p class="warn small">${icon('warn', 13)} Canvas: ${esc(CV.error)}</p><div class="card-foot"><button class="link" data-canvas>Canvas settings</button></div></div>`
        : '',
    campus: campus?.length
      ? `<div class="hub-card"><h3>${icon('ticket', 15)} Events around you</h3><div class="occ-list">${campus.map((o) => occRow(o, { showDay: true })).join('')}</div>
          <div class="card-foot"><button class="link" data-tab="events">All events</button></div></div>`
      : '',
    study: `<div class="hub-card" id="studyCard" hidden><h3>${icon('study', 15)} Study</h3>
          <div class="study-row" id="dueRow" hidden><span id="dueAll" class="muted"></span><button data-cards>Review</button></div>
          <div class="recent" id="recentLectures"></div>
          <div class="card-foot"><button class="link" data-study>Study guide, cheat sheet, practice test</button></div></div>`,
    grades:
      g.term != null
        ? `<div class="hub-card"><h3>${icon('award', 15)} Grades</h3><div class="gpa-big">${g.term.toFixed(2)}<small> term GPA · ${g.credits} credits</small></div>${g.cumulative != null ? `<div class="muted">Cumulative ${g.cumulative.toFixed(2)}</div>` : ''}
          <div class="card-foot"><button class="link" data-tab="grades">Open grades</button></div></div>`
        : '',
  };
  if (!cards.now && !cards.today && !cards.due && !cards.soon)
    cards.today = `<div class="hub-card quiet-card"><p><b>Nothing scheduled or due.</b></p><p class="muted">Type an exam, deadline or event in the box above${hasSetup ? '' : `, and add your class times in <button class="link" data-tab="schedule">Schedule</button> so the right lecture opens when class starts`}.</p></div>`;
  const cols = [[cards.now, cards.today, cards.due], [cards.plan, cards.plaud, cards.soon, cards.canvas, cards.campus], [cards.study, cards.grades]].map((c) => c.join('')).filter((c) => c.trim());

  box.innerHTML = `
    <div class="today-head">
      <div><h1>${greeting()}</h1><div class="muted">${esc(fmtDay(now, { weekday: 'long', month: 'long', day: 'numeric' }))}${week ? ` · ${esc(week)}` : ''}</div></div>
      <form class="quick-add" id="quickAdd"><input id="quickText" placeholder="Add “Chem quiz Fri 2pm”, or ask “what's due this week?”" autocomplete="off" /><button class="primary" type="submit">${icon('plus', 14)} Add</button></form>
    </div>
    <div class="today-grid">${cols.map((c) => `<div class="col">${c}</div>`).join('')}</div>`;

  // Lists: click to open
  const all = [...todayOcc, ...soon, ...(campus || [])];
  $$('.occ', box).forEach((el) => {
    const open = () => openOccurrence(all.find((o) => o.key === el.dataset.key));
    el.onclick = open;
    el.onkeydown = (e) => e.key === 'Enter' && open();
  });
  $$('[data-tab]', box).forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $$('[data-plan]', box).forEach((b) => (b.onclick = () => import('./planner.js').then((m) => m.plannerDialog())));
  $('[data-plan-open]', box)?.addEventListener('click', () => import('./planner.js').then((m) => m.openPlanInChat()));
  $('[data-focus]', box)?.addEventListener('click', () => {
    if (!pomo.running) pomo.toggle();
    refreshHub();
  });
  $('[data-plaud]', box)?.addEventListener('click', () => import('./plaud.js').then((m) => m.plaudDialog()));
  $('[data-canvas]', box)?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('cnt-canvas-connect')));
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
    if (looksLikeQuestion(text)) {
      $('#quickText', box).value = '';
      return askHub(text);
    }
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
  // Flashcards only when there are some; recent lectures only when there are some.
  $('#dueRow', box).hidden = !due.all;
  el.innerHTML = due.total
    ? `<b>${due.total}</b> flashcard${due.total === 1 ? '' : 's'} due${due.byCourse.length ? ` · ${due.byCourse.slice(0, 3).map(([id, n]) => `${esc(courseById(id)?.name || '')} ${n}`).join(', ')}` : ''}`
    : 'No flashcards due.';
  const recent = [...H.notes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 4);
  const r = $('#recentLectures', box);
  r.innerHTML = recent.length
    ? `<div class="muted small-head">Recent lectures</div>${recent.map((n) => `<button class="recent-row" data-n="${n.id}" data-c="${n.courseId}">${dot(courseById(n.courseId)?.color)}<span>${esc(n.title || 'Untitled')}</span><small class="muted">${esc(courseById(n.courseId)?.name || '')}</small></button>`).join('')}`
    : '';
  $('#studyCard', box).hidden = !due.all && !recent.length;
  $$('[data-n]', r).forEach((b) => (b.onclick = () => openLecture(b.dataset.c, b.dataset.n)));
}
