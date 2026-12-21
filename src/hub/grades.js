// Grades & GPA: weighted categories per course, graded work, running grade and letter,
// term and cumulative GPA, and "what do I need on the rest?".
import { uid } from '../store.js';
import { hydrateIcons } from '../icons.js';
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { getSettings, setSettings } from '../settings.js';
import { H, ofType, saveItem, deleteItem, saveCourse, courseGrade, gpa, letterFor, LETTER_LIST, ymd } from './data.js';
import { $, $$, esc, icon, dot } from './ui.js';
import { refreshHub } from './hub.js';
import { canvasCourseOf } from './canvas.js';

const fmtPct = (p) => (p == null ? '—' : `${p.toFixed(1)}%`);
const LETTER_MIN = { A: 93, 'A-': 90, 'B+': 87, B: 83, 'B-': 80, 'C+': 77, C: 73, 'C-': 70, 'D+': 67, D: 63, 'D-': 60, F: 0 };

let open = null; // course id whose details are expanded

export function renderGrades(box) {
  const g = gpa();
  const s = getSettings();
  if (!H.courses.some((c) => c.id === open)) open = H.courses[0]?.id || null;
  box.innerHTML = `
    <div class="hub-head"><h2>Grades</h2><span class="grow"></span><button data-syllabus>${icon('file', 14)} Import a syllabus</button></div>
    <div class="gpa-row">
      <div class="hub-card stat"><div class="muted small">Term GPA</div><div class="big">${g.term == null ? '—' : g.term.toFixed(2)}</div><div class="muted small">${g.credits ? `${g.credits} credits counted` : 'Give your courses credits to count them'}</div></div>
      <div class="hub-card stat"><div class="muted small">Cumulative GPA</div><div class="big">${g.cumulative == null ? '—' : g.cumulative.toFixed(2)}</div>
        <form id="priorForm" class="row wrap small"><label>Before this term: GPA<input name="priorGpa" type="number" step="0.01" min="0" max="4.3" value="${esc(s.priorGpa)}" class="short" /></label><label>over<input name="priorCredits" type="number" step="0.5" min="0" value="${esc(s.priorCredits)}" class="short" /> credits</label></form></div>
    </div>
    ${
      H.courses.length
        ? H.courses.map((c) => courseCard(c)).join('')
        : '<div class="hub-card"><p class="muted">Add a course first (sidebar → New course), then track its grades here.</p></div>'
    }`;

  $('[data-syllabus]', box).onclick = () => import('./syllabus.js').then((m) => m.syllabusDialog(open));
  $('#priorForm', box).onchange = (e) => {
    const f = new FormData(e.currentTarget);
    setSettings({ priorGpa: f.get('priorGpa'), priorCredits: f.get('priorCredits') });
    refreshHub();
  };
  $$('[data-open]', box).forEach((b) => (b.onclick = () => ((open = open === b.dataset.open ? null : b.dataset.open), refreshHub())));
  $$('[data-setup]', box).forEach((b) => (b.onclick = () => gradingDialog(H.courses.find((c) => c.id === b.dataset.setup))));
  $$('[data-add-grade]', box).forEach((b) => (b.onclick = () => gradeDialog({ courseId: b.dataset.addGrade })));
  $$('[data-grade]', box).forEach((r) => (r.onclick = () => gradeDialog(H.items.find((x) => x.id === r.dataset.grade))));
  $$('[data-target]', box).forEach(
    (sel) =>
      (sel.onchange = async () => {
        const c = H.courses.find((x) => x.id === sel.dataset.target);
        c.grading = { ...(c.grading || {}), target: sel.value };
        await saveCourse(c);
        refreshHub();
      }),
  );
}

