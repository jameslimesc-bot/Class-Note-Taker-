// Registration planner: plan next term's courses and sections, check for time clashes and credits,
// keep registration dates (they go on the calendar), and turn the final plan into courses.
import { uid, store } from '../store.js';
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { getSettings, setSettings } from '../settings.js';
import { loadCourses, renderCourses } from '../app/lectures.js';
import { H, ofType, saveItem, deleteItem, clashes, meetingText, atTime, relDay, PALETTE, startOfDay } from './data.js';
import { $, $$, esc, icon, meetingsEditor } from './ui.js';
import { refreshHub } from './hub.js';
import { timetableHtml } from './schedule.js';
import { eventDialog } from './events.js';

export const STATUS = {
  wishlist: 'Wishlist',
  planned: 'Planned',
  registered: 'Registered',
  waitlisted: 'Waitlisted',
  dropped: 'Dropped',
};
const COUNTS = ['planned', 'registered', 'waitlisted'];

let current = null;

export function renderRegistration(box) {
  const plans = ofType('plan').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!plans.some((p) => p.id === current)) current = getSettings().planId && plans.some((p) => p.id === getSettings().planId) ? getSettings().planId : plans[0]?.id;
  const plan = plans.find((p) => p.id === current);
  box.innerHTML = `
    <div class="hub-head"><h2>Registration</h2>
      ${plans.length ? `<select id="planPick">${plans.map((p) => `<option value="${p.id}" ${p.id === current ? 'selected' : ''}>${esc(p.term || 'Untitled term')}</option>`).join('')}</select>` : ''}
      <span class="grow"></span><button ${plans.length ? '' : 'class="primary"'} data-new-plan>${icon('plus', 14)} New term plan</button></div>
    ${plan ? planHtml(plan) : `<div class="hub-card"><p>Plan the courses you want for next term: list options and their sections, see clashes and credits at a glance, and keep the registration dates on your calendar. When you've registered, turn the plan into your courses in one click.</p></div>`}`;

  $('[data-new-plan]', box).onclick = async () => {
    const term = prompt('Which term is this plan for?', '');
    if (term === null) return;
    const p = await saveItem({ type: 'plan', term: term.trim() || 'Next term', creditTarget: '', courses: [], createdAt: Date.now() });
    current = p.id;
    setSettings({ planId: p.id });
    refreshHub();
  };
  $('#planPick', box)?.addEventListener('change', (e) => ((current = e.target.value), setSettings({ planId: current }), refreshHub()));
  if (!plan) return;
  wirePlan(box, plan);
}

function chosenMeetings(plan) {
  const list = [];
  for (const c of plan.courses) {
    if (!COUNTS.includes(c.status)) continue;
    const sec = c.sections?.find((s) => s.chosen) || (c.sections?.length === 1 ? c.sections[0] : null);
    for (const m of sec?.meetings || []) list.push({ owner: { id: c.id, name: c.code || c.title, code: c.code, color: c.color }, m, kind: 'class' });
  }
  return list;
}

