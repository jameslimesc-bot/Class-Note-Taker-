// Events: every event list you follow (campus calendar, school and department pages, clubs) on one
// page, plus the "Calendars & feeds" window to choose Google calendars and add event lists.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { getSettings, setSettings } from '../settings.js';
import { H, saveItem, startOfDay, addDays, fmtTime, fmtDay, relDay, sameDay } from './data.js';
import { $, $$, esc, icon, dot } from './ui.js';
import { refreshHub } from './hub.js';
import { F, feeds, saveFeeds, addFeed, refreshFeeds, hideFeedEvent, isHidden, asHubEvent, hostName, PRESETS, loadCachedFeeds } from './feeds.js';
import { gcal, enabled as gcalOn, listCalendars, addAccount, syncCalendar } from './gcal.js';
import { canvasOn } from './canvas.js';

const ui = { q: '', feed: '', days: 30 };

const savedKey = (e) => `${e.feedId}:${e.id}`;
const savedSet = () => new Set(H.items.filter((x) => x.type === 'event' && !x.deleted && x.fromFeed).map((x) => x.fromFeed));

export function renderEvents(box) {
  const list = feeds();
  const d0 = startOfDay(new Date());
  const until = addDays(d0, ui.days);
  const q = ui.q.trim().toLowerCase();
  const saved = savedSet();
  const evs = F.events
    .filter((e) => !isHidden(e) && (e.end || e.start) >= d0 && e.start < until)
    .filter((e) => !ui.feed || e.feedId === ui.feed || e.also?.includes(ui.feed))
    .filter((e) => !q || `${e.title} ${e.place} ${e.notes} ${(e.tags || []).join(' ')} ${e.feed}`.toLowerCase().includes(q))
    .sort((a, b) => a.start - b.start);
  const days = [];
  for (const e of evs) {
    const d = startOfDay(e.start < d0 ? d0 : e.start);
    const last = days.at(-1);
    if (last && sameDay(last.d, d)) last.list.push(e);
    else days.push({ d, list: [e] });
  }
  const errs = list.filter((f) => F.errors[f.id]);
  box.innerHTML = `
    <div class="hub-head"><h2>Events</h2><span class="muted small">${F.loading ? 'Updating…' : F.loadedAt ? `Updated ${esc(fmtTime(new Date(F.loadedAt)))}` : ''}</span><span class="grow"></span>
      <button class="icon-btn" data-refresh title="Check the event lists now">${icon('refresh', 16)}</button>
      <button data-sources>${icon('settings', 14)} Calendars & feeds</button></div>
    ${
      list.length
        ? `<div class="ev-bar">
            <input type="search" id="evSearch" placeholder="Search events: talk, career, free food, economics…" value="${esc(ui.q)}" />
            <select id="evDays">${[[7, 'Next 7 days'], [30, 'Next 30 days'], [90, 'Next 3 months']].map(([v, l]) => `<option value="${v}" ${v === ui.days ? 'selected' : ''}>${l}</option>`).join('')}</select>
          </div>
          <div class="ev-chips"><button class="ev-chip ${ui.feed ? '' : 'on'}" data-feed="">All</button>${list
            .filter((f) => f.show !== false)
            .map((f) => `<button class="ev-chip ${ui.feed === f.id ? 'on' : ''}" data-feed="${f.id}">${dot(f.color)}${esc(f.name)}${F.errors[f.id] ? ` ${icon('warn', 12)}` : ''}</button>`)
            .join('')}</div>
          ${errs.length ? `<div class="hub-card warn-card">${icon('warn', 15)} <span>${errs.map((f) => `<b>${esc(f.name)}</b>: ${esc(F.errors[f.id])}`).join('<br>')}</span></div>` : ''}
          ${
            days.length
              ? days
                  .map(
                    ({ d, list: l }) => `<div class="ev-day"><div class="ev-date ${sameDay(d, d0) ? 'today' : ''}"><b>${d.getDate()}</b><span>${esc(fmtDay(d, { weekday: 'short', month: 'short' }))}</span></div><div class="ev-list">${l
                      .map(
                        (e) => `<div class="ev-item" data-ev="${esc(savedKey(e))}" tabindex="0">
                          <span class="occ-bar" style="background:${esc(e.color)}"></span>
                          <div class="ev-main"><b>${esc(e.title)}</b><small>${e.allDay ? 'All day' : esc(fmtTime(e.start))}${e.place ? ` · ${icon('place', 11)} ${esc(e.place)}` : ''} · ${esc(e.host || e.feed)}</small></div>
                          ${saved.has(savedKey(e)) ? `<span class="pill ok-pill">${icon('check', 11)} In my calendar</span>` : `<button class="icon-btn" data-add="${esc(savedKey(e))}" title="Add to my calendar">${icon('cal-plus', 16)}</button>`}
                          <button class="icon-btn" data-hide="${esc(savedKey(e))}" title="Not interested (hide)">${icon('x', 14)}</button>
                        </div>`,
                      )
                      .join('')}</div></div>`,
                  )
                  .join('')
              : `<p class="muted">${F.loading ? 'Loading events…' : q ? 'No events match your search.' : 'No upcoming events in these lists.'}</p>`
          }`
        : `<div class="hub-card"><p><b>All your event lists on one page.</b> Add the campus calendar, your school's and department's event pages, clubs, the career center… Events from all of them show here by day, and in your calendar. Add the ones you want to go to with one click.</p>
            <p class="muted small">Works with iCal (.ics) links, RSS feeds, university calendars (Localist) and most event pages.</p>
            <div class="card-foot"><button class="primary" data-sources>${icon('plus', 14)} Add an event list</button></div></div>`
    }`;

  $$('[data-sources]', box).forEach((b) => (b.onclick = () => sourcesDialog()));
  $('[data-refresh]', box).onclick = async () => {
    await refreshFeeds({ force: true });
    refreshHub();
  };
  const s = $('#evSearch', box);
  if (s) {
    s.oninput = () => {
      ui.q = s.value;
      const pos = s.selectionStart;
      refreshHub();
      const n = $('#evSearch');
      n?.focus();
      n?.setSelectionRange(pos, pos);
    };
  }
  $('#evDays', box)?.addEventListener('change', (e) => ((ui.days = Number(e.target.value)), refreshHub()));
  $$('[data-feed]', box).forEach((b) => (b.onclick = () => ((ui.feed = b.dataset.feed), refreshHub())));
  const find = (k) => F.events.find((e) => savedKey(e) === k);
  $$('[data-add]', box).forEach(
    (b) =>
      (b.onclick = async (ev) => {
        ev.stopPropagation();
        await addToCalendar(find(b.dataset.add));
      }),
  );
  $$('[data-hide]', box).forEach(
    (b) =>
      (b.onclick = (ev) => {
        ev.stopPropagation();
        const e = find(b.dataset.hide);
        hideFeedEvent(e);
        refreshHub();
        toast('Hidden.', { action: { label: 'Undo', run: () => (setSettings({ feedHidden: (getSettings().feedHidden || []).filter((x) => x !== savedKey(e)) }), refreshHub()) } });
      }),
  );
  $$('.ev-item', box).forEach((el) => {
    const open = () => feedEventDialog(find(el.dataset.ev));
    el.onclick = open;
    el.onkeydown = (e) => e.key === 'Enter' && open();
  });
}

