// The Settings dialog.
import { importAll } from '../store.js';
import { getSettings, setSettings, MODELS } from '../settings.js';
import { icon } from '../icons.js';
import { esc } from '../render.js';
import { testKey, AI_MODES } from '../ai.js';
import { speechSupported } from '../speech.js';
import { MODELS as STT_MODELS } from '../ondevice.js';
import { recordingSupported } from '../recorder.js';
import * as drive from '../drive.js';
import { lastSync, folderLink } from '../sync.js';
import { protectStorage, backupToDrive, backupToFile, lastBackup } from '../safety.js';
import { $, $$, S, copyDiagnostics, els, ink } from '../main.js';
import { ago, download, toast } from './util.js';
import { applyAppearance } from './appearance.js';
import { loadCourses, renderTimer, selectCourse } from './lectures.js';
import { driveReady, renderChat } from './chat.js';
import { renderSources } from './sources.js';
import { closeModal, openModal } from './modal.js';
import { renderMode, renderSetup } from './dialogs.js';
import { renderInkBar } from './drawing.js';
import { renderAiNotes, renderAiPlace, renderAiRow } from './ainotes.js';
import { renderLive } from './livesummary.js';
import { pomo } from './pomodoro.js';
import { resetLayout } from './panels.js';
import { flashOk } from './wire.js';
import { syncNow } from './libsync.js';

// ---------- Settings ----------

