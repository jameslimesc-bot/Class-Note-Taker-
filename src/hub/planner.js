// Sunday Planner: Ask Claude looks at next week's calendar, what's due (Canvas, syllabus dates, deadlines),
// recent email and upcoming exams, proposes focus blocks for the student to approve, and writes a short
// plan. The plan is kept for the week and shown on Today.
import { openModal, closeModal } from '../app/modal.js';
import { getSettings, setSettings } from '../settings.js';
import { renderMarkdown } from '../render.js';
import { startOfWeek, startOfDay, addDays, ymd, fmtDay, atTime } from './data.js';
import { $, esc, icon } from './ui.js';
import { canvasOn } from './canvas.js';
import { gmailOn } from './gmail.js';

const KEY = 'cnt-week-plan';
const DEFAULTS = { start: '09:00', end: '21:00', len: 90, perDay: 2, prefs: '', remind: true };
export const plannerPrefs = () => ({ ...DEFAULTS, ...(getSettings().planner || {}) });

/** The week to plan: from Friday afternoon on, next week; otherwise this one. */
export function weekToPlan(now = new Date()) {
  let from = startOfWeek(now);
  const d = now.getDay();
  if (d === 0 || d === 6 || (d === 5 && now.getHours() >= 15)) from = addDays(from, 7);
  return { from, to: addDays(from, 6) };
}

export function savedPlan() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}
function keepPlan(week, text) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ from: ymd(week.from), to: ymd(week.to), text, at: Date.now() }));
  } catch {}
}

const range = (w) => `${fmtDay(w.from, { month: 'short', day: 'numeric' })} – ${fmtDay(w.to, { month: 'short', day: 'numeric' })}`;

/** Today's planner cards: a nudge at the weekend, and this week's plan once there is one. */
export function plannerCards(now = new Date()) {
  const p = plannerPrefs();
  const week = weekToPlan(now);
  const plan = savedPlan();
  const out = { nudge: '', plan: '' };
  const d = now.getDay();
  const planTime = d === 0 || d === 6 || (d === 5 && now.getHours() >= 15) || (d === 1 && now.getHours() < 12);
  if (p.remind && planTime && plan?.from !== ymd(week.from))
    out.nudge = `<div class="hub-card plan-nudge"><h3>${icon('calendar', 15)} Plan ${d === 1 ? 'this' : 'next'} week</h3><p class="muted small">Claude looks at your classes, what's due${canvasOn() ? ' on Canvas' : ''}${gmailOn() ? ', recent email' : ''} and upcoming exams, then suggests focus blocks for you to approve.</p><div class="row"><button class="primary" data-plan>${icon('sparkles', 14)} Plan ${esc(range(week))}</button></div></div>`;
  const today = ymd(startOfDay(now));
  if (plan?.text && today >= ymd(addDays(atTime(plan.from), -3)) && today <= plan.to) {
    const brief = (plan.text.split(/\n(?=##\s)/).find((s) => /^##\s*The week/i.test(s.trim())) || plan.text).replace(/^##[^\n]*\n/, '').trim();
    out.plan = `<div class="hub-card week-plan"><h3>${icon('checklist', 15)} Week of ${esc(fmtDay(atTime(plan.from), { month: 'short', day: 'numeric' }))}</h3><div class="md">${renderMarkdown(brief.slice(0, 1800))}</div>
      <div class="card-foot"><button class="link" data-plan-open>Day by day</button><button class="link" data-plan>Re-plan</button></div></div>`;
  }
  return out;
}

/** The planning request sent to Ask Claude. */
export function planPrompt(week, p = plannerPrefs()) {
  const d = (x) => `${ymd(x)} (${fmtDay(x, { weekday: 'long' })})`;
  return [
    `Plan my week: ${d(week.from)} to ${d(week.to)}.`,
    '',
    'Steps:',
    `1. Read my calendar for those days with get_agenda, and get_overview for my courses, exams and grade targets.${canvasOn() ? ' Check get_canvas (due) for assignments.' : ''}${gmailOn() ? ' Search my email from the last 7 days for deadlines, exams, changes or requests from professors and offices (search_email), and read any that matter.' : ''} Also look at the following week for exams or big deadlines that need preparation now.`,
    `2. Find my free time between classes and events, between ${p.start} and ${p.end} each day. Propose focus blocks (kind study) of about ${p.len} minutes, at most ${p.perDay} per day, each named for the concrete task ("Study: Problem set 4, questions 1–3"), linked to its course, never overlapping anything already on my calendar, with breaks and mealtimes left free. Put the most important work first and earliest. Send them all in one propose_changes call, each with a short reason.`,
    '3. Then answer in exactly this shape, short:',
    '## The week in brief',
    '3–6 bullets: what matters most, deadlines with their days, anything from email or Canvas that changes things.',
    '## Day by day',
    'One line per day (Mon … Sun): classes, what is due, and the focus blocks.',
    '',
    `My preferences: ${p.prefs.trim() || 'none given'}.`,
  ].join('\n');
}

/** Ask for preferences (first time, or to change them), then plan. */
export function plannerDialog() {
  const p = plannerPrefs();
  const week = weekToPlan();
  openModal(
    `<h2>${icon('calendar', 18)} Sunday Planner <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form id="planForm" class="plan-form">
      <p class="muted small">Claude reads your week (${esc(range(week))}): classes, events, what's due${canvasOn() ? ', Canvas' : ''}${gmailOn() ? ', recent email' : ''} and exams coming up. It suggests focus blocks for you to approve, then sums up the week. Nothing is added until you approve.</p>
      <div class="row wrap"><label>Study between<input type="time" name="start" value="${esc(p.start)}" /></label><label>and<input type="time" name="end" value="${esc(p.end)}" /></label>
        <label>Focus blocks of<select name="len">${[50, 90, 120].map((m) => `<option value="${m}" ${+p.len === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></label>
        <label>At most<select name="perDay">${[1, 2, 3, 4].map((n) => `<option ${+p.perDay === n ? 'selected' : ''}>${n}</option>`).join('')}</select> a day</label></div>
      <label>Anything to plan around? <small>Saved for next time</small><textarea name="prefs" rows="3" placeholder="e.g. gym Mon/Wed 7–8am, work Thursday evenings, no studying Saturday, mornings are my best time">${esc(p.prefs)}</textarea></label>
      <label class="check"><input type="checkbox" name="remind" ${p.remind ? 'checked' : ''} /> Remind me on Today at the weekend</label>
    </form>
    <div class="modal-foot"><span class="grow"></span><button type="button" data-close>Cancel</button><button type="submit" form="planForm" class="primary">${icon('sparkles', 14)} Plan ${esc(range(week))}</button></div>`,
  );
  $('#planForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const next = { start: f.get('start') || DEFAULTS.start, end: f.get('end') || DEFAULTS.end, len: +f.get('len'), perDay: +f.get('perDay'), prefs: f.get('prefs').trim(), remind: f.get('remind') === 'on' };
    setSettings({ planner: next });
    closeModal();
    runPlan(week, next);
  };
}

export async function runPlan(week = weekToPlan(), p = plannerPrefs()) {
  const { openHub } = await import('./hub.js');
  const { askHub } = await import('./askhub.js');
  await openHub('today');
  askHub(planPrompt(week, p), { display: `Plan my week (${range(week)})`, fresh: true, onDone: (text) => keepPlan(week, text) });
}

export async function openPlanInChat() {
  const { toggleAsk } = await import('./askhub.js');
  toggleAsk(true);
}