async function addToCalendar(e) {
  if (!e) return;
  const item = await saveItem(asHubEvent(e));
  toast(`Added to your calendar${gcalOn() ? ' and Google Calendar' : ''}: ${item.title}`);
  refreshHub();
}

/** Details of one event from a list. */
export function feedEventDialog(e) {
  if (!e) return;
  const saved = savedSet().has(savedKey(e));
  const when = `${relDay(e.start)}, ${fmtDay(e.start, { month: 'long', day: 'numeric' })}${e.allDay ? '' : ` · ${fmtTime(e.start)}${e.end ? `–${fmtTime(e.end)}` : ''}`}`;
  openModal(`<h2>${esc(e.title)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="feed-ev">
      ${e.image ? `<img src="${esc(e.image)}" alt="" class="feed-img" referrerpolicy="no-referrer" />` : ''}
      <p><b>${esc(when)}</b>${e.place ? `<br>${icon('place', 13)} ${esc(e.place)}` : ''}<br><span class="muted">${dot(e.color)} ${e.host ? `${esc(e.host)} · ` : ''}${esc(e.feed)}</span></p>
      ${e.tags?.length ? `<p>${e.tags.map((t) => `<span class="pill">${esc(t)}</span>`).join(' ')}</p>` : ''}
      ${e.notes ? `<p class="feed-notes">${esc(e.notes)}</p>` : ''}
    </div>
    <div class="modal-foot">${e.link ? `<a class="btn" href="${esc(e.link)}" target="_blank" rel="noopener">${icon('external', 14)} Event page</a>` : ''}<span class="grow"></span>
      <button type="button" id="feHide">Not interested</button>
      ${saved ? `<span class="pill ok-pill">${icon('check', 11)} In my calendar</span>` : `<button class="primary" id="feAdd">${icon('cal-plus', 15)} Add to my calendar</button>`}</div>`);
  $('#feAdd')?.addEventListener('click', async () => {
    await addToCalendar(e);
    closeModal();
  });
  $('#feHide').onclick = () => {
    hideFeedEvent(e);
    closeModal();
    refreshHub();
  };
}

