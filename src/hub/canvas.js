// Canvas, through the student's own "bridge": a small Google Apps Script web app in their Google account
// (canvas-bridge.gs). Canvas doesn't let web apps read it from the browser, but a script on Google's
// servers can, with the student's Canvas token, which stays in their script. We keep the web-app address
// and a private key, fetch what's due / announcements / grades, and cache it on this device.
import { getSettings, setSettings } from '../settings.js';
import { H, startOfDay, addDays, fmtTime } from './data.js';
import BRIDGE from './canvas-bridge.gs?raw';

const CACHE = 'cnt-canvas';
export const CANVAS_COLOR = '#e2412b';
export const CV = { data: null, error: '', at: 0, loading: null, detail: new Map() };

export const canvasOn = () => !!(getSettings().canvasBridge && getSettings().canvasKey);

export const TYPE_LABEL = {
  assignment: 'Assignment',
  quiz: 'Quiz',
  discussion_topic: 'Discussion',
  wiki_page: 'Page to read',
  calendar_event: 'Class event',
  planner_note: 'Canvas note',
  assessment_request: 'Peer review',
};

/** "georgetown.instructure.com/courses/1" → "https://georgetown.instructure.com" */
export function cleanCanvasUrl(s) {
  s = (s || '').trim();
  if (!s) return '';
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).origin;
  } catch {
    return '';
  }
}

/** The private key the bridge checks. Made once per connection. */
export function canvasKey() {
  let k = getSettings().canvasKey;
  if (!k) {
    const b = crypto.getRandomValues(new Uint8Array(24));
    k = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    setSettings({ canvasKey: k });
  }
  return k;
}

/** The bridge script with this student's Canvas address and key filled in. */
export const bridgeScript = (canvasUrl) => BRIDGE.replace('__CANVAS_URL__', cleanCanvasUrl(canvasUrl) || 'https://YOUR-SCHOOL.instructure.com').replace('__KEY__', canvasKey());

/** A web-app address from Apps Script → Deploy, or an explanation of what's wrong with it. */
export function checkBridgeUrl(u) {
  u = (u || '').trim();
  if (/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec\/?$/.test(u)) return { ok: true, url: u.replace(/\/$/, '') };
  if (/\/dev\/?$/.test(u)) return { ok: false, why: 'That is the test (/dev) address. Use the Web app URL from Deploy → New deployment, which ends in /exec.' };
  if (/script\.google\.com\/(home|d)\//.test(u)) return { ok: false, why: 'That is the editor’s address. Use the Web app URL you get after Deploy → New deployment (it ends in /exec).' };
  return { ok: false, why: 'Paste the Web app URL from Apps Script (https://script.google.com/macros/s/…/exec).' };
}

/** One request to the bridge. */
export async function callBridge(params, { url = getSettings().canvasBridge, key = getSettings().canvasKey, timeout = 45000 } = {}) {
  const u = new URL(url);
  u.searchParams.set('key', key);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  let r;
  try {
    r = await fetch(u, { signal: ctl.signal, redirect: 'follow', credentials: 'omit' });
  } catch (e) {
    throw new Error(
      e.name === 'AbortError'
        ? 'The bridge took too long to answer. Try again in a minute.'
        : "Couldn't reach your Canvas bridge. In Apps Script, check Deploy → Manage deployments: 'Who has access' must be Anyone (school Google accounts often can't choose that, so use your personal one).",
    );
  } finally {
    clearTimeout(t);
  }
  const text = await r.text();
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(
      /accounts\.google\.com|ServiceLogin|Sign in/i.test(text)
        ? "The bridge asked for a Google sign-in. In Apps Script → Deploy → Manage deployments, set 'Who has access' to Anyone."
        : /Script function not found: doGet/i.test(text)
          ? 'The bridge has no doGet: paste the whole script, save, and deploy a new version.'
          : `The bridge sent something unexpected (${r.status}). Deploy it again and paste the new /exec address.`,
    );
  }
  if (!j.ok) throw new Error(j.error || 'The bridge reported a problem.');
  return j;
}

// ---------- cache and refresh ----------

export function loadCachedCanvas() {
  if (CV.data || !canvasOn()) return apply();
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || 'null');
    if (c?.data) {
      CV.data = c.data;
      CV.at = c.at || 0;
    }
  } catch {}
  apply();
}

/** Fetch fresh data unless what we have is newer than maxAge. Never throws: errors land in CV.error. */
export function refreshCanvas({ force = false, maxAge = 20 * 60000 } = {}) {
  if (!canvasOn()) return Promise.resolve(null);
  if (!CV.data) loadCachedCanvas();
  if (!force && CV.at && Date.now() - CV.at < maxAge) return Promise.resolve(CV.data);
  if (CV.loading) return CV.loading;
  CV.loading = (async () => {
    try {
      const j = await callBridge({ action: 'all' });
      CV.data = j;
      CV.at = Date.now();
      CV.error = '';
      CV.detail.clear();
      try {
        localStorage.setItem(CACHE, JSON.stringify({ at: CV.at, data: j }));
      } catch {}
      apply();
    } catch (e) {
      CV.error = e.message;
    } finally {
      CV.loading = null;
      document.dispatchEvent(new CustomEvent('cnt-canvas-state'));
    }
    return CV.data;
  })();
  return CV.loading;
}

