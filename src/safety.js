// Keeping your notes safe: ask the browser not to clear this app's storage, and make regular backups.
import { exportAll } from './store.js';
import { getSettings } from './settings.js';
import * as drive from './drive.js';
import { logEvent } from './diag.js';

const LAST = 'cnt-last-backup';
const WEEK = 7 * 86400000;
const KEEP = 6; // backups kept in Drive

export const lastBackup = () => Number(localStorage.getItem(LAST) || 0);
const markBackedUp = () => {
  try {
    localStorage.setItem(LAST, String(Date.now()));
  } catch {}
};

/**
 * Browsers may delete a site's storage when the disk runs low, unless the site is marked "persistent".
 * Returns true when this app's storage is protected.
 */
export async function protectStorage() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    const ok = await navigator.storage.persist();
    logEvent('info', `persistent storage ${ok ? 'granted' : 'not granted'}`);
    return ok;
  } catch {
    return false;
  }
}

/** Save a full backup file to Drive (Class Notes/Backups), keeping the newest few. */
export async function backupToDrive() {
  const data = JSON.stringify(await exportAll());
  const root = await drive.findFolder('Class Notes');
  const folder = await drive.findFolder('Backups', root);
  const name = `class-notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const existing = await drive.listFiles(folder);
  const same = existing.find((f) => f.name === name);
  await drive.uploadFile({ id: same?.id, name, parent: folder, data });
  // Keep only the newest backups.
  const old = existing.filter((f) => f.name.startsWith('class-notes-backup-') && f.name !== name).sort((a, b) => b.name.localeCompare(a.name)).slice(KEEP - 1);
  for (const f of old) await drive.deleteFile(f.id).catch(() => {});
  markBackedUp();
  return name;
}

/** Download a backup file to this computer. */
export async function backupToFile(download) {
  download(`class-notes-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await exportAll()), 'application/json');
  markBackedUp();
}

/**
 * Once a week: back up to Drive by itself when signed in; otherwise remind (once per session) with a one-click backup.
 * `remind(text, actionLabel, run)` shows the reminder.
 */
export async function weeklyBackup({ hasData, remind, download }) {
  if (!hasData || Date.now() - lastBackup() < WEEK) return;
  // No reminder in the first few days of using the app: there's little to lose yet.
  let first = 0;
  try {
    first = +localStorage.getItem('cnt-first-seen') || 0;
    if (!first) localStorage.setItem('cnt-first-seen', String((first = Date.now())));
  } catch {}
  if (!lastBackup() && Date.now() - first < 3 * 86400000) return;
  const s = getSettings();
  if (s.driveSync) return markBackedUp(); // the whole library is already kept in Drive
  if (s.googleClientId && drive.isConnected()) {
    try {
      const name = await backupToDrive();
      logEvent('info', `weekly backup saved to Drive: ${name}`);
      return;
    } catch (e) {
      logEvent('warn', 'weekly Drive backup failed', e);
    }
  }
  if (sessionStorage.getItem('cnt-backup-reminded')) return;
  try {
    sessionStorage.setItem('cnt-backup-reminded', '1');
  } catch {}
  const days = lastBackup() ? Math.round((Date.now() - lastBackup()) / 86400000) : null;
  remind(
    `${days ? `Your last backup was ${days} days ago.` : "You haven't made a backup yet."} Your notes live only in this browser${s.googleClientId ? '; turn on Settings → Google Drive → Keep my library in Google Drive to keep them safe automatically' : ''}.`,
    'Back up now',
    () => backupToFile(download),
  );
}