// ---------- Calendars & feeds ----------

export async function sourcesDialog() {
  openModal(
    `<h2>Calendars & event lists <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="src-dlg">
      <h3>${icon('calendar', 15)} Google calendars</h3>
      ${
        gcalOn()
          ? `<p class="muted small">Tick the calendars to show in the hub. Your events are added to your main calendar.</p>
             <div id="calList" class="cal-pick"><p class="muted">Loading your calendars…</p></div>
             <div class="row"><button type="button" id="addAcct">${icon('plus', 14)} Add another Google account</button><span class="muted small">e.g. your school account, to show its calendars too (read-only)</span></div>`
          : `<p class="muted">Connect Google Calendar to see your calendars here. <button class="link" id="gcConnect">Connect Google Calendar</button></p>`
      }
      <h3>${icon('study', 15)} Canvas</h3>
      <p class="muted small">${canvasOn() ? `Connected: your due dates, announcements and grades from Canvas show in Home. <button class="link" id="cvOpen">Canvas settings</button>` : `See what's due, announcements and grades from Canvas here. <button class="link" id="cvOpen">Connect Canvas</button>`}</p>
      <h3>${icon('ticket', 15)} Event lists</h3>
      <p class="muted small">Campus calendar, school and department event pages, clubs, the career center… Paste the page or its iCal / RSS link.</p>
      <div id="feedList" class="feed-list"></div>
      <div class="preset-box"><b class="small">Georgetown</b><div class="preset-list" id="presetList"></div></div>
      <form id="feedForm" class="row wrap feed-form">
        <input name="url" type="url" required placeholder="https://… (events page, .ics or RSS link)" />
        <input name="name" placeholder="Name (optional)" class="short-name" />
        <button class="primary" type="submit">Add</button>
      </form>
      <p class="muted small" id="feedMsg"></p>
    </div>
    <div class="modal-foot"><span class="grow"></span><button type="button" data-close class="primary">Done</button></div>`,
    { wide: true },
  );
  renderFeedList();
  renderPresets();
  $('#feedForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const feed = addFeed({ url: f.get('url'), name: f.get('name') });
    if (!feed) return toast('That list is already added.');
    e.target.reset();
    $('#feedMsg').textContent = `Reading ${feed.name}…`;
    await refreshFeeds({ force: true });
    const n = F.events.filter((x) => x.feedId === feed.id).length;
    $('#feedMsg').textContent = F.errors[feed.id] ? '' : `${feed.name}: ${n} upcoming event${n === 1 ? '' : 's'}.`;
    renderFeedList();
    refreshHub();
  };
  $('#gcConnect')?.addEventListener('click', () => (closeModal(), document.dispatchEvent(new CustomEvent('cnt-gcal-connect'))));
  $('#cvOpen').onclick = () => (closeModal(), document.dispatchEvent(new CustomEvent('cnt-canvas-connect')));
  if (!gcalOn()) return;
  $('#addAcct').onclick = async () => {
    try {
      const { email, calendars } = await addAccount();
      const known = getSettings().gcalCalendars || [];
      setSettings({
        gcalAccounts: [...new Set([...(getSettings().gcalAccounts || []), email])],
        gcalCalendars: [...known.filter((c) => c.account !== email), ...calendars.map((c) => ({ ...c, show: c.primary }))],
      });
      toast(`Added ${email}.`);
      await loadCalList();
      gcal.ranges.clear();
      syncCalendar();
    } catch (e) {
      toast(
        /access_denied|admin|policy|blocked/i.test(e.message)
          ? 'Google refused this account. School accounts often block apps their IT hasn’t approved. Instead, share that calendar with your personal Google account (Google Calendar → Settings → the calendar → Share with specific people), then tick it here.'
          : `Couldn't add the account: ${e.message}`,
        { error: true, ms: 20000 },
      );
    }
  };
  await loadCalList();
}