function planHtml(plan) {
  const credits = plan.courses.filter((c) => COUNTS.includes(c.status)).reduce((a, c) => a + (Number(c.credits) || 0), 0);
  const registered = plan.courses.filter((c) => c.status === 'registered').reduce((a, c) => a + (Number(c.credits) || 0), 0);
  const target = Number(plan.creditTarget) || 0;
  const meets = chosenMeetings(plan);
  const withActs = plan.includeActivities ? [...meets, ...ofType('activity').flatMap((a) => (a.meetings || []).map((m) => ({ owner: a, m, kind: 'activity' })))] : meets;
  const cl = clashes(withActs);
  const clashSet = new Set(cl.flatMap((x) => [x.a.m.id, x.b.m.id]));
  const dates = ofType('event').filter((e) => e.planId === plan.id).sort((a, b) => a.date.localeCompare(b.date));
  const d0 = startOfDay(new Date());
  return `
    <div class="hub-card plan-top">
      <form id="planForm" class="row wrap">
        <label>Term<input name="term" value="${esc(plan.term || '')}" /></label>
        <label>Credit goal<input name="creditTarget" type="number" min="0" step="0.5" value="${esc(plan.creditTarget || '')}" placeholder="e.g. 15" /></label>
        <label class="check"><input type="checkbox" name="includeActivities" ${plan.includeActivities ? 'checked' : ''}/> Check clashes with my activities</label>
      </form>
      <div class="credit-bar"><div class="cb-fill" style="width:${target ? Math.min(100, (credits / target) * 100) : 0}%"></div></div>
      <div class="muted small"><b>${credits}</b> credits planned${registered ? ` · ${registered} registered` : ''}${target ? ` · goal ${target}${credits < target ? ` (${target - credits} to go)` : credits > target ? ' (over the goal)' : ' ✓'}` : ''}</div>
    </div>
    <div class="plan-grid">
      <div class="hub-card"><h3>${icon('book', 15)} Courses</h3>
        <table class="plan-table"><thead><tr><th>Course</th><th>Credits</th><th>Section</th><th>Status</th><th></th></tr></thead><tbody>
        ${plan.courses
          .map((c) => {
            const sec = c.sections?.find((s) => s.chosen);
            return `<tr class="st-${c.status}" data-c="${c.id}"><td><b>${esc(c.code || '')}</b> ${esc(c.title || '')}${c.req ? `<div class="muted small">${esc(c.req)}</div>` : ''}</td>
              <td>${esc(String(c.credits || ''))}</td>
              <td>${c.sections?.length ? `<select data-sec="${c.id}"><option value="">Choose…</option>${c.sections.map((s) => `<option value="${s.id}" ${s.chosen ? 'selected' : ''}>${esc(s.label || 'Section')} · ${esc((s.meetings || []).map(meetingText).join('; ') || 'times TBA')}</option>`).join('')}</select>` : '<span class="muted small">no sections</span>'}${sec?.meetings?.some((m) => clashSet.has(m.id)) ? `<div class="warn small">${icon('warn', 12)} clashes</div>` : ''}</td>
              <td><select data-status="${c.id}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
              <td><button class="icon-btn" data-edit="${c.id}" title="Edit">${icon('pencil', 14)}</button></td></tr>`;
          })
          .join('') || '<tr><td colspan="5" class="muted">No courses yet.</td></tr>'}
        </tbody></table>
        <div class="card-foot"><button class="link" data-add-course>${icon('plus', 13)} Add a course option</button>${plan.courses.some((c) => c.status === 'registered') ? `<button class="link" data-make>${icon('check', 13)} Turn registered courses into my courses</button>` : ''}</div>
      </div>
      <div class="hub-card"><h3>${icon('clipboard', 15)} Registration dates</h3>
        <ul class="reg-dates">${dates
          .map((e) => `<li class="${atTime(e.date) < d0 ? 'past' : ''}" data-ev="${e.id}"><b>${esc(e.title)}</b><span class="muted">${esc(relDay(atTime(e.date)))}${e.start ? ` ${esc(e.start)}` : ''}</span></li>`)
          .join('') || '<li class="muted">Add your registration window, add/drop deadline, advising appointment…</li>'}</ul>
        <div class="card-foot"><button class="link" data-add-date>${icon('plus', 13)} Add a date</button></div>
      </div>
    </div>
    ${cl.length ? `<div class="hub-card warn-card">${icon('warn', 15)} <b>Clash${cl.length > 1 ? 'es' : ''}:</b> ${cl.map((x) => `${esc(x.a.owner.name)} and ${esc(x.b.owner.name)} (${esc(meetingText(x.a.m))})`).join('; ')}</div>` : ''}
    <div class="hub-card"><h3>${icon('cal-clock', 15)} Week with your chosen sections</h3>${withActs.length ? timetableHtml(withActs, { clashSet, compact: true }) : '<p class="muted">Pick a section for planned courses to see your week.</p>'}</div>
    <div class="card-foot"><button class="link danger" data-del-plan>Delete this plan</button></div>`;
}

function wirePlan(box, plan) {
  const form = $('#planForm', box);
  form.onchange = async () => {
    const f = new FormData(form);
    plan.term = f.get('term').trim();
    plan.creditTarget = f.get('creditTarget');
    plan.includeActivities = !!f.get('includeActivities');
    await saveItem(plan);
  };
  $$('[data-status]', box).forEach(
    (s) =>
      (s.onchange = async () => {
        plan.courses.find((c) => c.id === s.dataset.status).status = s.value;
        await saveItem(plan);
      }),
  );
  $$('[data-sec]', box).forEach(
    (s) =>
      (s.onchange = async () => {
        const c = plan.courses.find((x) => x.id === s.dataset.sec);
        c.sections.forEach((x) => (x.chosen = x.id === s.value));
        if (s.value && c.status === 'wishlist') c.status = 'planned';
        await saveItem(plan);
      }),
  );
  $$('[data-edit]', box).forEach((b) => (b.onclick = () => planCourseDialog(plan, plan.courses.find((c) => c.id === b.dataset.edit))));
  $('[data-add-course]', box).onclick = () => planCourseDialog(plan);
  $('[data-add-date]', box).onclick = () => eventDialog({ kind: 'registration', planId: plan.id, title: `${plan.term ? plan.term + ' ' : ''}registration opens` });
  $$('[data-ev]', box).forEach((li) => (li.onclick = () => eventDialog(H.items.find((x) => x.id === li.dataset.ev))));
  $('[data-make]', box)?.addEventListener('click', () => makeCourses(plan));
  $('[data-del-plan]', box).onclick = async () => {
    if (!confirm(`Delete the plan for ${plan.term || 'this term'}? Its registration dates stay on your calendar.`)) return;
    await deleteItem(plan);
    current = null;
    refreshHub();
  };
}

