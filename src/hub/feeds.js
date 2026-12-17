// Event feeds: campus and department event lists (iCal, RSS/Atom, Localist calendars, or event
// pages with schema.org data) gathered into one list in the hub.
//
// The app runs in the browser with no server, so it can read a site directly only when the site
// allows it (CORS). For sites that don't, the GitHub Pages build fetches the feeds listed in
// feeds.json every few hours and publishes a copy next to the app (feeds/index.json); the app
// falls back to that copy.
import { getSettings, setSettings } from '../settings.js';
import { uid } from '../store.js';
import { logEvent } from '../diag.js';
import { PALETTE, ymd } from './data.js';

export const F = { events: [], errors: {}, loading: false, loadedAt: 0 };
const CACHE = 'cnt-feeds-cache';
const MAX_PER_FEED = 400;

export const feeds = () => getSettings().feeds || [];

// Georgetown's event lists, ready to add with one click.
const GU = 'https://events.georgetown.edu/live/ical/events';
export const PRESETS = [
  { name: 'Georgetown events', url: GU, about: 'Everything on the university calendar (events.georgetown.edu)', starter: true },
  { name: 'HoyaLink clubs', url: 'https://georgetown.campusgroups.com/rss_events', about: 'Student clubs and organizations on HoyaLink', starter: true },
  { name: 'Student events', url: `${GU}/category/Student%20Events`, about: 'Only events marked for students' },
  { name: 'Careers', url: `${GU}/category/Career`, about: 'Career talks, fairs and recruiting' },
  { name: 'Lectures', url: `${GU}/category/Lecture`, about: 'Talks and guest lectures' },
  { name: 'Social', url: `${GU}/category/Social`, about: 'Socials and receptions' },
  { name: 'Registrar dates', url: `${GU}/group/University%20Registrar`, about: 'Add/drop, registration and exam dates' },
  { name: 'School of Foreign Service', url: `${GU}/group/School%20of%20Foreign%20Service`, about: 'SFS events' },
  { name: 'McCourt School', url: `${GU}/group/McCourt%20School%20of%20Public%20Policy`, about: 'McCourt School of Public Policy' },
  { name: 'Global Human Development', url: `${GU}/group/Global%20Human%20Development%20Program`, about: 'GHD program events' },
];

/** First time the Events page opens: start with the Georgetown calendar and HoyaLink. */
export function seedFeeds() {
  if (getSettings().feedsSeeded) return false;
  setSettings({ feedsSeeded: true });
  if (feeds().length) return false;
  for (const p of PRESETS.filter((x) => x.starter)) addFeed(p);
  return true;
}
export const shownFeeds = () => feeds().filter((f) => f.show !== false);

export function saveFeeds(list) {
  setSettings({ feeds: list });
  document.dispatchEvent(new CustomEvent('cnt-hub-changed', { detail: { type: 'feeds' } }));
}

export function addFeed({ url, name }) {
  const list = feeds();
  const clean = url.trim().replace(/^webcal:/i, 'https:');
  if (list.some((f) => f.url === clean)) return null;
  const f = { id: uid(), url: clean, name: name?.trim() || hostName(clean), color: PALETTE[(list.length + 5) % PALETTE.length], show: true };
  saveFeeds([...list, f]);
  return f;
}

export const hostName = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

// ---------- cache (this device) ----------

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || '{}');
    for (const v of Object.values(c)) for (const e of v.events || []) ((e.start = new Date(e.start)), (e.end = e.end ? new Date(e.end) : null));
    return c;
  } catch {
    return {};
  }
}
function writeCache(c) {
  try {
    localStorage.setItem(CACHE, JSON.stringify(c));
  } catch {
    // Storage full: keep only the newest feeds' events.
    try {
      localStorage.removeItem(CACHE);
    } catch {}
  }
}

/** Events from the cache, at once (before any network). */
export function loadCachedFeeds() {
  const c = readCache();
  // The same event can be in several lists (e.g. all Georgetown events and Careers): show it once, under the
  // smaller (more specific) list, and keep it under each list's filter chip.
  const list = shownFeeds().sort((a, b) => (c[a.id]?.events?.length || 0) - (c[b.id]?.events?.length || 0));
  const seen = new Map();
  F.events = [];
  for (const f of list)
    for (const e of c[f.id]?.events || []) {
      const key = `${e.title.trim().toLowerCase()}|${+e.start}`;
      const first = seen.get(key);
      if (first) {
        first.also.push(f.id);
        continue;
      }
      const ev = { ...e, feedId: f.id, feed: f.name, color: f.color, also: [] };
      seen.set(key, ev);
      F.events.push(ev);
    }
  F.loadedAt = Math.max(0, ...Object.values(c).map((v) => v.at || 0));
  return F.events;
}

