// Connecting Canvas: a step-by-step setup for the student's own bridge, then linking Canvas courses to
// the app's courses.
import { openModal, closeModal } from '../app/modal.js';
import { toast } from '../app/util.js';
import { getSettings, setSettings } from '../settings.js';
import { H, loadHub } from './data.js';
import { $, $$, esc, icon, dot } from './ui.js';
import { CV, canvasOn, cleanCanvasUrl, bridgeScript, checkBridgeUrl, callBridge, refreshCanvas, forgetCanvas, loadCachedCanvas, canvasCourses, hubCourseFor, autoMatchFor, apply } from './canvas.js';

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const refresh = () => document.dispatchEvent(new CustomEvent('cnt-canvas-state'));

export async function canvasDialog() {
  if (!H.loaded) await loadHub();
  loadCachedCanvas();
  const s = getSettings();
  const on = canvasOn();
  const steps = `
    <ol class="cv-steps">
      <li><b>Your Canvas address</b>
        <input id="cvUrl" type="url" value="${esc(s.canvasUrl)}" placeholder="https://georgetown.instructure.com" autocomplete="off" />
        <small class="muted">Copy it from your browser's address bar while you're on Canvas.</small></li>
      <li><b>Make a Canvas access token</b>
        <div class="row"><button type="button" id="cvTokenBtn">${icon('external', 14)} Open Canvas settings</button></div>
        <small class="muted">Under <i>Approved integrations</i>, choose <b>+ New access token</b>, call it “Class Note Taker”, and copy the token. Canvas only shows it once.</small></li>
      <li><b>Make your bridge in Google Apps Script</b>
        <div class="row"><button type="button" id="cvCopy" class="primary">${icon('copy', 14)} Copy the script</button><button type="button" id="cvScriptBtn">${icon('external', 14)} Open Apps Script</button></div>
        <small class="muted">Select everything in the editor and paste the script over it. Paste your token between the quotes after <code>CANVAS_TOKEN =</code> near the top, then save (Ctrl S).</small>
        <details class="cv-script"><summary class="small">Show the script</summary><textarea readonly rows="8" id="cvScript"></textarea></details></li>
      <li><b>Deploy it</b>
        <small class="muted"><b>Deploy → New deployment</b> → ⚙ <b>Web app</b>. Set <i>Execute as</i> to <b>Me</b> and <i>Who has access</i> to <b>Anyone</b>, then Deploy. Google warns that it “hasn't verified this app” because it's your own script: choose Advanced → Go to … → Allow. Then copy the <b>Web app URL</b>.<br />Use your personal Google account: school accounts usually can't choose “Anyone”.</small></li>
      <li><b>Paste the Web app URL</b>
        <form id="cvForm" class="row"><input id="cvBridge" type="url" value="${esc(s.canvasBridge)}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" required /><button class="primary" type="submit">Connect</button></form>
        <p class="small" id="cvMsg" role="status"></p></li>
    </ol>
    <p class="muted small cv-alt"><b>No “+ New access token” button?</b> Some schools turn tokens off. You can still get your due dates: in Canvas → Calendar → <i>Calendar feed</i>, copy the link and add it in Google Calendar (Other calendars → + → From URL). Then connect Google Calendar here and they'll show up.</p>`;

  openModal(
    `<h2>${icon('study', 18)} Canvas <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <div class="cv-dlg">
      ${
        on
          ? `<div class="cv-status" id="cvStatus"></div>
             <h3>Courses</h3><p class="muted small">Link each Canvas course to your course here, so its due dates and grades show with the right course.</p>
             <div id="cvCourses" class="cv-courses"></div>
             <details class="cv-again"><summary>Set up again or update the bridge</summary>${steps}</details>`
          : `<p class="muted">See what's due, announcements and your grades from Canvas in Home, and ask Claude about them. It takes about 5 minutes, once.</p>${steps}`
      }
    </div>
    <div class="modal-foot">${on ? `<button type="button" class="danger" id="cvOff">Disconnect</button>` : ''}<span class="grow"></span><button type="button" data-close class="primary">Done</button></div>`,
    { wide: true },
  );

  const url = () => cleanCanvasUrl($('#cvUrl')?.value || getSettings().canvasUrl);
  const keepUrl = () => {
    const u = url();
    if (u && u !== getSettings().canvasUrl) setSettings({ canvasUrl: u });
    if ($('#cvScript')) $('#cvScript').value = bridgeScript(u);
    return u;
  };
  keepUrl();
  $('#cvUrl')?.addEventListener('change', keepUrl);
  $('#cvTokenBtn').onclick = () => {
    const u = keepUrl();
    if (!u) return toast('Type your Canvas address first (step 1).', { error: true });
    window.open(`${u}/profile/settings`, '_blank', 'noopener');
  };
  $('#cvScriptBtn').onclick = () => window.open('https://script.google.com/home/projects/create', '_blank', 'noopener');
  $('#cvCopy').onclick = async () => {
    const u = keepUrl();
    if (!u) return toast('Type your Canvas address first (step 1).', { error: true });
    try {
      await navigator.clipboard.writeText(bridgeScript(u));
      toast('Script copied. Paste it into Apps Script.');
    } catch {
      $('.cv-script').open = true;
      $('#cvScript').select();
      toast('Copy the script from the box (Ctrl C).');
    }
  };
  $('#cvForm').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('#cvMsg');
    const chk = checkBridgeUrl($('#cvBridge').value);
    if (!chk.ok) {
      msg.className = 'small warn';
      msg.textContent = chk.why;
      return;
    }
    if (!url()) {
      msg.className = 'small warn';
      msg.textContent = 'Type your Canvas address in step 1 too.';
      return;
    }
    msg.className = 'small muted';
    msg.textContent = 'Checking your bridge… (the first answer can take 10–20 seconds)';
    const btn = e.submitter || $('#cvForm button');
    btn.disabled = true;
    try {
      const j = await callBridge({ action: 'all' }, { url: chk.url, key: getSettings().canvasKey || '' });
      setSettings({ canvasBridge: chk.url, canvasUrl: url() });
      CV.data = j;
      CV.at = Date.now();
      CV.error = '';
      try {
        localStorage.setItem('cnt-canvas', JSON.stringify({ at: CV.at, data: j }));
      } catch {}
      apply();
      refresh();
      toast(`Canvas connected${j.me?.name ? `: hi ${j.me.name}` : ''}. ${j.courses.length} course${j.courses.length === 1 ? '' : 's'}, ${j.items.length} item${j.items.length === 1 ? '' : 's'} on your planner.`, { ms: 8000 });
      closeModal();
      canvasDialog();
    } catch (err) {
      msg.className = 'small warn';
      msg.textContent = /Wrong key/.test(err.message) ? 'The script has a different key. Copy the script again (step 3), paste it over the old one, save, and deploy a new version (Deploy → Manage deployments → ✎ → New version).' : err.message;
    } finally {
      btn.disabled = false;
    }
  };
  if (!on) return;

  $('#cvOff').onclick = () => {
    if (!confirm('Disconnect Canvas? Its due dates disappear from Home. Delete the Apps Script project too if you won’t reconnect.')) return;
    forgetCanvas();
    refresh();
    closeModal();
    toast('Canvas disconnected.');
  };
  const status = () => {
    const box = $('#cvStatus');
    if (!box) return;
    const d = CV.data;
    box.innerHTML = `<div class="row">${icon(CV.error ? 'warn' : 'check', 16)}<b>${CV.error ? 'Canvas couldn’t be updated' : `Connected${d?.me?.name ? ` · ${esc(d.me.name)}` : ''}`}</b><span class="grow"></span>
      <span class="muted small">${CV.loading ? 'Updating…' : CV.at ? `Updated ${ago(CV.at)}` : ''}</span><button type="button" id="cvNow" ${CV.loading ? 'disabled' : ''}>${icon('refresh', 14)} Update now</button></div>
      ${CV.error ? `<p class="warn small">${esc(CV.error)}</p>` : d ? `<p class="muted small">${d.courses.length} courses · ${d.items.filter((i) => i.type !== 'calendar_event').length} assignments and quizzes · ${d.announcements.length} announcements (last 3 weeks)</p>` : ''}`;
    $('#cvNow').onclick = async () => {
      const p = refreshCanvas({ force: true });
      status();
      await p;
      status();
      courses();
    };
  };
  const courses = () => {
    const box = $('#cvCourses');
    if (!box) return;
    const list = canvasCourses();
    const map = getSettings().canvasMap || {};
    box.innerHTML = list.length
      ? list
          .map((cc) => {
            const auto = autoMatchFor(cc);
            const cur = map[cc.id] || '';
            return `<div class="cv-course"><span>${dot(hubCourseFor(cc.id)?.color)}<b>${esc(cc.name)}</b><small class="muted">${esc([cc.code, cc.term, cc.score != null ? `${cc.score}%${cc.grade ? ` ${cc.grade}` : ''}` : ''].filter(Boolean).join(' · '))}</small></span>
              <select data-cc="${esc(String(cc.id))}" aria-label="App course for ${esc(cc.name)}">
                <option value="" ${cur === '' ? 'selected' : ''}>${auto ? `Auto: ${esc(auto.name)}` : 'Not linked'}</option>
                ${H.courses.map((c) => `<option value="${c.id}" ${cur === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                ${auto ? `<option value="-" ${cur === '-' ? 'selected' : ''}>Not linked</option>` : ''}
              </select></div>`;
          })
          .join('')
      : '<p class="muted small">No active courses came back from Canvas.</p>';
    $$('[data-cc]', box).forEach(
      (sel) =>
        (sel.onchange = () => {
          setSettings({ canvasMap: { ...(getSettings().canvasMap || {}), [sel.dataset.cc]: sel.value } });
          apply();
          refresh();
          courses();
        }),
    );
  };
  status();
  courses();
  if (!CV.at || Date.now() - CV.at > 5 * 60000) refreshCanvas({ force: true }).then(() => (status(), courses()));
}
