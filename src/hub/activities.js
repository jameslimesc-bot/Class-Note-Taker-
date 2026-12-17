// Activities: clubs, sports, jobs and volunteering, with their meeting times, to-dos and events.
import { uid } from '../store.js';
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { H, ofType, ACTIVITY_KINDS, PALETTE, saveItem, deleteItem, meetingText, atTime, relDay, startOfDay, addDays, occurrences, RSVP } from './data.js';
import { $, $$, esc, icon, meetingsEditor, dot, occRow } from './ui.js';
import { refreshHub } from './hub.js';
import { eventDialog, openOccurrence } from './events.js';

export function renderActivities(box) {
  const acts = ofType('activity').sort((a, b) => a.name.localeCompare(b.name));
  const d0 = startOfDay(new Date());
  const signups = ofType('event')
    .filter((e) => (e.kind === 'signup' || e.registerBy || e.rsvp) && e.date && atTime(e.date) >= d0)
    .sort((a, b) => a.date.localeCompare(b.date));
  box.innerHTML = `
    <div class="hub-head"><h2>Activities</h2><span class="grow"></span><button class="primary" data-new>${icon('plus', 14)} New activity</button></div>
    ${acts.length ? '' : '<div class="hub-card"><p class="muted">Add your clubs, teams, job or volunteering. Their regular times show in your schedule and calendar, and each has its own to-do list.</p></div>'}
    <div class="act-grid">${acts
      .map((a) => {
        const open = (a.todos || []).filter((t) => !t.done);
        const next = occurrences(d0, addDays(d0, 30), { google: false, todos: false }).filter((o) => o.activityId === a.id).slice(0, 3);
        return `<div class="hub-card act-card" style="--c:${esc(a.color)}">
          <div class="act-top">${dot(a.color)}<b>${esc(a.name)}</b><span class="muted small">${esc(ACTIVITY_KINDS[a.kind]?.label || '')}${a.role ? ` · ${esc(a.role)}` : ''}</span><span class="grow"></span><button class="icon-btn" data-edit="${a.id}" title="Edit">${icon('pencil', 14)}</button></div>
          ${(a.meetings || []).length ? `<div class="muted small">${a.meetings.map((m) => esc(meetingText(m))).join('<br>')}</div>` : ''}
          ${next.length ? `<div class="occ-list mini">${next.map((o) => occRow(o, { showDay: true })).join('')}</div>` : ''}
          <ul class="todo-list">${open.map((t) => `<li><label><input type="checkbox" data-a="${a.id}" data-t="${t.id}" /> <span>${esc(t.text)}</span></label>${t.due ? `<small>${esc(relDay(atTime(t.due)))}</small>` : ''}</li>`).join('')}</ul>
          <form class="add-todo" data-a="${a.id}"><input placeholder="Add a to-do…" /><input type="date" title="Due (optional)" /><button class="icon-btn" title="Add">${icon('plus', 14)}</button></form>
          <div class="card-foot">${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">Link ↗</a>` : ''}<button class="link" data-ev="${a.id}">${icon('plus', 13)} Event</button></div>
        </div>`;
      })
      .join('')}</div>
    <div class="hub-card"><h3>${icon('ticket', 15)} Events and sign-ups</h3>
      ${signups.length ? `<table class="signup-table"><thead><tr><th>Event</th><th>When</th><th>Register by</th><th>Status</th></tr></thead><tbody>${signups
        .map((e) => {
          const late = e.registerBy && e.rsvp !== 'registered' && atTime(e.registerBy) < addDays(d0, 3);
          return `<tr data-e="${e.id}"><td><b>${esc(e.title)}</b>${e.place ? `<div class="muted small">${esc(e.place)}</div>` : ''}</td><td>${esc(relDay(atTime(e.date)))}${e.start ? ` ${esc(e.start)}` : ''}</td><td class="${late ? 'warn' : ''}">${e.registerBy ? esc(relDay(atTime(e.registerBy))) : '—'}</td><td><select data-rsvp="${e.id}">${Object.entries(RSVP).map(([k, v]) => `<option value="${k}" ${k === (e.rsvp || '') ? 'selected' : ''}>${v}</option>`).join('')}</select></td></tr>`;
        })
        .join('')}</tbody></table>` : '<p class="muted">Talks, career fairs, trips, competitions… Add one with “Sign-up event” as its type to track whether you’ve registered and by when.</p>'}
      <div class="card-foot"><button class="link" data-signup>${icon('plus', 13)} Sign-up event</button></div>
    </div>`;

  $('[data-new]', box).onclick = () => activityDialog();
  $('[data-signup]', box).onclick = () => eventDialog({ kind: 'signup' });
  $$('[data-edit]', box).forEach((b) => (b.onclick = () => activityDialog(ofType('activity').find((a) => a.id === b.dataset.edit))));
  $$('[data-ev]', box).forEach((b) => (b.onclick = () => eventDialog({ activityId: b.dataset.ev })));
  $$('input[data-t]', box).forEach(
    (c) =>
      (c.onchange = async () => {
        const a = ofType('activity').find((x) => x.id === c.dataset.a);
        const t = a.todos.find((x) => x.id === c.dataset.t);
        t.done = c.checked;
        await saveItem(a);
      }),
  );
  $$('form.add-todo', box).forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault();
        const [text, due] = $$('input', f).map((i) => i.value.trim());
        if (!text) return;
        const a = ofType('activity').find((x) => x.id === f.dataset.a);
        a.todos = [...(a.todos || []), { id: uid(), text, due, done: false }];
        await saveItem(a);
      }),
  );
  $$('[data-rsvp]', box).forEach(
    (s) =>
      (s.onchange = async () => {
        const e = H.items.find((x) => x.id === s.dataset.rsvp);
        e.rsvp = s.value;
        await saveItem(e);
        if (s.value === 'registered') toast(`Registered for ${e.title} ✓`);
      }),
  );
  $$('tr[data-e] td:first-child', box).forEach((td) => (td.onclick = () => eventDialog(H.items.find((x) => x.id === td.parentElement.dataset.e))));
  $$('.occ', box).forEach((el) => (el.onclick = () => openOccurrence(occurrences(d0, addDays(d0, 30), { google: false, todos: false }).find((o) => o.key === el.dataset.key))));
}

