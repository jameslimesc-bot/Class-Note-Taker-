// Study hub: guides, practice tests and plans across lectures.
import { store } from '../store.js';
import { icon } from '../icons.js';
import { renderMarkdown, plainWithCites, esc } from '../render.js';
import { studyTool, STUDY, practiceTest, AI_MODES } from '../ai.js';
import { $, $$, S, els } from '../main.js';
import { ago, toast } from './util.js';
import { newNote, onEdit, saveNow } from './lectures.js';
import { bindCites, setBusy } from './chat.js';
import { saveToDrive } from './sources.js';
import { closeModal, openModal } from './modal.js';
import { cardEditor } from './flashcards.js';
import { aiMode, askMode } from './dialogs.js';

// ---------- Study hub (across lectures) ----------

export function studyHistory() {
  const lines = [];
  const weakCards = S.cards.filter((c) => (c.lapses || 0) > 0 || (c.ease || 2.5) < 2.2).sort((a, b) => (b.lapses || 0) - (a.lapses || 0)).slice(0, 20);
  if (weakCards.length) lines.push('Flashcards I keep forgetting:', ...weakCards.map((c) => `- ${c.front} (forgot ${c.lapses || 0}×)`));
  const missed = (S.course.quizLog || []).filter((q) => !q.correct).slice(-25);
  if (missed.length) lines.push('Practice-test questions I got wrong:', ...missed.map((q) => `- [${q.topic}] ${q.question}`));
  const log = S.course.quizLog || [];
  if (log.length) {
    const byTopic = {};
    for (const q of log.slice(-200)) {
      byTopic[q.topic] ||= [0, 0];
      byTopic[q.topic][0] += q.correct ? 1 : 0;
      byTopic[q.topic][1]++;
    }
    lines.push('Practice-test score by topic:', ...Object.entries(byTopic).map(([t, [c, n]]) => `- ${t}: ${c}/${n}`));
  }
  return lines.join('\n');
}
export function studyHub() {
  if (!S.course) return;
  const notes = [...S.notes].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.createdAt - b.createdAt);
  const prevSel = new Set(S.studySel?.courseId === S.course.id ? S.studySel.ids : notes.map((n) => n.id));
  openModal(
    `<h2>Study · ${esc(S.course.name)} <button class="icon-btn" data-close>${icon('x')}</button></h2>
     <div class="study-grid">
       <div class="study-side">
         <div class="row"><b>Lectures</b><span class="grow"></span><button class="link" id="stAll">All</button><button class="link" id="stNone">None</button></div>
         <div class="study-lectures" id="stLectures">${notes.map((n) => `<label><input type="checkbox" value="${n.id}" ${prevSel.has(n.id) ? 'checked' : ''} /> <span>${esc(n.title)}</span> <span class="muted">${esc(n.date || '')}</span></label>`).join('') || '<p class="hint">No lectures yet.</p>'}</div>
         <label class="study-exam">Exam date <input type="date" id="stExam" value="${esc(S.course.examDate || '')}" /></label>
         <p class="hint" id="stMode"></p>
       </div>
       <div class="study-main">
         <div class="study-tools">${Object.entries(STUDY).map(([k, t]) => `<button data-kind="${k}">${t.label}</button>`).join('')}<button data-kind="test">Practice test</button><button data-kind="teach">Teach it back</button><button data-kind="custom">Ask across lectures</button></div>
         <div id="studyOut" class="study-out"><p class="hint">Pick lectures on the left, then a tool. <b>Study guide</b> and <b>cheat sheet</b> synthesize everything; <b>Practice test</b> is interactive and remembers what you got wrong; <b>My weak spots</b> and <b>Study plan</b> use your flashcard and test history.</p></div>
       </div>
     </div>`,
    { wide: true },
  );
  $('#stMode').textContent = `Assistant: ${AI_MODES[aiMode()].label} (${AI_MODES[aiMode()].hint.toLowerCase()}). Change it in the Ask panel.`;
  const picked = () => {
    const ids = $$('#stLectures input:checked').map((i) => i.value);
    S.studySel = { courseId: S.course.id, ids };
    return notes.filter((n) => ids.includes(n.id));
  };
  $('#stAll').onclick = () => $$('#stLectures input').forEach((i) => (i.checked = true));
  $('#stNone').onclick = () => $$('#stLectures input').forEach((i) => (i.checked = false));
  $('#stExam').onchange = async (e) => {
    S.course.examDate = e.target.value;
    await store.put('courses', S.course);
  };
  $('.study-tools', els.modalBody).onclick = (e) => {
    const kind = e.target.closest('button')?.dataset.kind;
    if (!kind) return;
    if (S.busy) return toast('The assistant is busy; wait for it to finish.');
    const sel = picked();
    if (!sel.length) return toast('Pick at least one lecture.');
    $$('.study-tools button', els.modalBody).forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
    if (kind === 'test') return practiceSetup(sel);
    if (kind === 'teach' || kind === 'custom') return studyPrompt(kind, sel);
    runStudy(kind, sel);
  };
  const last = S.course.studyResults?.last;
  if (last) showStudyResult(last.kind, last);
}
export function studyPrompt(kind, sel) {
  const out = $('#studyOut');
  out.innerHTML = kind === 'teach'
    ? `<p class="hint">Explain a concept in your own words as if teaching a friend. The assistant grades it against your course material and fills the gaps.</p>
       <input type="text" id="stConcept" placeholder="Concept, e.g. the Krebs cycle" style="width:100%" />
       <textarea id="stText" rows="8" placeholder="My explanation…" style="width:100%"></textarea>
       <div class="row"><button class="primary" id="stGo">Check my explanation</button></div>`
    : `<p class="hint">Ask anything that spans the selected lectures, e.g. "Compare the three models of memory we covered" or "Which lectures cover enzyme kinetics, and what does each add?"</p>
       <textarea id="stText" rows="5" placeholder="Your question…" style="width:100%"></textarea>
       <div class="row"><button class="primary" id="stGo">Ask</button></div>`;
  $('#stText').focus();
  $('#stGo').onclick = () => {
    const text = $('#stText').value.trim();
    if (!text) return toast('Write something first.');
    const concept = $('#stConcept')?.value.trim();
    runStudy(kind, sel, kind === 'teach' ? `Concept: ${concept || '(not given)'}\n\n${text}` : text);
  };
}
export async function runStudy(kind, sel, userText = '') {
  const out = $('#studyOut');
  const label = kind === 'teach' ? 'Teach it back' : kind === 'custom' ? 'Across lectures' : STUDY[kind].label;
  out.innerHTML = `<div class="result"><h4>${esc(label)}</h4><div class="md body typing"></div><div class="status-line muted">Reading ${sel.length} lecture${sel.length > 1 ? 's' : ''} and your sources…</div><div class="actions"><button data-stop>■ Stop</button></div></div>`;
  const body = $('.body', out);
  setBusy(true);
  S.abort = new AbortController();
  $('[data-stop]', out).onclick = () => S.abort?.abort();
  let raf;
  try {
    await saveNow();
    const r = await studyTool({
      kind,
      course: S.course,
      sources: S.sources,
      notes: sel,
      history: ['weak', 'plan'].includes(kind) || kind === 'guide' ? studyHistory() : '',
      examDate: S.course.examDate,
      aiMode: askMode(),
      userText,
      signal: S.abort.signal,
      onUpdate: ({ text, cites, status }) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          if (!body.isConnected) return;
          body.innerHTML = renderMarkdown(text, { cites });
          const st = $('.status-line', out);
          if (st) st.textContent = status === 'searching' ? 'Searching the web…' : status === 'thinking' && !text ? 'Thinking…' : '';
        });
      },
    });
    cancelAnimationFrame(raf);
    const result = { kind, label, text: r.text, cites: r.cites, at: Date.now(), userText };
    S.course.studyResults = { ...(S.course.studyResults || {}), [kind]: result, last: result };
    await store.put('courses', S.course);
    if (out.isConnected) showStudyResult(kind, result);
  } catch (e) {
    cancelAnimationFrame(raf);
    if (out.isConnected) out.innerHTML = e.aborted ? '<p class="hint">Stopped.</p>' : `<p class="danger">${esc(e.message)}</p>`;
  } finally {
    setBusy(false);
    S.abort = null;
  }
}
export function showStudyResult(kind, r) {
  const out = $('#studyOut');
  out.innerHTML = `<div class="result"><h4>${esc(r.label)} <span class="muted" style="font-weight:400;font-size:12px">${ago(r.at)}</span></h4><div class="md body"></div>
    <div class="actions"><button data-a="note" class="primary">Save as a note</button><button data-a="copy">Copy</button><button data-a="drive">Save to Drive</button></div></div>`;
  $('.body', out).innerHTML = renderMarkdown(r.text, { cites: r.cites });
  bindCites(out, r.cites);
  $('.actions', out).onclick = async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    const plain = plainWithCites(r.text, r.cites);
    if (a === 'copy') navigator.clipboard.writeText(plain).then(() => toast('Copied'));
    else if (a === 'note' || a === 'drive') {
      closeModal();
      await newNote();
      els.title.value = `${r.label.replace(/^\S+\s/, '')} – ${S.course.name}`;
      els.editor.value = plain;
      onEdit();
      await saveNow();
      if (a === 'drive') saveToDrive();
      else toast('Saved as a new note');
    }
  };
}
export function practiceSetup(sel) {
  const out = $('#studyOut');
  out.innerHTML = `<div class="row"><label>Questions <select id="ptCount"><option>5</option><option selected>10</option><option>15</option><option>20</option></select></label>
    <label>Difficulty <select id="ptDiff"><option value="mixed">Mixed</option><option value="easy">Warm-up</option><option value="hard">Exam-hard</option></select></label>
    <label class="inline-check"><input type="checkbox" id="ptWeak" checked /> focus on my weak spots</label>
    <button class="primary" id="ptGo">Generate test</button></div>
    <div id="ptBody"></div>`;
  $('#ptGo').onclick = async () => {
    const box = $('#ptBody');
    box.innerHTML = '<p class="muted typing">Writing your practice test…</p>';
    $('#ptGo').disabled = true;
    try {
      const qs = await practiceTest({ course: S.course, sources: S.sources, notes: sel, count: Number($('#ptCount').value), difficulty: $('#ptDiff').value, history: $('#ptWeak').checked ? studyHistory() : '', aiMode: aiMode() });
      if (box.isConnected) runPractice(box, qs);
    } catch (e) {
      if (box.isConnected) box.innerHTML = `<p class="danger">${esc(e.message)}</p>`;
    } finally {
      const go = $('#ptGo');
      if (go) go.disabled = false;
    }
  };
}
export function runPractice(box, qs) {
  if (!qs.length) return (box.innerHTML = '<p class="hint">No questions came back. Try again.</p>');
  const md = (t) => renderMarkdown(t).replace(/^<p>|<\/p>\s*$/g, '');
  box.innerHTML = `<ol class="pt-list">${qs
    .map(
      (q, i) => `<li class="pt-q" data-i="${i}"><div class="md">${md(q.question)}</div><span class="muted pt-topic">${esc(q.topic)}</span>
      ${q.options.map((o, j) => `<label class="pt-opt"><input type="radio" name="pt${i}" value="${j}" /> <span class="md">${md(o)}</span></label>`).join('')}
      <div class="pt-exp md" hidden></div></li>`,
    )
    .join('')}</ol><div class="row"><button class="primary" id="ptCheck">Check answers</button><span id="ptScore" class="pt-score"></span></div>`;
  $('#ptCheck').onclick = async () => {
    let score = 0;
    const missed = [];
    const log = (S.course.quizLog ||= []);
    qs.forEach((q, i) => {
      const li = $(`.pt-q[data-i="${i}"]`, box);
      const chosen = $(`input[name=pt${i}]:checked`, li);
      const pick = chosen ? Number(chosen.value) : -1;
      const ok = pick === q.answer;
      if (ok) score++;
      else missed.push(q);
      $$('.pt-opt', li).forEach((l, j) => {
        l.classList.toggle('right', j === q.answer);
        l.classList.toggle('wrong', j === pick && !ok);
        $('input', l).disabled = true;
      });
      const exp = $('.pt-exp', li);
      exp.hidden = false;
      exp.innerHTML = `<b class="${ok ? 'ok' : 'bad'}">${ok ? 'Correct.' : pick < 0 ? 'Skipped.' : 'Not quite.'}</b> ${renderMarkdown(q.explanation)}`;
      log.push({ at: Date.now(), topic: q.topic, question: q.question, correct: ok });
    });
    if (log.length > 400) log.splice(0, log.length - 400);
    await store.put('courses', S.course);
    $('#ptScore').textContent = `Score: ${score}/${qs.length} (${Math.round((score / qs.length) * 100)}%)`;
    const btn = $('#ptCheck');
    btn.textContent = missed.length ? `Make flashcards from the ${missed.length} I missed` : 'Perfect score';
    btn.onclick = missed.length
      ? () => {
          closeModal();
          cardEditor(missed.map((q) => ({ front: q.question, back: `${q.options[q.answer]}\n\n${q.explanation}` })), { title: 'Cards from missed questions' });
        }
      : null;
  };
}
