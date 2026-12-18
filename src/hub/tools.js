// The assistant's view of the hub: tools it can call to read the student's schedule, calendars, campus
// events, notes, grades and plans, and one tool to propose changes, which only happen once the student
// approves them on a card in the chat.
import { tokenize } from '../retrieval.js';
import { H, loadHub, loadNotes, occurrences, ymd, addDays, startOfDay, atTime, courseById, ofType, courseGrade, gpa, saveItem, EVENT_KINDS, meetingText, allTodos, term } from './data.js';
import { F, feeds, shownFeeds, loadCachedFeeds, refreshFeeds, hideFeedEvent, isHidden, asHubEvent } from './feeds.js';
import { enabled as gcalOn, fetchRange } from './gcal.js';

const day = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? atTime(s) : null);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const when = (o) => `${ymd(o.start)} ${o.start.toLocaleDateString('en-US', { weekday: 'short' })}${o.allDay ? ' (all day)' : ` ${hm(o.start)}${o.end ? `–${hm(o.end)}` : ''}`}`;
const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s || '');
const feedKey = (e) => `fe:${e.feedId}:${e.id}`;

const DATE = { type: 'string', description: 'A date as YYYY-MM-DD.' };

export const HUB_TOOLS = [
  {
    name: 'get_agenda',
    description:
      "The student's calendar for a date range: class meetings, activity meetings, their events, exams, deadlines and sign-ups, to-dos from their lecture notes (📌 lines and checkboxes with dates), Google Calendar events, and (optionally) events from the campus event lists they follow. Use it for anything about their week, free time, what's due, or planning. Ranges up to 62 days.",
    input_schema: {
      type: 'object',
      properties: {
        from: DATE,
        to: { type: 'string', description: 'Last day to include, YYYY-MM-DD.' },
        include_campus_events: { type: 'boolean', description: 'Also list events from the campus event lists (can be many). Default false.' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'find_campus_events',
    description:
      "Search the campus event lists the student follows (e.g. the Georgetown calendar, HoyaLink clubs) by topic words. Returns events with an id you can pass to propose_changes to add one to their calendar or hide it. Use it for 'what's on about X', 'anything with free food', 'career events this week'. With no query, lists upcoming events in the range.",
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic words, e.g. "economics development talk". Empty for everything.' },
        from: DATE,
        to: { type: 'string', description: 'Last day, YYYY-MM-DD. Default: 14 days from today.' },
        limit: { type: 'integer', description: 'Max results (default 25, max 60).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_notes',
    description:
      "Search all of the student's lecture notes (their own and the AI live notes), across every course, by words. Returns the best-matching lectures with an id and a snippet. Use read_lecture to read one in full.",
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string' }, course: { type: 'string', description: 'Optional course name to search within.' } },
      required: ['query'],
    },
  },
  {
    name: 'read_lecture',
    description: 'Read one lecture: its title, course, date and notes. Pass an id from search_notes or get_overview.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'get_overview',
    description:
      "The student's courses (class times, credits, exam date, running grade by category, recent lectures), GPA, activities (clubs, jobs… with times and open to-dos), registration plans for next term, and which calendars and event lists are connected. Use it for grades, 'what do I need on the final', registration and general questions about their setup.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_changes',
    description:
      "Propose changes to the student's calendar. Nothing changes until the student approves on a card in the chat (they can untick items); the result says what they approved. Actions: add_event (a new event, exam, deadline, sign-up, reminder or study block: needs title and date; start/end as HH:MM, leave empty for all-day), add_campus_event (add a campus list event by its id), hide_campus_event (hide a campus event they're not interested in). Put several related changes in one call. Never say something was added or hidden unless this tool's result says it was.",
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One short line shown above the changes, e.g. "Study blocks for your two exams".' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['add_event', 'add_campus_event', 'hide_campus_event'] },
              title: { type: 'string' },
              kind: { type: 'string', enum: ['event', 'exam', 'deadline', 'signup', 'reminder', 'study'] },
              date: DATE,
              start: { type: 'string', description: 'HH:MM (24h), empty for all-day.' },
              end: { type: 'string', description: 'HH:MM (24h).' },
              course: { type: 'string', description: 'Course name, if it belongs to one.' },
              place: { type: 'string' },
              notes: { type: 'string' },
              event_id: { type: 'string', description: 'For add_campus_event / hide_campus_event: the id from find_campus_events or get_agenda.' },
              reason: { type: 'string', description: 'Very short why, shown to the student.' },
            },
            required: ['action'],
          },
        },
      },
      required: ['summary', 'changes'],
    },
  },
];
export const HUB_TOOL_NAMES = new Set(HUB_TOOLS.map((t) => t.name));