/** One-click Georgetown lists: tap to add, tap again to remove. */
function renderPresets() {
  const box = $('#presetList');
  if (!box) return;
  const have = new Set(feeds().map((f) => f.url));
  box.innerHTML = PRESETS.map(
    (p, i) => `<button type="button" class="ev-chip ${have.has(p.url) ? 'on' : ''}" data-preset="${i}" title="${esc(p.about)}" aria-pressed="${have.has(p.url)}">${icon(have.has(p.url) ? 'check' : 'plus', 12)} ${esc(p.name)}</button>`,
  ).join('');
  $$('[data-preset]', box).forEach(
    (b) =>
      (b.onclick = async () => {
        const p = PRESETS[+b.dataset.preset];
        const f = feeds().find((x) => x.url === p.url);
        if (f) saveFeeds(feeds().filter((x) => x !== f));
        else {
          const added = addFeed(p);
          $('#feedMsg').textContent = `Reading ${added.name}…`;
          renderPresets();
          renderFeedList();
          await refreshFeeds({ force: true });
          const n = F.events.filter((x) => x.feedId === added.id || x.also.includes(added.id)).length;
          $('#feedMsg').textContent = F.errors[added.id] ? '' : `${added.name}: ${n} upcoming event${n === 1 ? '' : 's'}.`;
        }
        loadCachedFeeds();
        renderPresets();
        renderFeedList();
        refreshHub();
      }),
  );
}

