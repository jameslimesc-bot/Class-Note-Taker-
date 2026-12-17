// Library sync with Google Drive.
import { store } from '../store.js';
import { getSettings, setSettings } from '../settings.js';
import { icon } from '../icons.js';
import * as drive from '../drive.js';
import { syncLibrary, lastSync, folderLink } from '../sync.js';
import { $, S } from '../main.js';
import { ago, toast } from './util.js';
import { loadCourses, openNote, renderCourses, renderNoteList, saveNow, selectCourse, sortNotes } from './lectures.js';
import { renderSources } from './sources.js';
import { closeModal, openModal } from './modal.js';
import { settingsDialog } from './settings-ui.js';
import { renderDue } from './flashcards.js';

export function markLibDirty() {
  S.libDirty = true;
  renderSyncBtn();
}
export function renderSyncBtn() {
  const b = $('#libSyncBtn');
  if (!b) return;
  const s = getSettings();
  let ic = 'cloud';
  let title = 'Keep your library in your Google Drive (click to set up)';
  let cls = 'off';
  if (s.driveSync) {
    if (S.libSyncing) [ic, title, cls] = ['cloud', 'Syncing with Google Drive…', 'busy'];
    else if (S.libSyncError) [ic, title, cls] = ['cloud-alert', `Sync problem: ${S.libSyncError}. Click to try again.`, 'error'];
    else if (!drive.isConnected()) [ic, title, cls] = ['cloud-off', 'Sync paused: click to sign in to Google Drive', 'paused'];
    else [ic, title, cls] = ['cloud-check', `Synced with Google Drive${lastSync() ? ` ${ago(lastSync())}` : ''}. Click to sync now.`, 'ok'];
  }
  if (b.dataset.ic !== ic) {
    b.dataset.ic = ic;
    b.innerHTML = icon(ic);
  }
  b.title = title;
  b.className = `icon-btn sync-btn ${cls}`;
}
/**
 * Sync the library. manual: from a click (may open Google sign-in). startup/background: only when
 * already signed in, otherwise the cloud icon shows "paused" until you click it.
 */
export async function syncNow({ manual = false } = {}) {
  const s = getSettings();
  if (!s.driveSync && !manual) return;
  if (!s.driveSync && manual) return syncSetup();
  if (S.libSyncing) return manual && toast('Already syncing…');
  if (!drive.isConnected()) {
    if (!manual) return renderSyncBtn();
    try {
      await drive.connect();
    } catch (e) {
      S.libSyncError = e.message;
      renderSyncBtn();
      return toast(e.message, { error: true, ms: 7000 });
    }
  }
  if (!navigator.onLine) return manual && toast('You are offline. Your notes are safe on this device and will sync later.');
  S.libSyncing = true;
  S.libSyncError = '';
  S.libDirty = false;
  renderSyncBtn();
  const info = () => $('#libSyncInfo');
  try {
    if (S.note) await saveNow();
    const res = await syncLibrary({
      includeAudio: s.driveSyncAudio !== false,
      // A recording that is still being made is synced once it's finished.
      skip: (type, rec) => type === 'audio' && !!S.recorder && rec.noteId === S.note?.id,
      onProgress: (m) => info() && (info().textContent = m),
      confirmMassDelete: async (n) => confirm(`Google Drive says ${n} items were deleted on another device. Delete them here too?\n\nCancel keeps them (they will be uploaded again).`),
    });
    if (res.changed.size) await refreshAfterSync(res.changed);
    const parts = [res.down && `${res.down} updated from Drive`, res.up && `${res.up} uploaded`, res.removed && `${res.removed} removed`, res.conflicts && `${res.conflicts} edited on two devices (the newer version kept, the other is in History)`].filter(Boolean);
    if (manual) toast(parts.length ? `Synced: ${parts.join(', ')}.` : 'Everything is in sync.', { ms: 5000 });
    else if (res.down || res.conflicts) toast(`Synced from Google Drive: ${parts.join(', ')}.`);
    if (info()) info().innerHTML = `Last synced just now. <a href="${folderLink()}" target="_blank" rel="noopener">Open in Drive</a>`;
  } catch (e) {
    console.error(e);
    S.libSyncError = e.message.replace(/^Google Drive: /, '');
    if (manual) toast(`Sync failed: ${S.libSyncError}`, { error: true, ms: 7000 });
    if (info()) info().textContent = `Sync failed: ${S.libSyncError}`;
  } finally {
    S.libSyncing = false;
    renderSyncBtn();
  }
}
/** Show what came in from Drive without interrupting a recording. */
export async function refreshAfterSync(changed) {
  await loadCourses();
  if (!S.course || !S.courses.some((c) => c.id === S.course.id)) {
    if (S.recorder || S.transcriber) return renderCourses();
    renderCourses();
    if (!S.courses.length) return;
    if ($('#welcomeGo')) closeModal(); // a new device: your library just arrived
    toast('Your library was loaded from Google Drive.');
    return selectCourse(S.courses[0].id);
  }
  S.course = S.courses.find((c) => c.id === S.course.id);
  renderCourses();
  S.notes = await store.byCourse('notes', S.course.id);
  S.sources = await store.byCourse('sources', S.course.id);
  S.cards = await store.byCourse('cards', S.course.id);
  sortNotes();
  renderNoteList();
  renderSources();
  renderDue();
  const cur = S.note?.id;
  if (cur && changed.has(`notes/${cur}`) && !S.recorder && !S.transcriber) {
    const still = S.notes.find((n) => n.id === cur);
    if (still) await openNote(cur, { skipSave: true });
    else if (S.notes[0]) await openNote(S.notes[0].id, { skipSave: true });
  }
}
export function syncSetup() {
  openModal(`<h2>Keep your library in Google Drive <button class="icon-btn" data-close>${icon('x')}</button></h2>
    <p>Your courses, lectures (with pictures and drawings), course files, flashcards and recordings are saved to <b>Class Notes/App library</b> in your own Google Drive, and kept in sync on every device where you open this app and sign in.</p>
    <ul class="hint">
      <li>Only you can see it: it's in your Drive, and the app can only open files it created.</li>
      <li>Changes sync automatically every few minutes while you're signed in. Click the cloud icon (bottom left) to sync right away.</li>
      <li>On another device: open the app, add the same Google Client ID in Settings, and click the cloud icon.</li>
      <li>Your Anthropic API key and settings are not uploaded; add the key on each device.</li>
    </ul>
    <label class="check"><input type="checkbox" id="syncAudio" ${getSettings().driveSyncAudio !== false ? 'checked' : ''} /> Include audio recordings (uses more Drive space)</label>
    <div class="modal-foot"><button data-close>Not now</button><button class="primary" id="syncStart">Turn on and sync</button></div>`);
  $('#syncStart').onclick = () => {
    if (!getSettings().googleClientId) {
      closeModal();
      toast('First add your Google OAuth Client ID in Settings → Google Drive (see the README).', { error: true, ms: 8000 });
      return settingsDialog();
    }
    setSettings({ driveSync: true, driveSyncAudio: $('#syncAudio').checked });
    closeModal();
    syncNow({ manual: true });
  };
}