export const TOOL_STATUS = {
  get_agenda: 'Looking at your calendar…',
  find_campus_events: 'Searching campus events…',
  search_notes: 'Searching your notes…',
  read_lecture: 'Reading a lecture…',
  get_overview: 'Looking at your courses and grades…',
  propose_changes: 'Waiting for your OK…',
};

/** Context the model needs to make sense of dates. */
export function hubContextLine() {
  const now = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const t = term();
  return `Right now it is ${now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${tz}).${t?.name ? ` Term: ${t.name}${t.start ? ` (${t.start} to ${t.end || '?'})` : ''}.` : ''} You can look at and (with the student's OK) change their schedule, calendar and campus events with your tools; look things up rather than guessing.`;
}

async function ready({ notes = false } = {}) {
  if (!H.loaded) await loadHub();
  if (notes || !H.notes.length) await loadNotes();
}
async function campusEvents() {
  if (!shownFeeds().length) return [];
  if (!F.events.length) loadCachedFeeds();
  await refreshFeeds().catch(() => {});
  return F.events.filter((e) => !isHidden(e));
}
const findCampus = (id) => F.events.find((e) => feedKey(e) === id);

function score(text, terms) {
  const toks = tokenize(text);
  const set = new Map();
  for (const t of toks) set.set(t, (set.get(t) || 0) + 1);
  return terms.reduce((a, t) => a + (set.has(t) ? 1 + Math.log(set.get(t)) : 0), 0);
}

/**
 * The tool runner. `confirm({summary, items})` shows the approval card and resolves with the indexes the
 * student approved (an empty array if they declined).
 */
