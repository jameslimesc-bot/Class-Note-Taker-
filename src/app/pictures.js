// Pictures, charts and diagrams in notes.
import { getSettings } from '../settings.js';
import { renderDiagram, imageFileToDataUrl, DIAGRAM_TEMPLATES, chartFromRows } from '../diagrams.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { makeDiagram } from '../ai.js';
import { $, $$, S, els } from '../main.js';
import { debounce, toast } from './util.js';
import { setView } from './lectures.js';
import { closeModal, openModal } from './modal.js';
import { aiMode } from './dialogs.js';

export async function addNoteImages(files, pos) {
  if (getSettings().viewMode === 'draw') setView('edit');
  for (const f of files) {
    try {
      els.editor.insertImage(await imageFileToDataUrl(f), pos);
    } catch (e) {
      toast(e.message, { error: true });
    }
  }
}
/**
 * The chart / diagram editor. Describe it and let the AI draw it, type data for a chart,
 * start from a template, or edit the Mermaid code directly. Live preview on the right.
 */
export function openDiagramEditor({ code = '', pos = null, kind = 'auto' } = {}) {
  const editing = pos != null;
  const isChart = kind === 'chart' || /^\s*(pie|xychart|quadrantChart)/.test(code);
  const templates = Object.entries(DIAGRAM_TEMPLATES).filter(([, t]) => (kind === 'auto' || editing ? true : !!t.chart === (kind === 'chart')));
  const noKey = !getSettings().anthropicKey;
  const startTab = editing ? 'code' : isChart ? 'data' : 'describe';
  openModal(
    `<h2>${editing ? 'Edit' : 'Insert'} ${isChart ? 'chart' : 'diagram'} <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="dg">
      <div class="dg-left">
        <div class="seg" id="dgTabs">
          <button data-t="describe">Describe</button>
          ${isChart ? '<button data-t="data">Enter data</button>' : ''}
          <button data-t="template">Templates</button>
          <button data-t="code">Code</button>
        </div>
        <div data-p="describe" class="dg-pane">
          <textarea id="dgDesc" rows="5" placeholder="${isChart ? 'e.g. Bar chart of GDP growth for the countries in my notes' : editing ? 'e.g. Add a step between B and C called "Check"' : 'e.g. The stages of the cell cycle as a cycle, or a mind map of today\'s lecture'}"></textarea>
          <div class="row"><button class="primary" id="dgAi" ${noKey ? 'disabled' : ''}>${icon('sparkles', 14)} ${editing ? 'Change it' : 'Draw it'}</button><span class="hint" id="dgAiMsg">${noKey ? 'Add your Anthropic API key in Settings to draw with AI.' : 'Uses your notes and course material.'}</span></div>
        </div>
        ${isChart ? `<div data-p="data" class="dg-pane">
          <div class="row"><select id="dgKind"><option value="bar">Bar chart</option><option value="line">Line chart</option><option value="pie">Pie chart</option></select><input id="dgTitle" placeholder="Title" style="flex:1" /></div>
          <textarea id="dgRows" rows="7" placeholder="One per line: label, value\nMonday, 12\nTuesday, 19\nWednesday, 7"></textarea>
          <div class="hint">You can paste two columns straight from a spreadsheet.</div>
        </div>` : ''}
        <div data-p="template" class="dg-pane"><div class="dg-templates">${templates.map(([k, t]) => `<button data-tpl="${k}">${icon(t.chart ? 'chart' : 'diagram', 14)} ${esc(t.label)}</button>`).join('')}</div></div>
        <div data-p="code" class="dg-pane">
          <textarea id="dgCode" rows="12" spellcheck="false" class="mono"></textarea>
          <div class="hint">Mermaid code. <a href="https://mermaid.js.org/intro/syntax-reference.html" target="_blank" rel="noopener">Syntax guide</a></div>
        </div>
      </div>
      <div class="dg-right"><div class="dg-preview" id="dgPreview"><div class="muted">Your ${isChart ? 'chart' : 'diagram'} appears here.</div></div><div class="hint danger" id="dgErr"></div></div>
    </div>
    <div class="modal-foot">${editing ? '<button id="dgRemove" class="danger">Remove</button><span class="grow"></span>' : ''}<button data-close>Cancel</button><button class="primary" id="dgSave" disabled>${editing ? 'Save' : 'Insert'}</button></div>`,
    { wide: true },
  );
  const codeEl = $('#dgCode');
  codeEl.value = code;
  let ok = false;
  let drawSeq = 0;
  const preview = async () => {
    const my = ++drawSeq;
    const src = codeEl.value.trim();
    if (!src) {
      ok = false;
      $('#dgSave').disabled = true;
      return;
    }
    try {
      const svg = await renderDiagram(src);
      if (my !== drawSeq || !$('#dgPreview')) return;
      $('#dgPreview').innerHTML = svg;
      $('#dgErr').textContent = '';
      ok = true;
    } catch (e) {
      if (my !== drawSeq || !$('#dgErr')) return;
      $('#dgErr').textContent = e.message;
      ok = false;
    }
    $('#dgSave').disabled = !ok;
  };
  const previewSoon = debounce(preview, 300);
  codeEl.oninput = previewSoon;
  const tab = (t) => {
    $$('#dgTabs button').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
    $$('.dg-pane', els.modalBody).forEach((p) => (p.hidden = p.dataset.p !== t));
    (t === 'describe' ? $('#dgDesc') : t === 'data' ? $('#dgRows') : t === 'code' ? codeEl : null)?.focus();
  };
  $$('#dgTabs button').forEach((b) => (b.onclick = () => tab(b.dataset.t)));
  tab(startTab);
  $$('[data-tpl]', els.modalBody).forEach(
    (b) =>
      (b.onclick = () => {
        codeEl.value = DIAGRAM_TEMPLATES[b.dataset.tpl].code;
        preview();
        tab('code');
      }),
  );
  if (isChart) {
    const fromRows = () => {
      if (!$('#dgRows').value.trim()) return;
      try {
        codeEl.value = chartFromRows($('#dgKind').value, $('#dgTitle').value.trim(), $('#dgRows').value);
        previewSoon();
      } catch (e) {
        $('#dgErr').textContent = e.message;
      }
    };
    $('#dgRows').oninput = fromRows;
    $('#dgTitle').oninput = fromRows;
    $('#dgKind').onchange = fromRows;
  }
  $('#dgAi').onclick = async () => {
    const description = $('#dgDesc').value.trim();
    if (!description) return $('#dgDesc').focus();
    const btn = $('#dgAi');
    btn.disabled = true;
    $('#dgAiMsg').textContent = 'Drawing…';
    const args = { course: S.course, sources: S.sources, note: { ...S.note, content: els.editor.value }, description, kind: isChart ? 'chart' : editing ? 'auto' : kind, current: codeEl.value, aiMode: aiMode() };
    try {
      let out = await makeDiagram(args);
      try {
        await renderDiagram(out);
      } catch (e) {
        $('#dgAiMsg').textContent = 'Fixing a drawing error…';
        out = await makeDiagram({ ...args, fix: { code: out, error: e.message } });
      }
      if (!codeEl.isConnected) return;
      codeEl.value = out;
      await preview();
      $('#dgAiMsg').textContent = ok ? 'Done. Edit the description and draw again to change it.' : 'The drawing has an error; try rewording, or fix it under Code.';
    } catch (e) {
      if ($('#dgAiMsg')) $('#dgAiMsg').textContent = e.message;
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
  };
  $('#dgDesc').onkeydown = (e) => (e.key === 'Enter' && (e.metaKey || e.ctrlKey) ? $('#dgAi').click() : null);
  $('#dgSave').onclick = () => {
    if (!ok) return;
    const src = codeEl.value.trim();
    closeModal();
    if (getSettings().viewMode !== 'edit') setView('edit');
    els.editor.setDiagram(src, pos);
  };
  const rm = $('#dgRemove');
  if (rm) rm.onclick = () => {
    closeModal();
    els.editor.editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
  };
  if (code) preview();
}