// ---------- fetching ----------

let published = null; // feeds/index.json from the site build
async function publishedCopy(url) {
  if (published === null) {
    published = await fetch('./feeds/index.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  const entry = published[url];
  if (!entry) return null;
  const r = await fetch(`./feeds/${entry.file}`, { cache: 'no-cache' });
  return r.ok ? { text: await r.text(), via: 'site', at: entry.at } : null;
}

async function getText(url) {
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!r.ok) throw Object.assign(new Error(`${r.status} ${r.statusText}`), { status: r.status });
    return { text: await r.text(), via: 'direct', type: r.headers.get('content-type') || '' };
  } catch (e) {
    const copy = await publishedCopy(url).catch(() => null);
    if (copy) return copy;
    throw e.status ? e : Object.assign(new Error('blocked'), { blocked: true });
  }
}

/** Read one feed into events [{ id, title, start, end, allDay, place, link, notes, image }]. */
export async function readFeed(feed) {
  const url = feed.url;
  // A Localist calendar (many universities): its JSON API has the most detail.
  const localist = /\/api\/2\/events/.test(url) ? url : null;
  if (localist) return parseLocalistPages(url);
  const got = await getText(url);
  try {
    return await parseText(feed, got.text.trim());
  } catch (e) {
    // Read directly but not usable (e.g. a login or error page): try the site build's copy.
    const copy = got.via === 'direct' ? await publishedCopy(url).catch(() => null) : null;
    if (copy) return parseText(feed, copy.text.trim());
    throw e;
  }
}

async function parseText(feed, text) {
  const url = feed.url;
  if (/^BEGIN:VCALENDAR/i.test(text)) return parseIcs(text);
  if (/^[[{]/.test(text)) {
    const j = JSON.parse(text);
    if (j.events) return parseLocalist(j);
    throw new Error('Unknown JSON format.');
  }
  if (/<rss[\s>]|<feed[\s>]|<rdf:RDF/i.test(text.slice(0, 2000))) return parseRss(text);
  if (/<html|<!doctype html/i.test(text.slice(0, 2000))) {
    const ld = parseJsonLd(text);
    if (ld.length) return ld;
    // A page from a Localist calendar: use its API instead.
    if (/localist/i.test(text)) {
      const api = `${new URL(url).origin}/api/2/events?days=90&pp=100`;
      return parseLocalistPages(api);
    }
    const alt = /<link[^>]+type="(?:application\/rss\+xml|application\/atom\+xml|text\/calendar)"[^>]*href="([^"]+)"/i.exec(text)?.[1];
    if (alt) return readFeed({ ...feed, url: new URL(alt.replace(/&amp;/g, '&'), url).href });
    throw new Error('No events found on this page. Look for an "iCal", "Subscribe" or "RSS" link on the site and add that instead.');
  }
  throw new Error('Not a calendar or feed.');
}

async function parseLocalistPages(url) {
  const out = [];
  const u = new URL(url);
  if (!u.searchParams.has('pp')) u.searchParams.set('pp', '100');
  if (!u.searchParams.has('days')) u.searchParams.set('days', '90');
  for (let page = 1; page <= 4; page++) {
    u.searchParams.set('page', String(page));
    const got = await getText(u.href);
    const j = JSON.parse(got.text);
    out.push(...parseLocalist(j));
    if (!j.page || page >= (j.page.total || 1)) break;
  }
  return out;
}

export function parseLocalist(j) {
  const out = [];
  for (const { event: e } of j.events || []) {
    if (!e) continue;
    for (const { event_instance: i } of e.event_instances || [{ event_instance: { start: e.first_date, all_day: true } }]) {
      if (!i?.start) continue;
      out.push({
        id: `${e.id}:${i.id || i.start}`,
        title: e.title,
        start: new Date(i.start),
        end: i.end ? new Date(i.end) : null,
        allDay: !!i.all_day,
        place: [e.location_name, e.room_number].filter(Boolean).join(', ') || (e.experience === 'virtual' ? 'Online' : ''),
        link: e.localist_url || e.url || '',
        notes: (e.description_text || '').slice(0, 1200),
        image: e.photo_url || '',
        tags: [...(e.filters?.event_types || []).map((t) => t.name), ...(e.departments || []).map((d) => d.name)].slice(0, 6),
      });
    }
  }
  return out;
}