// Settings: a section list on the left, one section at a time on the right. Every change saves at once.
export const SETTING_SECTIONS = [
  ['assistant', 'sparkles', 'Assistant'],
  ['recording', 'mic', 'Recording & transcript'],
  ['ainotes', 'notebook', 'AI notes'],
  ['look', 'palette', 'Appearance & layout'],
  ['writing', 'pencil', 'Writing'],
  ['hub', 'home', 'Hub & calendar'],
  ['drive', 'cloud', 'Google Drive'],
  ['data', 'database', 'Your data'],
];
export const REC_COLORS = [
  ['', 'Red (default)', '#ff3b30'],
  ['#ff9500', 'Orange'],
  ['#ffcc00', 'Yellow'],
  ['#34c759', 'Green'],
  ['#00c7be', 'Teal'],
  ['#0a84ff', 'Blue'],
  ['#5e5ce6', 'Indigo'],
  ['#af52de', 'Purple'],
  ['#ff2d55', 'Pink'],
  ['#8e8e93', 'Graphite'],
];
export const ACCENT_COLORS = [
  ['', 'Blue (default)', '#0071e3'],
  ['#5e5ce6', 'Indigo'],
  ['#af52de', 'Purple'],
  ['#ff2d55', 'Pink'],
  ['#ff3b30', 'Red'],
  ['#ff9500', 'Orange'],
  ['#28a745', 'Green'],
  ['#00a3a3', 'Teal'],
  ['#6e6e73', 'Graphite'],
];
export function settingsDialog(section) {
  const s = getSettings();
  const sec = section || S.settingsSec || 'assistant';
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const sw = (name, on, title, hint = '', attrs = '') => `<label class="sw-row"><span class="sw-text"><b>${title}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="switch" name="${name}" ${on ? 'checked' : ''} ${attrs} /></label>`;
  const swatches = (name, list, cur) => {
    const known = list.some(([v]) => v === (cur || ''));
    return `<div class="swatches" role="radiogroup">${list
      .map(([v, label, shown]) => `<label class="swatch" title="${esc(label)}"><input type="radio" name="${name}" value="${v}" ${v === (cur || '') ? 'checked' : ''} /><span style="background:${shown || v}"></span></label>`)
      .join('')}<label class="swatch custom" title="Any colour"><input type="radio" name="${name}" value="custom" ${known ? '' : 'checked'} /><input type="color" name="${name}Custom" value="${known ? '#888888' : esc(cur)}" /></label></div>`;
  };
  const seg = (name, list, cur) => `<div class="seg set-seg">${list.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(cur) ? 'checked' : ''} /><span>${label}</span></label>`).join('')}</div>`;

  openModal(
    `<div class="settings">
      <nav class="set-nav">
        <h2>Settings</h2>
        <input type="search" id="setSearch" placeholder="Find a setting" autocomplete="off" />
        ${SETTING_SECTIONS.map(([id, ic, label]) => `<button type="button" data-sec="${id}">${icon(ic, 15)}<span>${label}</span></button>`).join('')}
        <span class="grow"></span>
        <span class="set-saved muted" id="setSaved">Changes save automatically</span>
      </nav>
      <form class="form set-body" id="settingsForm" autocomplete="off">
        <button type="button" class="icon-btn set-close" data-close title="Close (Esc)">${icon('x')}</button>

        <section data-sec="assistant"><h3>Assistant</h3>
          <div class="set-card">
            <label>Anthropic API key <small>Stored only in this browser. Get one at console.anthropic.com.</small>
              <div class="row"><input type="password" name="anthropicKey" value="${esc(s.anthropicKey)}" placeholder="sk-ant-…" style="flex:1" autocomplete="off" /><button type="button" id="testKeyBtn">Test</button></div></label>
            <label>Model for answers and study tools<select name="model">${MODELS.map((m) => opt(m.id, m.label, s.model)).join('')}</select></label>
            <details class="set-more"><summary>Other models <small>Quick answers and live notes</small></summary>
            <label>Model for Quick answers <small>A faster model answers sooner in class. Deep answers and study tools use the model above.</small><select name="quickModel"><option value="" ${s.quickModel ? '' : 'selected'}>Same as above</option>${MODELS.map((m) => opt(m.id, m.label, s.quickModel || '-')).join('')}</select></label>
            <label>Model for live notes while recording <small>Runs every ~30 seconds: a fast, cheap model is best.</small><select name="liveModel">${MODELS.map((m) => opt(m.id, m.label, s.liveModel || s.model)).join('')}</select></label>
            </details>
          </div>
          <div class="set-card">
            <label>Default mode for new courses <small>Each course can override this.</small>
              ${seg('aiMode', Object.entries(AI_MODES).map(([k, m]) => [k, `${m.label}<small>${m.hint}</small>`]), s.aiMode)}</label>
            ${sw('webSearch', s.webSearch, 'Web search', 'The assistant can look things up online and cite the pages (small extra cost per search). Also the globe button in the Assistant.')}
          </div>
          <div class="set-card">
            <label>Lecture transcript the assistant sees <small>Minutes of the most recent transcript sent with each question.</small>
              <input type="number" name="transcriptMinutes" min="1" max="120" value="${s.transcriptMinutes}" class="num" /></label>
            <label>Send every source when the course has fewer than <small>Characters (about 4 per token). Bigger courses use a smart search for each question.</small>
              <input type="number" name="fullContextChars" min="0" step="50000" value="${s.fullContextChars}" class="num wide" /></label>
          </div>
        </section>

        <section data-sec="recording"><h3>Recording &amp; transcript</h3>
          <div class="set-card">
            ${sw('recordWithClass', s.recordWithClass, 'Record starts the live transcript', 'Off: the Record button only runs the timer, with a separate microphone button.')}
            ${sw('recordAudio', s.recordAudio, 'Save the lecture audio', 'Kept on this device so you can replay from any timestamp.', recordingSupported ? '' : 'disabled')}
          </div>
          <div class="set-card">
            <label>Transcription engine <small>Auto uses Chrome/Edge's speech service where it works and the on-device engine elsewhere, switching if one fails.</small>
              <select name="sttEngine">${opt('auto', 'Auto (recommended)', s.sttEngine || 'auto')}${opt('ondevice', 'On-device (Whisper: any browser, private, a few seconds behind)', s.sttEngine)}<option value="browser" ${s.sttEngine === 'browser' ? 'selected' : ''} ${speechSupported ? '' : 'disabled'}>Browser speech service (Chrome / Edge, fastest)</option></select></label>
            <label>On-device model <small>Downloaded once, then works offline. Bigger is more accurate but slower.</small>
              <select name="sttModel">${Object.entries(STT_MODELS).map(([k, m]) => opt(k, m.label, s.sttModel || 'base')).join('')}</select></label>
            <label>Language<input type="text" name="speechLang" value="${esc(s.speechLang)}" placeholder="en-US, en-GB, el-GR, fr-FR…" class="num wide" /></label>
          </div>
          <p class="hint">Only record where you're allowed to: check your school's and lecturer's rules on recording.</p>
        </section>

        <section data-sec="ainotes"><h3>AI notes</h3>
          <div class="set-card">
            ${sw('aiNotesAuto', s.aiNotesAuto, 'The AI writes notes while you record', 'Formatted notes from the transcript as the lecture happens.')}
            <label>How much the AI writes
              ${seg('aiNotesDetail', [['brief', 'Brief<small>Main points only</small>'], ['balanced', 'Balanced<small>Points and key details</small>'], ['detailed', 'Detailed<small>Everything said</small>']], s.aiNotesDetail || 'brief')}</label>
            <label>Where they go
              ${seg('aiNotesPlace', [['separate', 'Their own pane<small>Split view, next to yours</small>'], ['inline', 'Into my notes<small>Marked with a blue bar</small>']], s.aiNotesPlace === 'inline' ? 'inline' : 'separate')}</label>
            <label>Update every <small>Seconds. Shorter is more real-time but makes more requests.</small>
              <span class="row"><input type="range" name="aiNotesEvery" min="20" max="180" step="5" value="${s.aiNotesEvery}" /><output id="aiEveryOut">${s.aiNotesEvery}s</output></span></label>
          </div>
          <div class="set-card">
            <label>Live summary every <small>Minutes while recording (0 = only when you press Summarize).</small>
              <input type="number" name="liveSummaryMinutes" min="0" max="60" value="${s.liveSummaryMinutes}" class="num" /></label>
          </div>
        </section>

        <section data-sec="look"><h3>Appearance &amp; layout</h3>
          <div class="set-card">
            <label>Theme ${seg('theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], s.theme)}</label>
            <label>Record button colour ${swatches('recColor', REC_COLORS, s.recColor)}</label>
            <label>Accent colour <small>Buttons, links and highlights.</small> ${swatches('accentColor', ACCENT_COLORS, s.accentColor)}</label>
          </div>
          <div class="set-card">
            <label>Notes font ${seg('editorFont', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']], s.editorFont)}</label>
            <label>Notes text size <span class="row"><input type="range" name="fontSize" min="12" max="26" value="${s.fontSize}" /><output id="fontOut">${s.fontSize}px</output></span></label>
            <label>Page width ${seg('pageWidth', [['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full width']], s.pageWidth || 'normal')}</label>
            <label>Transcript text size <span class="row"><input type="range" name="transcriptSize" min="11" max="20" step="0.5" value="${s.transcriptSize || 13.5}" /><output id="trOut">${s.transcriptSize || 13.5}px</output></span></label>
          </div>
          <div class="set-card">
            <div class="sw-row"><span class="sw-text"><b>Pane sizes</b><small>Drag the edges of the sidebar, the assistant panel, the split view and the Lecture tab to resize them. Double-click an edge to reset it.</small></span><button type="button" id="resetLayoutBtn">Reset all</button></div>
          </div>
        </section>

        <section data-sec="writing"><h3>Writing</h3>
          <div class="set-card">
            ${sw('smartSymbols', s.smartSymbols, 'Smart symbols', '-&gt; becomes →, != becomes ≠, &gt;= becomes ≥ …')}
            ${sw('autoTimestamp', s.autoTimestamp, 'Timestamp every new paragraph')}
            ${sw('penOnly', s.penOnly, 'Drawing: pen only', 'Fingers scroll; only a stylus draws.')}
          </div>
          <div class="set-card">
            <div class="row"><label>Focus timer <small>minutes</small><input type="number" name="pomodoroWork" min="5" max="120" value="${s.pomodoroWork}" class="num" /></label><label>Break <small>minutes</small><input type="number" name="pomodoroBreak" min="1" max="60" value="${s.pomodoroBreak}" class="num" /></label></div>
          </div>
        </section>

        <section data-sec="hub"><h3>Hub &amp; calendar</h3>
          <div class="set-card">
            <label>When the app opens ${seg('hubStart', [['today', 'Show Today'], ['notes', 'Show my last lecture']], s.hubStart || 'today')}</label>
          </div>
          <div class="set-card">
            ${sw('gcalSync', s.gcalSync, 'Two-way sync with Google Calendar', 'Uses your Google sign-in from Google Drive below. Enable the Google Calendar API in the same Google Cloud project (README → "Google Calendar").')}
            <div class="row"><button type="button" id="gcalConnectBtn">Connect Google Calendar</button></div>
          </div>
          <div class="set-card">
            <div class="row"><span><b>Lecture Brain</b><br /><small class="hint">${s.plaudFolder ? `Reading transcripts from <b>${esc(s.plaudFolder.name)}</b> in Google Drive.` : 'Turn recording transcripts (e.g. Plaud’s) in a Google Drive folder into lectures with notes.'}</small></span><span class="grow"></span><button type="button" id="plaudBtn">${s.plaudFolder ? 'Import new' : 'Choose folder'}</button></div>
          </div>
          <div class="set-card">
            <div class="row"><span><b>Gmail</b><br /><small class="hint" id="gmailInfo">${s.gmail ? 'Connected, read-only: Ask Claude can search and read your email. It can’t send or change anything.' : 'Let Ask Claude search and read your email (read-only), e.g. “anything from my professors this week?”. Uses your Google sign-in; turn on the Gmail API first (README → “Gmail”).'}</small></span><span class="grow"></span><button type="button" id="gmailBtn">${s.gmail ? 'Disconnect' : 'Connect Gmail'}</button></div>
          </div>
          <div class="set-card">
            <div class="row"><span><b>Canvas</b><br /><small class="hint">What's due, announcements and grades, through a small script in your Google account.</small></span><span class="grow"></span><button type="button" id="canvasConnectBtn">${s.canvasBridge ? 'Canvas settings' : 'Connect Canvas'}</button></div>
          </div>
        </section>

        <section data-sec="drive"><h3>Google Drive</h3>
          <div class="set-card">
            <label>OAuth Client ID <small>One-time setup, about 5 minutes (README → "Google Drive setup"). This address must be an authorized JavaScript origin: <code>${esc(location.origin)}</code></small>
              <input type="text" name="googleClientId" value="${esc(s.googleClientId)}" placeholder="1234-abc.apps.googleusercontent.com" /></label>
            <div class="row"><button type="button" id="driveConnectBtn">${drive.isConnected() ? '✓ Connected' : 'Connect Google Drive'}</button></div>
          </div>
          <div class="set-card">
            ${sw('driveAutoSave', s.driveAutoSave, 'Keep notes saved to Drive up to date', 'Every minute while you type.')}
            ${sw('driveSync', s.driveSync, 'Keep my library in Google Drive', 'Syncs courses, lectures, course files and flashcards across your devices (Class Notes/App library). Your API key and settings stay on each device.')}
            ${sw('driveSyncAudio', s.driveSyncAudio !== false, 'Include audio recordings', 'Uses more Drive space.')}
            <div class="row"><button type="button" id="libSyncNow">Sync now</button><span class="hint" id="libSyncInfo">${lastSync() ? `Last synced ${ago(lastSync())}.` : 'Not synced yet.'}${folderLink() ? ` <a href="${folderLink()}" target="_blank" rel="noopener">Open in Drive</a>` : ''}</span></div>
          </div>
        </section>

        <section data-sec="data"><h3>Your data</h3>
          <div class="set-card">
            <p class="hint" style="margin:0">Everything is stored in this browser. <span id="storageInfo"></span></p>
            <p class="hint" style="margin:0">Last backup: <b>${lastBackup() ? ago(lastBackup()) : 'never'}</b>. ${s.driveSync ? 'Your library is kept in Google Drive.' : s.googleClientId ? 'While you are signed in to Drive, a backup is saved there every week (Class Notes/Backups).' : 'Set up Google Drive to back up automatically.'}</p>
            <div class="row"><button type="button" id="exportBtn">${icon('download', 14)} Export backup</button>${s.googleClientId ? `<button type="button" id="driveBackupBtn">${icon('cloud', 14)} Back up to Drive now</button>` : ''}<label class="btn">${icon('folder', 14)} Import backup<input type="file" id="importInput" accept=".json" hidden /></label></div>
          </div>
          <div class="set-card">
            <div class="sw-row"><span class="sw-text"><b>Something not working?</b><small>Copies a short report of recent problems and your setup (never your API key, notes or transcripts) to paste into a message.</small></span><button type="button" id="diagBtn">Copy diagnostics</button></div>
          </div>
        </section>
        <p class="hint set-nohit" hidden>No setting matches.</p>
      </form>
    </div>`,
    { wide: true },
  );
  els.modal.classList.add('settings-modal');
  const form = $('#settingsForm');
  const box = $('.settings', els.modalBody);
  const showSec = (id) => {
    S.settingsSec = id;
    box.classList.remove('searching');
    $$('.set-card, .set-card > *', box).forEach((x) => (x.hidden = false));
    $('.set-nohit', box).hidden = true;
    $$('.set-nav [data-sec]', box).forEach((b) => b.classList.toggle('active', b.dataset.sec === id));
    $$('.set-body > section', box).forEach((x) => (x.hidden = x.dataset.sec !== id));
    $('.set-body', box).scrollTop = 0;
  };
  showSec(sec);
  $$('.set-nav [data-sec]', box).forEach((b) => (b.onclick = () => ((($('#setSearch').value = '')), showSec(b.dataset.sec))));
  // Find a setting: show every section, only the matching rows.
  $('#setSearch').oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) return showSec(S.settingsSec);
    box.classList.add('searching');
    let any = false;
    $$('.set-body > section', box).forEach((x) => {
      let hit = 0;
      $$('.set-card > label, .set-card > .sw-row, .set-card > .row, .set-card > div, .set-card > details', x).forEach((row) => {
        const m = row.textContent.toLowerCase().includes(q);
        row.hidden = !m;
        if (m && row.tagName === 'DETAILS') row.open = true;
        hit += m;
      });
      x.hidden = !hit;
      $$('.set-card', x).forEach((c) => (c.hidden = ![...c.children].some((r) => !r.hidden)));
      any ||= !!hit;
    });
    $('.set-nohit', box).hidden = any;
  };

  const pick = (f, name) => (f.get(name) === 'custom' ? f.get(`${name}Custom`) : f.get(name) || '');
  const read = () => {
    const f = new FormData(form);
    return {
      anthropicKey: f.get('anthropicKey').trim(),
      model: f.get('model'),
      liveModel: f.get('liveModel'),
      quickModel: f.get('quickModel') || '',
      fullContextChars: Number(f.get('fullContextChars')) || 0,
      transcriptMinutes: Number(f.get('transcriptMinutes')) || 10,
      googleClientId: f.get('googleClientId').trim(),
      driveAutoSave: f.get('driveAutoSave') === 'on',
      driveSync: f.get('driveSync') === 'on',
      driveSyncAudio: f.get('driveSyncAudio') === 'on',
      theme: f.get('theme'),
      editorFont: f.get('editorFont'),
      fontSize: Number(f.get('fontSize')) || 16,
      smartSymbols: f.get('smartSymbols') === 'on',
      autoTimestamp: f.get('autoTimestamp') === 'on',
      speechLang: f.get('speechLang').trim() || 'en-US',
      aiMode: f.get('aiMode'),
      webSearch: f.get('webSearch') === 'on',
      recordAudio: f.get('recordAudio') === 'on' || (!recordingSupported && getSettings().recordAudio),
      liveSummaryMinutes: Math.max(0, Number(f.get('liveSummaryMinutes')) || 0),
      aiNotesAuto: f.get('aiNotesAuto') === 'on',
      aiNotesPlace: f.get('aiNotesPlace') === 'inline' ? 'inline' : 'separate',
      aiNotesDetail: f.get('aiNotesDetail') || 'brief',
      recordWithClass: f.get('recordWithClass') === 'on',
      sttEngine: f.get('sttEngine'),
      sttModel: f.get('sttModel'),
      aiNotesEvery: Math.max(20, Number(f.get('aiNotesEvery')) || 30),
      penOnly: f.get('penOnly') === 'on',
      pomodoroWork: Number(f.get('pomodoroWork')) || 25,
      pomodoroBreak: Number(f.get('pomodoroBreak')) || 5,
      recColor: pick(f, 'recColor'),
      accentColor: pick(f, 'accentColor'),
      pageWidth: f.get('pageWidth') || 'normal',
      transcriptSize: Number(f.get('transcriptSize')) || 13.5,
      hubStart: f.get('hubStart') || 'today',
      gcalSync: f.get('gcalSync') === 'on',
    };
  };
  let timer;
  const apply = () => {
    const before = getSettings();
    const next = read();
    setSettings(next);
    applyAppearance();
    renderInkBar();
    renderLive();
    renderAiNotes();
    renderSetup();
    renderTimer();
    renderMode();
    renderAiRow();
    pomo.render();
    ink.redraw();
    renderSources();
    if (!S.note?.chat.length) renderChat();
    if (before.aiNotesPlace !== next.aiNotesPlace) renderAiPlace?.();
    if (before.gcalSync !== next.gcalSync) document.dispatchEvent(new CustomEvent(next.gcalSync ? 'cnt-hub-changed' : 'cnt-gcal-off'));
    const saved = $('#setSaved');
    if (saved) {
      saved.textContent = '✓ Saved';
      saved.classList.add('ok');
      clearTimeout(S.savedT);
      S.savedT = setTimeout(() => saved.isConnected && ((saved.textContent = 'Changes save automatically'), saved.classList.remove('ok')), 1500);
    }
  };
  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(apply, ms);
  };
  form.addEventListener('input', (e) => {
    if (e.target.name === 'aiNotesEvery') $('#aiEveryOut').textContent = `${e.target.value}s`;
    if (e.target.name === 'fontSize') $('#fontOut').textContent = `${e.target.value}px`;
    if (e.target.name === 'transcriptSize') $('#trOut').textContent = `${e.target.value}px`;
    // Picking a custom colour selects the custom swatch.
    if (/Custom$/.test(e.target.name)) $(`input[name=${e.target.name.replace(/Custom$/, '')}][value=custom]`, form).checked = true;
    later(e.target.type === 'text' || e.target.type === 'password' || e.target.type === 'number' ? 600 : 80);
  });
  form.addEventListener('change', () => later(50));
  form.onsubmit = (e) => (e.preventDefault(), apply());
  els.modal.addEventListener('close', () => {
    clearTimeout(timer);
    els.modal.classList.remove('settings-modal');
  }, { once: true });
  // Save anything still pending when the dialog closes.
  $$('[data-close]', els.modalBody).forEach((b) => b.addEventListener('click', () => timer && apply(), { capture: true }));

  $('#gcalConnectBtn').onclick = () => {
    apply();
    closeModal();
    document.dispatchEvent(new CustomEvent('cnt-gcal-connect'));
  };
  $('#plaudBtn').onclick = async () => {
    apply();
    closeModal();
    const m = await import('../hub/plaud.js');
    m.plaudDialog();
  };
  $('#gmailBtn').onclick = async (e) => {
    const b = e.currentTarget;
    const { gmailOn, connectGmail, disconnectGmail } = await import('../hub/gmail.js');
    if (gmailOn()) {
      disconnectGmail();
      b.textContent = 'Connect Gmail';
      $('#gmailInfo').textContent = 'Disconnected. Ask Claude no longer reads your email.';
      return;
    }
    apply();
    b.disabled = true;
    try {
      const email = await connectGmail();
      b.textContent = 'Disconnect';
      $('#gmailInfo').textContent = `Connected${email ? ` (${email})` : ''}, read-only: Ask Claude can search and read your email.`;
      toast('Gmail connected.');
    } catch (err) {
      $('#gmailInfo').innerHTML = `<span class="warn">${esc(err.message)}</span>`;
    } finally {
      b.disabled = false;
    }
  };
  $('#canvasConnectBtn').onclick = () => {
    apply();
    closeModal();
    document.dispatchEvent(new CustomEvent('cnt-canvas-connect'));
  };
  $('#resetLayoutBtn').onclick = () => {
    resetLayout();
    toast('Pane sizes reset');
  };
  $('#testKeyBtn').onclick = async (e) => {
    setSettings({ anthropicKey: read().anthropicKey, model: read().model });
    e.target.textContent = '…';
    try {
      await testKey();
      e.target.textContent = '✓ Works';
      flashOk(e.target);
    } catch (err) {
      e.target.textContent = 'Test';
      toast(err.status === 401 ? 'That API key was rejected.' : err.message, { error: true, ms: 6000 });
    }
  };
  $('#driveConnectBtn').onclick = async (e) => {
    setSettings({ googleClientId: read().googleClientId });
    try {
      await drive.connect();
      e.target.textContent = '✓ Connected';
    } catch (err) {
      toast(err.message, { error: true, ms: 7000 });
    }
  };
  $('#libSyncNow').onclick = () => {
    setSettings({ googleClientId: read().googleClientId, driveSync: true, driveSyncAudio: $('[name=driveSyncAudio]', els.modalBody).checked });
    $('[name=driveSync]', els.modalBody).checked = true;
    syncNow({ manual: true });
  };
  $('#exportBtn').onclick = async (e) => (await backupToFile(download), flashOk(e.target));
  $('#diagBtn').onclick = copyDiagnostics;
  if ($('#driveBackupBtn'))
    $('#driveBackupBtn').onclick = async (e) => {
      e.target.disabled = true;
      try {
        await driveReady();
        const name = await backupToDrive();
        toast(`Backup saved to Google Drive: Class Notes/Backups/${name}`);
        flashOk(e.target);
      } catch (err) {
        toast(err.message, { error: true, ms: 7000 });
      } finally {
        e.target.disabled = false;
      }
    };
  (async () => {
    try {
      const est = await navigator.storage?.estimate?.();
      const kept = await protectStorage();
      const el = $('#storageInfo');
      if (el && est) el.innerHTML = `${(est.usage / 1e6).toFixed(1)} MB used. ${kept ? '✓ Protected: the browser won\'t clear it to free space.' : '<b>Not protected</b>: the browser may clear it when your disk is full, so keep backups (installing the app helps).'}`;
    } catch {}
  })();
  $('#importInput').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const replace = confirm('Replace everything with this backup?\n\nOK = replace all data\nCancel = merge it with what is here');
      await importAll(data, { replace });
      closeModal();
      await loadCourses();
      await selectCourse(S.courses[0]?.id);
      toast('Backup imported');
    } catch (err) {
      toast(err.message, { error: true });
    }
  };
}