async function loadCalList() {
  const box = $('#calList');
  if (!box) return;
  const known = getSettings().gcalCalendars || [];
  const shown = (acct, id, def) => known.find((c) => c.account === acct && c.id === id)?.show ?? def;
  const groups = [];
  try {
    const main = await listCalendars('main', { ask: true });
    if (main) groups.push({ account: 'main', label: main.find((c) => c.primary)?.email || 'Main account', cals: main });
  } catch (e) {
    groups.push({ account: 'main', label: 'Main account', error: e.message, cals: [] });
  }
  for (const email of getSettings().gcalAccounts || []) {
    try {
      const cals = await listCalendars(email);
      groups.push({ account: email, label: email, cals: cals || known.filter((c) => c.account === email), reconnect: !cals });
    } catch (e) {
      groups.push({ account: email, label: email, cals: known.filter((c) => c.account === email), error: e.message, reconnect: true });
    }
  }
  if (!box.isConnected) return;
  box.innerHTML = groups
    .map(
      (g) => `<div class="cal-acct"><div class="row"><b>${esc(g.label)}</b><span class="grow"></span>${g.reconnect ? `<button type="button" class="link" data-reconnect="${esc(g.account)}">Reconnect</button>` : ''}${g.account !== 'main' ? `<button type="button" class="link danger" data-remove="${esc(g.account)}">Remove</button>` : ''}</div>
        ${g.error ? `<p class="warn small">${esc(g.error)}</p>` : ''}
        ${g.cals.map((c) => `<label class="check"><input type="checkbox" data-acct="${esc(g.account)}" data-cal="${esc(c.id)}" ${shown(g.account, c.id, c.primary) ? 'checked' : ''}/> ${dot(c.color)} ${esc(c.name)}${c.primary ? ' <small class="muted">(main)</small>' : ''}</label>`).join('')}</div>`,
    )
    .join('');
  const all = groups.flatMap((g) => g.cals.map((c) => ({ account: g.account, id: c.id, name: c.name, color: c.color, primary: c.primary })));
  box.onchange = () => {
    const ticks = $$('[data-cal]', box).map((i) => ({ account: i.dataset.acct, id: i.dataset.cal, show: i.checked }));
    setSettings({ gcalCalendars: all.map((c) => ({ ...c, show: ticks.find((t) => t.account === c.account && t.id === c.id)?.show ?? false })) });
    gcal.ranges.clear();
    syncCalendar().then(refreshHub);
  };
  $$('[data-reconnect]', box).forEach(
    (b) =>
      (b.onclick = async () => {
        await listCalendars(b.dataset.reconnect, { ask: true }).catch((e) => toast(e.message, { error: true }));
        loadCalList();
        gcal.ranges.clear();
        syncCalendar().then(refreshHub);
      }),
  );
  $$('[data-remove]', box).forEach(
    (b) =>
      (b.onclick = () => {
        const a = b.dataset.remove;
        setSettings({ gcalAccounts: (getSettings().gcalAccounts || []).filter((x) => x !== a), gcalCalendars: (getSettings().gcalCalendars || []).filter((c) => c.account !== a) });
        H.google = H.google.filter((g) => !g.id.startsWith(`${a}|`));
        loadCalList();
        refreshHub();
      }),
  );
}

function renderFeedList() {
  const box = $('#feedList');
  if (!box) return;
  const list = feeds();
  box.innerHTML = list.length
    ? list
        .map(
          (f) => `<div class="feed-row" data-id="${f.id}">
            <input type="checkbox" data-show ${f.show !== false ? 'checked' : ''} title="Show" />
            ${dot(f.color)}<input class="feed-name" data-name value="${esc(f.name)}" />
            <a href="${esc(f.url)}" target="_blank" rel="noopener" class="muted small feed-url" title="${esc(f.url)}">${esc(hostName(f.url))}</a>
            <span class="small ${F.errors[f.id] ? 'warn' : 'muted'}">${F.errors[f.id] ? `${icon('warn', 12)} can't read` : `${((n) => `${n} event${n === 1 ? '' : 's'}`)(F.events.filter((e) => e.feedId === f.id).length)}`}</span>
            <button type="button" class="icon-btn" data-del title="Remove">${icon('x', 14)}</button>
          </div>${F.errors[f.id] ? `<p class="warn small feed-err">${esc(F.errors[f.id])}</p>` : ''}`,
        )
        .join('')
    : '<p class="muted small">No event lists yet.</p>';
  box.onchange = (e) => {
    const row = e.target.closest('[data-id]');
    if (!row) return;
    const next = feeds().map((f) => (f.id === row.dataset.id ? { ...f, show: $('[data-show]', row).checked, name: $('[data-name]', row).value.trim() || f.name } : f));
    saveFeeds(next);
    refreshFeeds().then(refreshHub);
  };
  box.onclick = (e) => {
    const del = e.target.closest('[data-del]');
    if (!del) return;
    const id = del.closest('[data-id]').dataset.id;
    saveFeeds(feeds().filter((f) => f.id !== id));
    loadCachedFeeds();
    renderFeedList();
    renderPresets();
    refreshHub();
  };
}