// --- iCal ---
function icsDate(v, params = '') {
  if (!v) return null;
  if (/VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(v)) return { date: new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8)), allDay: true };
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '0', z] = m;
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  const tz = /TZID=("?)([^;:"]+)\1/.exec(params)?.[2];
  return { date: tz ? zoned([+y, +mo, +d, +h, +mi, +s], tz) : new Date(+y, +mo - 1, +d, +h, +mi, +s), allDay: false };
}

/** A wall-clock time in a named time zone (e.g. 4 pm in America/New_York) as a Date. */
function zoned([y, mo, d, h, mi, s], tz) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    const offset = (t) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, +x.value]));
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
    };
    let t = wall - offset(wall);
    t = wall - offset(t);
    return new Date(t);
  } catch {
    return new Date(y, mo - 1, d, h, mi, s); // unknown zone: take it as local time
  }
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unesc = (s) =>
  s
    .replace(/\\n/gi, '\n')
    .replace(/\\([,;\\])/g, '$1')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ENT[n])
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

export function parseIcs(text) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT' && ev) {
      const s = icsDate(ev.DTSTART?.v, ev.DTSTART?.p);
      if (s && ev.STATUS?.v !== 'CANCELLED') {
        const e = icsDate(ev.DTEND?.v, ev.DTEND?.p);
        out.push({
          id: ev.UID?.v || `${ev.SUMMARY?.v}:${ev.DTSTART.v}`,
          title: unesc(ev.SUMMARY?.v || '(no title)'),
          start: s.date,
          end: e?.date || null,
          allDay: s.allDay,
          place: unesc(ev.LOCATION?.v || ''),
          link: ev.URL?.v || /https?:\/\/\S+/.exec(unesc(ev.DESCRIPTION?.v || ''))?.[0] || '',
          notes: unesc(ev.DESCRIPTION?.v || '').slice(0, 1200),
          tags: ev.CATEGORIES ? unesc(ev.CATEGORIES.v).split(',').map((t) => t.trim()).slice(0, 6) : [],
          image: ev['X-LIVEWHALE-IMAGE']?.v || '',
        });
      }
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const [name, ...params] = line.slice(0, i).split(';');
      if (!ev[name]) ev[name] = { v: line.slice(i + 1), p: params.join(';') };
    }
  }
  return out;
}

// --- RSS / Atom ---
export function parseRss(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const items = [...doc.querySelectorAll('item, entry')];
  const pick = (el, names) => {
    for (const n of names) {
      const x = [...el.children].find((c) => c.localName.toLowerCase() === n.toLowerCase());
      if (x?.textContent?.trim()) return x.textContent.trim();
    }
    return '';
  };
  const out = [];
  for (const it of items) {
    // HoyaLink (CampusGroups) uses eventStartDateTime etc.
    const startTxt = pick(it, ['eventstartdatetime', 'startdate', 'start', 'dtstart', 'event_date', 'begin']);
    const endTxt = pick(it, ['eventenddatetime', 'enddate', 'end', 'dtend']);
    let start = startTxt ? new Date(startTxt) : null;
    const descHtml = pick(it, ['description', 'summary', 'content', 'encoded']);
    const desc = new DOMParser().parseFromString(descHtml, 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    if (!start || isNaN(start)) start = dateFromText(desc) || dateFromText(pick(it, ['title']));
    if (!start || isNaN(start)) {
      const pub = new Date(pick(it, ['pubDate', 'published', 'updated', 'date']));
      if (isNaN(pub)) continue;
      start = pub;
    }
    const linkEl = [...it.children].find((c) => c.localName === 'link');
    out.push({
      id: pick(it, ['guid', 'id']) || `${pick(it, ['title'])}:${start.getTime()}`,
      title: pick(it, ['title']) || '(no title)',
      start,
      end: endTxt && !isNaN(new Date(endTxt)) ? new Date(endTxt) : null,
      allDay: pick(it, ['alldayevent']) === '1' || (!startTxt && start.getHours() === 0 && start.getMinutes() === 0),
      place: pick(it, ['location', 'eventlocation', 'where']),
      host: pick(it, ['group']),
      link: linkEl?.getAttribute('href') || linkEl?.textContent?.trim() || '',
      notes: desc.slice(0, 1200),
      tags: [...new Set([...[...it.children].filter((c) => c.localName === 'category').map((c) => c.textContent.trim()), ...pick(it, ['eventtopics']).split(',').map((t) => t.trim())])].filter(Boolean).slice(0, 6),
    });
  }
  return out;
}

/** A date written in text: "Thursday, March 14, 2027 4:00 PM", "Mar 14 at 4pm". */
function dateFromText(t) {
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?(?:[^\d]{0,12}?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.))?/i.exec(t || '');
  if (!m) return null;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const now = new Date();
  let y = m[3] ? +m[3] : now.getFullYear();
  let h = m[4] ? +m[4] % 12 : 0;
  if (m[6] && /p/i.test(m[6])) h += 12;
  const d = new Date(y, months.indexOf(m[1].toLowerCase().slice(0, 3)), +m[2], h, m[5] ? +m[5] : 0);
  if (!m[3] && d < new Date(now - 60 * 864e5)) d.setFullYear(y + 1);
  return d;
}

