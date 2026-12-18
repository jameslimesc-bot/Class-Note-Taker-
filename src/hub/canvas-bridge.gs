/**
 * Class Note Taker: Canvas bridge (version 1)
 *
 * This small script runs in YOUR Google account. It reads your Canvas (what's due, announcements,
 * grades) with your Canvas access token and hands it to Class Note Taker. Canvas doesn't let web apps
 * read it straight from the browser; a script on Google's servers can.
 *
 * Your token stays here, in your own Google account. Class Note Taker only stores this script's web-app
 * address and the private KEY below, which it sends with every request. Anyone without the key gets nothing.
 * The script only reads from Canvas. It never changes or submits anything.
 */

const CANVAS_URL = '__CANVAS_URL__';
const CANVAS_TOKEN = 'PASTE_YOUR_CANVAS_TOKEN_HERE'; // ← paste the token from Canvas between the quotes
const KEY = '__KEY__';

const VERSION = 1;

function doGet(e) {
  const p = (e && e.parameter) || {};
  let out;
  try {
    if (p.key !== KEY) throw new Error('Wrong key. Copy the script again from Class Note Taker, or reconnect.');
    if (!CANVAS_TOKEN || CANVAS_TOKEN.indexOf('PASTE_') === 0) throw new Error('No Canvas token yet: paste it into CANVAS_TOKEN near the top of the script, save, and deploy a new version.');
    const action = ACTIONS[p.action || 'all'];
    if (!action) throw new Error('Unknown action ' + p.action);
    out = Object.assign({ ok: true, version: VERSION, at: new Date().toISOString() }, action(p));
  } catch (err) {
    out = { ok: false, version: VERSION, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

const ACTIONS = {
  /** Everything the hub shows: you, your courses with current grades, what's due, announcements. */
  all(p) {
    const range = dates(p);
    const me = api('users/self/profile');
    const courses = getCourses();
    const items = getPlanner(range);
    const announcements = getAnnouncements(courses, p);
    return { me: { name: me.short_name || me.name || '' }, courses, items, announcements, from: range.from, to: range.to };
  },
  /** One course in detail: assignment groups (weights) and every assignment with your score. */
  course(p) {
    const id = String(p.id || '').replace(/\D/g, '');
    if (!id) throw new Error('Which course? Pass id.');
    const groups = api('courses/' + id + '/assignment_groups').map((g) => ({ id: g.id, name: g.name, weight: g.group_weight }));
    const assignments = api('courses/' + id + '/assignments?include[]=submission&order_by=due_at', 4).map((a) => {
      const s = a.submission || {};
      return {
        id: a.id,
        name: a.name,
        due: a.due_at,
        points: a.points_possible,
        group: a.assignment_group_id,
        score: s.score == null ? null : s.score,
        grade: s.grade == null ? null : s.grade,
        submitted: !!s.submitted_at,
        missing: !!s.missing,
        late: !!s.late,
        excused: !!s.excused,
        url: a.html_url,
      };
    });
    return { course: id, groups, assignments };
  },
  /** A quick check that the key and token work. */
  ping() {
    const me = api('users/self/profile');
    return { me: { name: me.short_name || me.name || '' } };
  },
};

function dates(p) {
  const day = 86400000;
  const ok = (s) => /^\d{4}-\d{2}-\d{2}/.test(s || '');
  const from = ok(p.from) ? p.from : new Date(Date.now() - 14 * day).toISOString().slice(0, 10);
  const to = ok(p.to) ? p.to : new Date(Date.now() + 75 * day).toISOString().slice(0, 10);
  return { from: from, to: to };
}

function getCourses() {
  return api('courses?enrollment_state=active&include[]=total_scores&include[]=term', 3)
    .filter((c) => c && c.name && !c.access_restricted_by_date)
    .map((c) => {
      const en = (c.enrollments || []).find((x) => /student/i.test(x.type || x.role || '')) || (c.enrollments || [])[0] || {};
      return {
        id: c.id,
        name: c.name,
        code: c.course_code || '',
        term: (c.term && c.term.name) || '',
        score: en.computed_current_score == null ? null : en.computed_current_score,
        grade: en.computed_current_grade || null,
        url: CANVAS_URL.replace(/\/+$/, '') + '/courses/' + c.id,
      };
    });
}

/** Assignments, quizzes, discussions, pages with a to-do date and calendar events, with your submission status. */
function getPlanner(range) {
  return api('planner/items?start_date=' + range.from + '&end_date=' + range.to, 6)
    .filter((it) => it.plannable_type !== 'announcement')
    .map((it) => {
      const pl = it.plannable || {};
      const s = it.submissions || {};
      return {
        id: it.plannable_type + ':' + it.plannable_id,
        type: it.plannable_type,
        title: pl.title || pl.name || '',
        due: it.plannable_date || pl.due_at || pl.todo_date || null,
        end: pl.end_at || null,
        courseId: it.course_id || null,
        course: it.context_name || '',
        points: pl.points_possible == null ? null : pl.points_possible,
        submitted: !!s.submitted,
        graded: !!s.graded,
        missing: !!s.missing,
        late: !!s.late,
        excused: !!s.excused,
        feedback: !!s.has_feedback,
        done: !!(it.planner_override && it.planner_override.marked_complete),
        url: abs(it.html_url),
      };
    });
}

function getAnnouncements(courses, p) {
  if (!courses.length) return [];
  const day = 86400000;
  const since = new Date(Date.now() - (Number(p.days) || 21) * day).toISOString().slice(0, 10);
  const codes = courses.map((c) => 'context_codes[]=course_' + c.id).join('&');
  return api('announcements?' + codes + '&start_date=' + since + '&end_date=' + new Date(Date.now() + day).toISOString().slice(0, 10), 2).map((a) => ({
    id: a.id,
    title: a.title || '',
    message: text(a.message).slice(0, 2500),
    posted: a.posted_at,
    courseId: Number(String(a.context_code || '').replace(/\D/g, '')) || null,
    author: (a.author && a.author.display_name) || '',
    url: abs(a.html_url || a.url),
  }));
}

/** GET from the Canvas API, following "next" pages (up to `pages`). */
function api(path, pages) {
  let url = CANVAS_URL.replace(/\/+$/, '') + '/api/v1/' + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'per_page=100';
  const out = [];
  for (let i = 0; url && i < (pages || 1); i++) {
    const r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + CANVAS_TOKEN }, muteHttpExceptions: true, followRedirects: true });
    const code = r.getResponseCode();
    if (code === 401) throw new Error('Canvas refused the token (401). It may have expired: make a new one in Canvas → Account → Settings, paste it in, and deploy a new version.');
    if (code === 403) throw new Error('Canvas said no (403) for ' + path.split('?')[0] + '.');
    if (code === 404) throw new Error('Canvas address not found (404). Check CANVAS_URL: ' + CANVAS_URL);
    if (code >= 400) throw new Error('Canvas error ' + code + ' for ' + path.split('?')[0] + '.');
    let body;
    try {
      body = JSON.parse(r.getContentText());
    } catch (e) {
      throw new Error('Canvas sent a page instead of data. Check CANVAS_URL (it should be the address you use for Canvas, like https://school.instructure.com).');
    }
    if (!Array.isArray(body)) return body;
    for (let j = 0; j < body.length; j++) out.push(body[j]);
    const h = r.getHeaders();
    const link = h.Link || h.link || '';
    const next = link.split(',').map((s) => s.match(/<([^>]+)>;\s*rel="next"/)).filter(Boolean)[0];
    url = next ? next[1] : null;
  }
  return out;
}

function abs(u) {
  if (!u) return '';
  return /^https?:/.test(u) ? u : CANVAS_URL.replace(/\/+$/, '') + u;
}

function text(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Run this once from the editor (▶ Run with "testSetup" selected) to check your token before deploying. */
function testSetup() {
  const r = JSON.parse(doGet({ parameter: { key: KEY, action: 'all' } }).getContent());
  Logger.log(r.ok ? 'Works! Hi ' + r.me.name + ': ' + r.courses.length + ' courses, ' + r.items.length + ' things on your planner.' : 'Problem: ' + r.error);
}