/** Add or edit a course option in a plan, with its sections. */
function planCourseDialog(plan, course) {
  const isNew = !course;
  const c = course || { id: uid(), code: '', title: '', credits: 3, status: 'wishlist', req: '', notes: '', sections: [], color: PALETTE[plan.courses.length % PALETTE.length] };
  const secEds = [];
  openModal(`<h2>${isNew ? 'Add a course option' : esc(c.code || c.title)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="pcForm">
      <div class="row wrap">
        <label>Code<input name="code" value="${esc(c.code)}" placeholder="BIO 202" /></label>
        <label class="grow">Title<input name="title" value="${esc(c.title)}" placeholder="Genetics" /></label>
        <label>Credits<input name="credits" type="number" min="0" step="0.5" value="${esc(String(c.credits ?? ''))}" /></label>
      </div>
      <label>Requirement it meets / prerequisites <small>(optional)</small><input name="req" value="${esc(c.req || '')}" placeholder="Major core · needs BIO 201" /></label>
      <div class="muted small">Sections <small>(each with its own times; pick one on the plan)</small></div>
      <div id="secList"></div>
      <button type="button" class="link" id="addSec">${icon('plus', 13)} Add a section</button>
      <label>Notes<textarea name="notes" rows="2">${esc(c.notes || '')}</textarea></label>
      <div class="modal-foot">${isNew ? '' : '<button type="button" class="danger" id="pcDel">Remove</button>'}<span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit">${isNew ? 'Add' : 'Save'}</button></div>
    </form>`);
  const list = $('#secList');
  const addSec = (s) => {
    const ed = meetingsEditor(s.meetings || []);
    const el = document.createElement('div');
    el.className = 'sec-box';
    el.innerHTML = `<div class="row wrap"><input data-f="label" value="${esc(s.label || '')}" placeholder="Section (e.g. 001)" class="short" /><input data-f="instructor" value="${esc(s.instructor || '')}" placeholder="Instructor" /><input data-f="seats" value="${esc(s.seats || '')}" placeholder="Seats / CRN" class="short" /><button type="button" class="icon-btn" data-x title="Remove section">${icon('x', 14)}</button></div>`;
    el.append(ed.el);
    $('[data-x]', el).onclick = () => {
      el.remove();
      secEds.splice(secEds.findIndex((x) => x.el === el), 1);
    };
    list.append(el);
    secEds.push({ el, ed, s });
  };
  c.sections.forEach(addSec);
  $('#addSec').onclick = () => addSec({ id: uid(), meetings: [] });
  if (!c.sections.length) addSec({ id: uid(), label: '', meetings: [] });
  $('#pcForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    Object.assign(c, { code: f.get('code').trim(), title: f.get('title').trim(), credits: f.get('credits'), req: f.get('req').trim(), notes: f.get('notes').trim() });
    if (!c.code && !c.title) return toast('Give the course a code or a title.', { error: true });
    c.sections = secEds.map(({ el, ed, s }) => ({ ...s, label: $('[data-f=label]', el).value.trim(), instructor: $('[data-f=instructor]', el).value.trim(), seats: $('[data-f=seats]', el).value.trim(), meetings: ed.read() })).filter((s) => s.label || s.meetings.length);
    if (c.sections.length === 1) c.sections[0].chosen = true;
    if (isNew) plan.courses.push(c);
    await saveItem(plan);
    closeModal();
  };
  const del = $('#pcDel');
  if (del)
    del.onclick = async () => {
      plan.courses = plan.courses.filter((x) => x.id !== c.id);
      await saveItem(plan);
      closeModal();
    };
}

/** Registered plan courses become app courses (with their chosen section's times). */
async function makeCourses(plan) {
  const reg = plan.courses.filter((c) => c.status === 'registered');
  const existing = new Set(H.courses.map((c) => (c.code || c.name).toLowerCase()));
  const todo = reg.filter((c) => !existing.has((c.code || '').toLowerCase()) && !existing.has(`${c.code} – ${c.title}`.toLowerCase()));
  if (!todo.length) return toast('All registered courses are already in your courses.');
  if (!confirm(`Create ${todo.length} course${todo.length === 1 ? '' : 's'} (${todo.map((c) => c.code || c.title).join(', ')}) with their class times?`)) return;
  for (const c of todo) {
    const sec = c.sections.find((s) => s.chosen) || c.sections[0];
    await store.put('courses', {
      id: uid(),
      name: [c.code, c.title].filter(Boolean).join(' – '),
      code: c.code,
      color: c.color,
      instructions: c.req ? `Requirement: ${c.req}` : '',
      driveFolders: [],
      meetings: (sec?.meetings || []).map((m) => ({ ...m, id: uid(), label: m.label || 'Class' })),
      grading: { credits: Number(c.credits) || 0, categories: [] },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  await loadCourses();
  renderCourses();
  toast(`Added ${todo.length} course${todo.length === 1 ? '' : 's'}. Set the term dates in Schedule so their classes repeat for the term.`, { ms: 8000 });
  refreshHub();
}