// --- event pages with schema.org data ---
export function parseJsonLd(html) {
  const out = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return x.forEach(walk);
    const type = [].concat(x['@type'] || []);
    if (type.some((t) => /Event$/.test(t)) && x.startDate) {
      const start = new Date(x.startDate);
      if (!isNaN(start))
        out.push({
          id: x['@id'] || x.url || `${x.name}:${x.startDate}`,
          title: x.name || '(no title)',
          start,
          end: x.endDate ? new Date(x.endDate) : null,
          allDay: /^\d{4}-\d{2}-\d{2}$/.test(x.startDate),
          place: typeof x.location === 'string' ? x.location : x.location?.name || x.location?.address?.streetAddress || '',
          link: x.url || '',
          notes: (typeof x.description === 'string' ? x.description : '').replace(/<[^>]+>/g, ' ').slice(0, 1200),
          image: [].concat(x.image || [])[0]?.url || [].concat(x.image || [])[0] || '',
        });
    }
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v);
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]));
    } catch {}
  }
  return out;
}

/** Refresh every shown feed (at most every `maxAge` ms unless forced). */
export async function refreshFeeds({ force = false, maxAge = 3 * 3600000 } = {}) {
  if (F.loading) return;
  const list = shownFeeds();
  if (!list.length) return (F.events = []);
  const cache = readCache();
  const stale = list.filter((f) => force || !cache[f.id] || Date.now() - cache[f.id].at > maxAge);
  if (!stale.length) return loadCachedFeeds();
  F.loading = true;
  document.dispatchEvent(new CustomEvent('cnt-feeds-state'));
  const from = new Date(Date.now() - 864e5);
  await Promise.all(
    stale.map(async (f) => {
      try {
        const evs = (await readFeed(f))
          .filter((e) => e.start >= from || (e.end && e.end >= from))
          .sort((a, b) => a.start - b.start)
          .slice(0, MAX_PER_FEED);
        cache[f.id] = { at: Date.now(), events: evs };
        delete F.errors[f.id];
      } catch (e) {
        F.errors[f.id] = e.blocked
          ? 'This site does not let other web pages read its events directly. Ask me (or add the link to feeds.json in the app repository) and the site build will fetch it for you every few hours.'
          : e.message;
        logEvent('feeds', f.url, e.message);
      }
    }),
  );
  // Forget the cache of feeds that were removed.
  for (const id of Object.keys(cache)) if (!feeds().some((f) => f.id === id)) delete cache[id];
  writeCache(cache);
  F.loading = false;
  loadCachedFeeds();
  document.dispatchEvent(new CustomEvent('cnt-feeds-state'));
  return F.events;
}

/** Hide an event (not interested). */
export function hideFeedEvent(e) {
  const hidden = new Set(getSettings().feedHidden || []);
  hidden.add(`${e.feedId}:${e.id}`);
  setSettings({ feedHidden: [...hidden].slice(-800) });
}
export const isHidden = (e) => (getSettings().feedHidden || []).includes(`${e.feedId}:${e.id}`);

/** Events in a range, for the calendar and lists. */
export function feedOccurrences(from, to) {
  return F.events
    .filter((e) => !isHidden(e) && e.start < to && (e.end || e.start) >= from)
    .map((e) => ({
      key: `f:${e.feedId}:${e.id}:${e.start.getTime()}`,
      kind: 'feed',
      title: e.title,
      sub: e.feed,
      start: e.start,
      end: e.end || new Date(e.start.getTime() + (e.allDay ? 864e5 : 3600000)),
      allDay: e.allDay,
      place: e.place,
      link: e.link,
      color: e.color,
      feedEvent: e,
    }));
}

/** The event as a hub event (so it lands in your calendar and Google Calendar). */
export function asHubEvent(e) {
  const t = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return {
    type: 'event',
    kind: 'event',
    title: e.title,
    date: ymd(e.start),
    start: e.allDay ? '' : t(e.start),
    end: e.allDay || !e.end ? '' : t(e.end),
    place: e.place || '',
    link: e.link || '',
    notes: e.notes ? e.notes.slice(0, 600) : '',
    rsvp: 'interested',
    fromFeed: `${e.feedId}:${e.id}`,
  };
}