/** What average the remaining (ungraded) weight needs for the target letter, with weighted categories. */
function needed(course, cg) {
  const target = course.grading?.target;
  if (!target || cg.pct == null) return '';
  const cats = course.grading?.categories || [];
  const total = cats.reduce((a, c) => a + (Number(c.weight) || 0), 0);
  const done = cg.byCat.filter((x) => x.n).reduce((a, x) => a + (Number(x.cat.weight) || 0), 0);
  const rest = total - done;
  const goal = LETTER_MIN[target];
  if (!total || rest <= 0) return cg.pct >= goal ? `On track for ${target}.` : `Below ${target} with everything graded.`;
  const need = (goal * total - cg.pct * done) / rest;
  if (need <= 0) return `${target} is locked in, even with zeros on the rest.`;
  if (need > 100) return `${target} needs ${need.toFixed(0)}% on the remaining ${rest}% of the grade — out of reach.`;
  return `For ${target}, you need about <b>${need.toFixed(1)}%</b> on the remaining ${rest}% of the grade.`;
}

function courseCard(c) {
  const cg = courseGrade(c);
  const grades = ofType('grade')
    .filter((x) => x.courseId === c.id)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const cats = c.grading?.categories || [];
  const isOpen = open === c.id;
  return `<div class="hub-card grade-card ${isOpen ? 'open' : ''}">
    <div class="grade-head" data-open="${c.id}">${dot(c.color)}<b>${esc(c.name)}</b>
      <span class="muted small">${c.grading?.credits ? `${c.grading.credits} cr` : 'no credits'}</span><span class="grow"></span>
      ${((cc) => (cc && cc.score != null ? `<a class="pill canvas-pill" href="${esc(cc.url.replace(/\/?$/, '/grades'))}" target="_blank" rel="noopener" title="Your current grade in Canvas">Canvas ${esc(String(cc.score))}%${cc.grade ? ` ${esc(cc.grade)}` : ''}</a>` : ''))(canvasCourseOf(c.id))}
      <span class="grade-pct">${fmtPct(cg.pct)}</span><span class="pill">${esc(cg.letter || '—')}${c.grading?.final ? ' (final)' : ''}</span>
      ${icon(isOpen ? 'chevron' : 'right', 14)}</div>
    ${
      isOpen
        ? `
      ${cats.length ? `<div class="cat-bars">${cg.byCat.map((x) => `<div class="cat-bar"><span>${esc(x.cat.name)} <small class="muted">${esc(String(x.cat.weight || 0))}%</small></span><div class="bar"><div style="width:${x.pct == null ? 0 : Math.min(100, x.pct)}%"></div></div><span class="small">${fmtPct(x.pct)}</span></div>`).join('')}</div>` : '<p class="muted small">No categories yet: every grade counts by its points. Set up weights (Homework 20%, Midterm 30%…) to match the syllabus.</p>'}
      <table class="grade-table"><thead><tr><th>Work</th><th>Category</th><th>Score</th><th>%</th><th>Date</th></tr></thead><tbody>
      ${
        grades
          .map((x) => {
            const p = x.score !== '' && x.score != null && Number(x.outOf) > 0 ? (Number(x.score) / Number(x.outOf)) * 100 : null;
            return `<tr data-grade="${x.id}"><td>${esc(x.title)}</td><td class="muted">${esc(cats.find((k) => k.id === x.categoryId)?.name || '')}</td><td>${p == null ? '<span class="muted">not graded</span>' : `${esc(String(x.score))}/${esc(String(x.outOf))}`}</td><td>${fmtPct(p)}</td><td class="muted">${esc(x.date || '')}</td></tr>`;
          })
          .join('') || '<tr><td colspan="5" class="muted">No graded work yet.</td></tr>'
      }</tbody></table>
      <div class="row wrap what-if"><label class="small">Aiming for <select data-target="${c.id}"><option value="">—</option>${LETTER_LIST.filter((l) => l !== 'F').map((l) => `<option ${c.grading?.target === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label><span class="small">${needed(c, cg)}</span></div>
      <div class="card-foot"><button class="link" data-add-grade="${c.id}">${icon('plus', 13)} Add a grade</button><button class="link" data-setup="${c.id}">${icon('settings', 13)} Credits, weights & final grade</button></div>`
        : ''
    }
  </div>`;
}

function gradingDialog(c) {
  const gr = { credits: '', categories: [], final: '', ...(c.grading || {}) };
  const rows = (cats) =>
    cats.map((k) => `<div class="cat-row" data-id="${k.id}"><input data-f="name" value="${esc(k.name)}" placeholder="Category" /><input data-f="weight" type="number" min="0" step="1" value="${esc(String(k.weight ?? ''))}" placeholder="%" class="short" /><button type="button" class="icon-btn" data-x>${icon('x', 14)}</button></div>`).join('');
  openModal(`<h2>${esc(c.name)} grading <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="grForm">
      <div class="row wrap"><label>Credits<input name="credits" type="number" min="0" step="0.5" value="${esc(String(gr.credits ?? ''))}" /></label>
      <label>Final grade <small>(once posted)</small><select name="final"><option value="">From my grades</option>${LETTER_LIST.map((l) => `<option ${gr.final === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="muted small">Weighted categories, from the syllabus <span id="wsum"></span></div>
      <div id="catList">${rows(gr.categories)}</div>
      <button type="button" class="link" id="addCat">${icon('plus', 13)} Add a category</button>
      <div class="modal-foot"><span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit">Save</button></div>
    </form>`);
  const list = $('#catList');
  const sum = () => {
    const t = $$('[data-f=weight]', list).reduce((a, i) => a + (Number(i.value) || 0), 0);
    $('#wsum').textContent = t ? `· ${t}% total${t !== 100 ? ' (usually 100%)' : ''}` : '';
  };
  list.oninput = sum;
  list.onclick = (e) => e.target.closest('[data-x]') && (e.target.closest('.cat-row').remove(), sum());
  $('#addCat').onclick = () => {
    list.insertAdjacentHTML('beforeend', rows([{ id: uid(), name: '', weight: '' }]));
    hydrate(list);
    $$('[data-f=name]', list).at(-1).focus();
  };
  sum();
  $('#grForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    c.grading = {
      ...gr,
      credits: f.get('credits'),
      final: f.get('final'),
      categories: $$('.cat-row', list)
        .map((r) => ({ id: r.dataset.id, name: $('[data-f=name]', r).value.trim(), weight: $('[data-f=weight]', r).value }))
        .filter((k) => k.name),
    };
    await saveCourse(c);
    closeModal();
    refreshHub();
  };
}
const hydrate = (root) => hydrateIcons(root);

export function gradeDialog(g) {
  const isNew = !g.id;
  const c = H.courses.find((x) => x.id === g.courseId);
  const cats = c?.grading?.categories || [];
  const item = { type: 'grade', title: '', categoryId: '', score: '', outOf: 100, date: ymd(new Date()), ...g };
  openModal(`<h2>${isNew ? 'Add a grade' : 'Edit grade'} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <form class="form hub-form" id="gForm">
      <label>What<input name="title" value="${esc(item.title)}" placeholder="Midterm 1" required /></label>
      <div class="row wrap">
        ${cats.length ? `<label>Category<select name="categoryId"><option value="">—</option>${cats.map((k) => `<option value="${k.id}" ${k.id === item.categoryId ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>` : ''}
        <label>Score<input name="score" type="number" step="any" value="${esc(String(item.score ?? ''))}" placeholder="blank = not graded" /></label>
        <label>Out of<input name="outOf" type="number" step="any" min="0" value="${esc(String(item.outOf ?? ''))}" /></label>
        <label>Date<input name="date" type="date" value="${esc(item.date || '')}" /></label>
      </div>
      <div class="muted small" id="gPreview"></div>
      <div class="modal-foot">${isNew ? '' : '<button type="button" class="danger" id="gDel">Delete</button>'}<span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit">${isNew ? 'Add' : 'Save'}</button></div>
    </form>`);
  const form = $('#gForm');
  const preview = () => {
    const s = form.score.value;
    const o = Number(form.outOf.value);
    $('#gPreview').textContent = s !== '' && o > 0 ? `${((Number(s) / o) * 100).toFixed(1)}% · ${letterFor((Number(s) / o) * 100)}` : '';
  };
  form.oninput = preview;
  preview();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    Object.assign(item, { title: f.get('title').trim(), categoryId: f.get('categoryId') || '', score: f.get('score'), outOf: f.get('outOf'), date: f.get('date') });
    await saveItem(item);
    closeModal();
    toast(isNew ? 'Grade added.' : 'Grade saved.');
  };
  $('#gDel')?.addEventListener('click', async () => {
    await deleteItem(item);
    closeModal();
  });
}