export function forgetCanvas() {
  CV.data = null;
  CV.at = 0;
  CV.error = '';
  CV.detail.clear();
  try {
    localStorage.removeItem(CACHE);
  } catch {}
  setSettings({ canvasBridge: '', canvasKey: '', canvasMap: {}, canvasDone: [] });
  apply();
}

// ---------- matching Canvas courses to the app's courses ----------

const codeOf = (s) => {
  const m = (s || '').toUpperCase().match(/\b([A-Z]{2,5})[\s-]*(\d{3,4})/);
  return m ? m[1] + m[2] : '';
};
const STOP = new Set(['the', 'and', 'for', 'of', 'to', 'in', 'an', 'a', 'intro', 'introduction', 'course', 'section', 'fall', 'spring', 'summer']);
const words = (s) => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

function autoMatch(cc) {
  const code = codeOf(cc.code) || codeOf(cc.name);
  let best = null;
  let bestScore = 0;
  for (const c of H.courses) {
    if (code && codeOf(c.name) === code) return c;
    const mine = words(c.name);
    if (!mine.length) continue;
    const theirs = new Set(words(`${cc.name} ${cc.code}`));
    const s = mine.filter((w) => theirs.has(w)).length / mine.length;
    if (s > bestScore) [best, bestScore] = [c, s];
  }
  return bestScore >= 0.6 ? best : null;
}

/** The app course a Canvas course belongs to (the student's choice, or a guess by name and code). */
export function hubCourseFor(canvasCourseId) {
  if (canvasCourseId == null) return null;
  const pick = getSettings().canvasMap?.[canvasCourseId];
  if (pick === '-') return null;
  if (pick) return H.courses.find((c) => c.id === pick) || null;
  const cc = canvasCourses().find((c) => String(c.id) === String(canvasCourseId));
  return cc ? autoMatch(cc) : null;
}
export const autoMatchFor = (cc) => autoMatch(cc);

export const canvasCourses = () => CV.data?.courses || [];
/** The Canvas course linked to one of the app's courses. */
export const canvasCourseOf = (hubCourseId) => canvasCourses().find((cc) => hubCourseFor(cc.id)?.id === hubCourseId) || null;

// ---------- turning bridge data into calendar entries ----------

const status = (i) => (i.excused ? 'Excused' : i.graded ? 'Graded' : i.submitted ? (i.late ? 'Submitted late' : 'Submitted') : i.missing ? 'Missing' : '');

/** Fill H.canvas with calendar-ready entries. Tasks are all-day on their due day, with the due time in `sub`. */
export function apply() {
  if (!canvasOn() || !CV.data) {
    H.canvas = [];
    return;
  }
  H.canvas = (CV.data.items || [])
    .filter((i) => i.due && i.title)
    .map((i) => {
      const due = new Date(i.due);
      const task = i.type !== 'calendar_event';
      const course = hubCourseFor(i.courseId);
      const st = status(i);
      const start = task ? startOfDay(due) : due;
      return {
        id: i.id,
        type: i.type,
        task,
        title: i.title,
        due,
        start,
        end: task ? addDays(start, 1) : i.end ? new Date(i.end) : new Date(due.getTime() + 3600000),
        allDay: task,
        courseId: course?.id,
        course: course?.name || i.course || '',
        color: course?.color || CANVAS_COLOR,
        typeLabel: TYPE_LABEL[i.type] || 'Canvas',
        status: st,
        sub: `Canvas ${TYPE_LABEL[i.type] || ''}${task ? ` · due ${fmtTime(due)}` : ''}${st ? ` · ${st}` : ''}`.replace('  ', ' '),
        finished: !!(i.submitted || i.graded || i.excused || i.done),
        missing: !!i.missing && !i.submitted,
        points: i.points,
        url: i.url,
      };
    })
    .filter((x) => !isNaN(x.due));
}

/** Announcements from the last `days` days, newest first, with their app course. */
export function canvasAnnouncements(days = 4) {
  const since = Date.now() - days * 864e5;
  return (CV.data?.announcements || [])
    .filter((a) => a.posted && new Date(a.posted).getTime() >= since)
    .map((a) => {
      const course = hubCourseFor(a.courseId);
      const cc = canvasCourses().find((c) => String(c.id) === String(a.courseId));
      return { ...a, when: new Date(a.posted), course: course?.name || cc?.name || '', color: course?.color || CANVAS_COLOR };
    })
    .sort((a, b) => b.when - a.when);
}

/** One course in detail (assignment groups and every assignment with the student's score), cached for 10 min. */
export async function canvasCourseDetail(canvasCourseId) {
  const hit = CV.detail.get(String(canvasCourseId));
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.data;
  const data = await callBridge({ action: 'course', id: canvasCourseId });
  CV.detail.set(String(canvasCourseId), { at: Date.now(), data });
  return data;
}