export function hubTools({ confirm }) {
  const tools = {
    async get_agenda({ from, to, include_campus_events }) {
      await ready();
      const a = day(from) || startOfDay(new Date());
      let b = addDays(day(to) || addDays(a, 6), 1);
      if (b - a > 62 * 864e5) b = addDays(a, 62);
      if (gcalOn()) await fetchRange(a, b).catch(() => {});
      const rows = occurrences(a, b).map((o) => {
        const kind = o.kind === 'google' ? `google calendar (${o.calendar || o.sub})` : o.kind === 'todo' ? 'to-do' : EVENT_KINDS[o.kind]?.label.toLowerCase() || o.kind;
        return `- ${when(o)} | ${kind} | ${o.title}${o.sub && o.kind !== 'google' ? ` | ${o.sub}` : ''}${o.place ? ` | at ${o.place}` : ''}`;
      });
      const undated = allTodos({ days: 0 }).filter((t) => !t.date).slice(0, 15);
      let out = rows.length ? rows.join('\n') : 'Nothing on the calendar in this range.';
      if (undated.length) out += `\n\nOpen to-dos with no date:\n${undated.map((t) => `- ${t.text} (${t.where})`).join('\n')}`;
      if (include_campus_events) {
        const ev = (await campusEvents()).filter((e) => e.start < b && (e.end || e.start) >= a).slice(0, 80);
        out += `\n\nCampus events (${ev.length}):\n${ev.map((e) => `- ${when(e)} | ${e.title} | ${e.host || e.feed}${e.place ? ` | at ${e.place}` : ''} | id ${feedKey(e)}`).join('\n') || 'none'}`;
      }
      if (!gcalOn()) out += '\n\n(Google Calendar is not connected, so their Google events are not included.)';
      return out;
    },

    async find_campus_events({ query = '', from, to, limit = 25 }) {
      await ready();
      if (!shownFeeds().length) return 'The student has no campus event lists yet. They can add them in Home → Events → Calendars & feeds.';
      const a = day(from) || startOfDay(new Date());
      const b = addDays(day(to) || addDays(a, 13), 1);
      const terms = tokenize(query);
      const list = (await campusEvents())
        .filter((e) => e.start < b && (e.end || e.start) >= a)
        .map((e) => ({ e, s: terms.length ? score(`${e.title} ${e.title} ${(e.tags || []).join(' ')} ${e.host || ''} ${e.notes || ''}`, terms) : 1 }))
        .filter((x) => x.s > 0)
        .sort((x, y) => y.s - x.s || x.e.start - y.e.start)
        .slice(0, Math.min(60, limit || 25))
        .sort((x, y) => x.e.start - y.e.start);
      if (!list.length) return `No campus events match "${query}" between ${ymd(a)} and ${ymd(addDays(b, -1))}.`;
      const saved = new Set(H.items.filter((x) => x.type === 'event' && !x.deleted && x.fromFeed).map((x) => x.fromFeed));
      return list
        .map(({ e }) => `- id ${feedKey(e)} | ${when(e)} | ${e.title} | ${e.host || e.feed}${e.place ? ` | at ${e.place}` : ''}${e.tags?.length ? ` | ${e.tags.join(', ')}` : ''}${saved.has(`${e.feedId}:${e.id}`) ? ' | ALREADY IN THEIR CALENDAR' : ''}${e.notes ? `\n  ${clip(e.notes.replace(/\s+/g, ' '), 220)}` : ''}`)
        .join('\n');
    },

    async search_notes({ query, course }) {
      await ready({ notes: true });
      const terms = tokenize(query);
      const c = course ? H.courses.find((x) => x.name.toLowerCase().includes(course.toLowerCase())) : null;
      const hits = H.notes
        .filter((n) => !c || n.courseId === c.id)
        .map((n) => {
          const text = `${n.content || ''}\n${n.aiNotes || ''}`;
          return { n, text, s: score(`${n.title} ${n.title} ${text}`, terms) };
        })
        .filter((x) => x.s > 0)
        .sort((x, y) => y.s - x.s)
        .slice(0, 8);
      if (!hits.length) return `No lecture notes mention "${query}".`;
      return hits
        .map(({ n, text }) => {
          const low = text.toLowerCase();
          const at = Math.max(0, Math.min(...terms.map((t) => low.indexOf(t)).filter((i) => i >= 0), low.length) - 150);
          return `- id ${n.id} | ${courseById(n.courseId)?.name || '?'} | ${n.title || 'Untitled'} | ${n.date || ''}\n  …${clip(text.slice(at, at + 400).replace(/\s+/g, ' '), 400)}`;
        })
        .join('\n');
    },

    async read_lecture({ id }) {
      await ready({ notes: true });
      const n = H.notes.find((x) => x.id === id);
      if (!n) return 'No lecture with that id.';
      return `${n.title || 'Untitled'} · ${courseById(n.courseId)?.name || ''} · ${n.date || ''}\n\n<my_notes>\n${clip(n.content || '(empty)', 30000)}\n</my_notes>${n.aiNotes ? `\n\n<ai_live_notes>\n${clip(n.aiNotes, 15000)}\n</ai_live_notes>` : ''}`;
    },

    async get_overview() {
      await ready({ notes: true });
      const g = gpa();
      const parts = [];
      for (const c of H.courses) {
        const gr = courseGrade(c);
        const lectures = H.notes.filter((n) => n.courseId === c.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        parts.push(
          [
            `## ${c.name}${c.credits ? ` (${c.credits} credits)` : ''}`,
            c.meetings?.length ? `Class times: ${c.meetings.map(meetingText).join('; ')}` : 'No class times set.',
            c.examDate ? `Exam: ${c.examDate}` : '',
            gr.count
              ? `Running grade: ${gr.pct?.toFixed(1)}% ${gr.letter}${gr.byCat.length ? ` · ${gr.byCat.map((x) => `${x.cat.name} (weight ${x.cat.weight}%): ${x.pct == null ? 'no grades yet' : `${x.pct.toFixed(1)}% from ${x.n}`}`).join('; ')}` : ''}`
              : c.grading?.categories?.length
                ? `Grading: ${c.grading.categories.map((x) => `${x.name} ${x.weight}%`).join(', ')}; no grades entered yet.`
                : '',
            c.grading?.target ? `Aiming for: ${c.grading.target}` : '',
            lectures.length ? `Lectures (${lectures.length}): ${lectures.slice(0, 6).map((n) => `${n.title || 'Untitled'} [${n.date || ''}, id ${n.id}]`).join('; ')}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
      parts.push(`## GPA\n${g.term != null ? `Term ${g.term.toFixed(2)} over ${g.credits} credits${g.cumulative != null ? `; cumulative ${g.cumulative.toFixed(2)}` : ''}` : 'Not enough grades and credits for a GPA yet.'}`);
      const acts = ofType('activity');
      if (acts.length)
        parts.push(`## Activities\n${acts.map((a) => `- ${a.name} (${a.kind}${a.role ? `, ${a.role}` : ''})${a.meetings?.length ? `: ${a.meetings.map(meetingText).join('; ')}` : ''}${(a.todos || []).filter((t) => !t.done).length ? ` · to-dos: ${a.todos.filter((t) => !t.done).map((t) => t.text + (t.due ? ` (due ${t.due})` : '')).join('; ')}` : ''}`).join('\n')}`);
      const plans = ofType('plan');
      if (plans.length) parts.push(`## Registration plans\n${plans.map((p) => clip(JSON.stringify(p, (k, v) => (['id', 'updatedAt', 'createdAt', 'type', 'gcal'].includes(k) ? undefined : v)), 4000)).join('\n')}`);
      parts.push(`## Connected\nGoogle Calendar: ${gcalOn() ? 'on' : 'off'}. Campus event lists: ${feeds().map((f) => f.name).join(', ') || 'none'}.`);
      return parts.join('\n\n');
    },

    async propose_changes({ summary = '', changes = [] }) {
      await ready();
      const items = [];
      for (const ch of changes.slice(0, 30)) {
        if (ch.action === 'add_event') {
          if (!ch.title || !day(ch.date)) {
            items.push({ ch, invalid: 'needs a title and a YYYY-MM-DD date' });
            continue;
          }
          const course = ch.course ? H.courses.find((c) => c.name.toLowerCase() === ch.course.toLowerCase()) || H.courses.find((c) => c.name.toLowerCase().includes(ch.course.toLowerCase())) : null;
          const kind = ch.kind && EVENT_KINDS[ch.kind] ? ch.kind : 'event';
          const ok = (t) => (/^\d{1,2}:\d{2}$/.test(t || '') ? t.padStart(5, '0') : '');
          const item = { type: 'event', kind, title: ch.title.trim(), date: ch.date, start: ok(ch.start), end: ok(ch.end), place: ch.place || '', notes: ch.notes || '', courseId: course?.id || '' };
          items.push({ ch, item, label: `${EVENT_KINDS[kind].label}: ${item.title}`, when: `${ymd(atTime(item.date))} ${atTime(item.date).toLocaleDateString('en-US', { weekday: 'short' })}${item.start ? ` ${item.start}${item.end ? `–${item.end}` : ''}` : ''}`, sub: [course?.name, item.place].filter(Boolean).join(' · ') });
        } else {
          const e = findCampus(ch.event_id || '');
          if (!e) {
            items.push({ ch, invalid: `no campus event with id ${ch.event_id}` });
            continue;
          }
          const add = ch.action === 'add_campus_event';
          items.push({ ch, e, add, label: `${add ? 'Add to calendar' : 'Hide'}: ${e.title}`, when: when(e), sub: [e.host || e.feed, e.place].filter(Boolean).join(' · ') });
        }
      }
      const valid = items.filter((x) => !x.invalid);
      const bad = items.filter((x) => x.invalid).map((x) => `- ${x.ch.title || x.ch.event_id || x.ch.action}: ${x.invalid}`);
      if (!valid.length) return `Nothing to propose. Problems:\n${bad.join('\n')}`;
      const approved = new Set(await confirm({ summary, items: valid.map((x) => ({ label: x.label, when: x.when, sub: x.sub, reason: x.ch.reason || '' })) }));
      const done = [];
      const skipped = [];
      for (const [i, x] of valid.entries()) {
        if (!approved.has(i)) {
          skipped.push(x.label);
          continue;
        }
        if (x.item) await saveItem(x.item);
        else if (x.add) await saveItem(asHubEvent(x.e));
        else hideFeedEvent(x.e);
        done.push(x.label);
      }
      if (done.length) document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: { type: 'assistant' } }));
      return [done.length ? `The student approved and these were done:\n${done.map((l) => `- ${l}`).join('\n')}` : 'The student did not approve any of the changes. Nothing was changed.', skipped.length && done.length ? `Not approved (not done):\n${skipped.map((l) => `- ${l}`).join('\n')}` : '', bad.length ? `Could not be proposed:\n${bad.join('\n')}` : '']
        .filter(Boolean)
        .join('\n\n');
    },
  };
  return {
    run: async (name, input) => {
      const fn = tools[name];
      if (!fn) throw new Error(`Unknown tool ${name}`);
      return { content: await fn(input || {}) };
    },
  };
}