/** Add or edit an activity. */
export function activityDialog(act) {
  const isNew = !act;
  const a = act || { type: 'activity', name: '', kind: 'club', role: '', color: PALETTE[(ofType('activity').length + 3) % PALETTE.length], meetings: [], todos: [], notes: '', link: '' };
  const ed = meetingsEditor(a.meetings || [], { labelHint: 'Meeting, Practice, Shift…' });
  openModal(`<h2>${isNew ? 'New activity' : esc(a.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="actForm">
      <div class="row wrap">
        <label class="grow">Name<input name="name" required value="${esc(a.name)}" placeholder="e.g. Debate club, Soccer, Library job" /></label>
        <label>Kind<select name="kind">${Object.entries(ACTIVITY_KINDS).map(([k, v]) => `<option value="${k}" ${k === a.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
        <label>Your role<input name="role" value="${esc(a.role || '')}" placeholder="Member, Captain, Shift lead…" /></label>
      </div>
      <label>Colour<div class="color-pick">${PALETTE.map((c) => `<label><input type="radio" name="color" value="${c}" ${c === a.color ? 'checked' : ''}/><span style="background:${c}"></span></label>`).join('')}</div></label>
      <div class="muted small">Regular times</div>
      <div class="meet-slot"></div>
      <label>Link <small>(group chat, website, schedule)</small><input name="link" type="url" value="${esc(a.link || '')}" placeholder="https://" /></label>
      <label>Notes<textarea name="notes" rows="3">${esc(a.notes || '')}</textarea></label>
      <div class="modal-foot">${isNew ? '' : '<button type="button" class="danger" id="actDel">Delete</button>'}<span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit">${isNew ? 'Add' : 'Save'}</button></div>
    </form>`);
  $('.meet-slot').replaceWith(ed.el);
  $('#actForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    Object.assign(a, { name: f.get('name').trim(), kind: f.get('kind'), role: f.get('role').trim(), color: f.get('color') || a.color, link: f.get('link').trim(), notes: f.get('notes').trim() });
    const gone = ed.removed().filter((m) => m.gcalId);
    if (gone.length) a.gcalTrash = [...(a.gcalTrash || []), ...gone.map((m) => m.gcalId)];
    a.meetings = ed.read();
    await saveItem(a);
    closeModal();
    toast(isNew ? `Added ${a.name}` : 'Saved');
  };
  const del = $('#actDel');
  if (del)
    del.onclick = async () => {
      if (!confirm(`Delete ${a.name} and its to-dos?`)) return;
      a.gcalTrash = [...(a.gcalTrash || []), ...(a.meetings || []).filter((m) => m.gcalId).map((m) => m.gcalId)];
      await deleteItem(a);
      closeModal();
      refreshHub();
    };
}
