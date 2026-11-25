// Google Drive: sign in (Google Identity Services), browse folders, pull course files, save notes.
import { getSettings } from './settings.js';
import { extractSections, textToSections, slidesTextToSections, canExtract } from './extract.js';

const SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const GDOC = 'application/vnd.google-apps.document';
const GSLIDES = 'application/vnd.google-apps.presentation';
const GSHEET = 'application/vnd.google-apps.spreadsheet';
const SHORTCUT = 'application/vnd.google-apps.shortcut';

let token = null;
let tokenExpiry = 0;
let tokenClient = null;
let gisLoaded = null;

function loadGis() {
  if (!gisLoaded) {
    gisLoaded = new Promise((resolve, reject) => {
      if (window.google?.accounts?.oauth2) return resolve();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoaded = null;
        reject(new Error('Could not load Google sign-in. Check your connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return gisLoaded;
}

export const isConnected = () => !!token && Date.now() < tokenExpiry;

export async function connect({ silent = false } = {}) {
  const clientId = getSettings().googleClientId?.trim();
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first (see README → "Google Drive setup").');
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        token = resp.access_token;
        tokenExpiry = Date.now() + (Number(resp.expires_in) - 60) * 1000;
        try {
          sessionStorage.setItem('cnt-gtoken', JSON.stringify({ token, tokenExpiry }));
        } catch {}
        resolve(token);
      },
      error_callback: (err) => reject(new Error(err?.message || 'Google sign-in was closed.')),
    });
    tokenClient.requestAccessToken({ prompt: silent ? '' : undefined });
  });
}

// Reuse a token from this tab session so a page reload mid-class doesn't need a new sign-in.
try {
  const saved = JSON.parse(sessionStorage.getItem('cnt-gtoken') || 'null');
  if (saved && Date.now() < saved.tokenExpiry) ({ token, tokenExpiry } = saved);
} catch {}

async function ensureToken() {
  if (isConnected()) return token;
  return connect({ silent: true });
}

async function api(path, { method = 'GET', headers = {}, body, raw = false, base = API } = {}, retry = true) {
  const t = await ensureToken();
  const res = await fetch(path.startsWith('http') ? path : base + path, {
    method,
    headers: { Authorization: `Bearer ${t}`, ...headers },
    body,
  });
  if (res.status === 401 && retry) {
    token = null;
    return api(path, { method, headers, body, raw, base }, false);
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    let reason = '';
    try {
      const j = (await res.json()).error;
      msg = j?.message || msg;
      reason = j?.errors?.[0]?.reason || '';
    } catch {}
    const err = new Error(`Google Drive: ${msg}`);
    err.status = res.status;
    err.reason = reason;
    throw err;
  }
  return raw ? res : res.json();
}

const FIELDS = 'id,name,mimeType,modifiedTime,size,parents,shortcutDetails,webViewLink,appProperties';

// Private Drive tag on every file and folder this app creates (other tools use their own, e.g. gtsync=1).
const TAG = { cnt: '1' };
export const isOwnFile = (f) => f?.appProperties?.cnt === '1';

/** Name comparison that ignores case, accents and punctuation ("Notes" = "notes" = "NOTES!"). */
export const normName = (s) => (s || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

async function list(q, { orderBy = 'folder,name', pageSize = 200 } = {}) {
  const files = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: String(pageSize),
      orderBy,
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const r = await api(`/files?${params}`);
    files.push(...r.files);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return files;
}

/** Folders inside a folder ('root' for My Drive, 'shared' for Shared with me). */
export function listFolders(parent = 'root') {
  if (parent === 'shared') return list(`sharedWithMe and mimeType='${FOLDER}' and trashed=false`);
  return list(`'${parent}' in parents and mimeType='${FOLDER}' and trashed=false`);
}

export function searchFolders(name) {
  const safe = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return list(`name contains '${safe}' and mimeType='${FOLDER}' and trashed=false`, { orderBy: 'modifiedTime desc', pageSize: 50 });
}

export function getFile(id) {
  return api(`/files/${id}?fields=${FIELDS}&supportsAllDrives=true`);
}

/** Pull a folder id out of a pasted Drive link (or accept a raw id). */
export function parseFolderId(input) {
  const s = input.trim();
  const m = s.match(/folders\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  if (/^[\w-]{10,}$/.test(s)) return s;
  return null;
}

export function isUsable(f) {
  return [GDOC, GSLIDES, GSHEET].includes(f.mimeType) || canExtract(f.name, f.mimeType);
}

/**
 * Every usable file under a folder, recursing into sub-folders (path recorded for display).
 * Skips this app's own files and folders, and a "Notes" folder directly inside the linked folder,
 * so saved lecture notes are never pulled back in as course sources.
 */
export async function listFolderFiles(folderId, path = '', depth = 0, seen = new Set()) {
  if (seen.has(folderId) || depth > 6) return [];
  seen.add(folderId);
  const items = await list(`'${folderId}' in parents and trashed=false`);
  const out = [];
  for (let f of items) {
    if (f.mimeType === SHORTCUT && f.shortcutDetails?.targetId) {
      try {
        f = { ...(await getFile(f.shortcutDetails.targetId)), name: f.name };
      } catch {
        continue;
      }
    }
    if (isOwnFile(f)) continue;
    if (f.mimeType === FOLDER) {
      if (depth === 0 && normName(f.name) === 'notes') continue;
      out.push(...(await listFolderFiles(f.id, `${path}${f.name}/`, depth + 1, seen)));
    } else if (isUsable(f)) out.push({ ...f, path });
  }
  return out;
}

async function exportText(id, mime) {
  const res = await api(`/files/${id}/export?mimeType=${encodeURIComponent(mime)}`, { raw: true });
  return res.text();
}

/** Download + extract a Drive file into sections. */
export async function fetchSections(file) {
  if (file.mimeType === GDOC) {
    let text;
    try {
      text = await exportText(file.id, 'text/markdown');
    } catch {
      text = await exportText(file.id, 'text/plain');
    }
    return textToSections(text);
  }
  if (file.mimeType === GSLIDES) return slidesTextToSections(await exportText(file.id, 'text/plain'));
  if (file.mimeType === GSHEET) return textToSections(await exportText(file.id, 'text/csv'));
  if (file.size && Number(file.size) > 60 * 1024 * 1024) throw new Error('File is larger than 60 MB; skipped.');
  const res = await api(`/files/${file.id}?alt=media&supportsAllDrives=true`, { raw: true });
  const buf = await res.arrayBuffer();
  return extractSections(buf, { name: file.name, mimeType: file.mimeType });
}

// ---------- Google Picker (grants this app write access to a folder you choose) ----------

let pickerLoaded = null;
function loadPicker() {
  if (!pickerLoaded) {
    pickerLoaded = new Promise((resolve, reject) => {
      const done = () => window.gapi.load('picker', { callback: resolve, onerror: reject });
      if (window.gapi?.load) return done();
      const s = document.createElement('script');
      s.src = 'https://apis.google.com/js/api.js';
      s.async = true;
      s.onload = done;
      s.onerror = () => {
        pickerLoaded = null;
        reject(new Error('Could not load the Google folder picker. Check your connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return pickerLoaded;
}

export const pickerConfigured = () => !!getSettings().googleProjectNumber?.trim();

/**
 * Open Google's own folder picker. A folder chosen here is shared with this app under the
 * drive.file scope, which is what lets it create the course's Notes/ sub-folder.
 * Resolves to { id, name } or null if cancelled.
 */
export async function pickFolder() {
  const { googleProjectNumber, googleApiKey } = getSettings();
  if (!googleProjectNumber?.trim()) throw new Error('Add your Google Cloud project number in Settings → Google Drive to use the Google folder picker (see README).');
  const t = await ensureToken();
  await loadPicker();
  const P = window.google.picker;
  return new Promise((resolve) => {
    const view = new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setParent('root');
    const shared = new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setEnableDrives(true);
    const b = new P.PickerBuilder()
      .setOAuthToken(t)
      .setAppId(googleProjectNumber.trim())
      .addView(view)
      .addView(shared)
      .setTitle('Choose the course folder')
      .setCallback((data) => {
        if (data.action === P.Action.PICKED) {
          const d = data.docs[0];
          resolve({ id: d.id, name: d.name });
        } else if (data.action === P.Action.CANCEL) resolve(null);
      });
    if (googleApiKey?.trim()) b.setDeveloperKey(googleApiKey.trim());
    b.build().setVisible(true);
  });
}

// ---------- Saving notes back to Drive ----------

/** True when Drive refused because this app may not write there (not a rate limit or outage). */
export function isAccessError(e) {
  if (e?.status === 404) return true;
  return e?.status === 403 && !/rateLimit|quota/i.test(e.reason || '');
}

/** Find a folder by name inside `parent` (case/punctuation-insensitive), or create it. */
async function findOrCreateFolder(name, parent = 'root') {
  const found = await list(`'${parent}' in parents and mimeType='${FOLDER}' and trashed=false`, { orderBy: 'name' });
  const want = normName(name);
  const match = found.find((f) => normName(f.name) === want);
  if (match) return match.id;
  const created = await api('/files?fields=id&supportsAllDrives=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent], appProperties: TAG }),
  });
  return created.id;
}

async function upload({ title, markdown, fileId, parent }) {
  const boundary = 'cnt' + Math.random().toString(36).slice(2);
  const fields = 'fields=id,webViewLink,parents&supportsAllDrives=true';
  let meta = { name: title };
  let method = 'PATCH';
  let url = `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart&${fields}`;
  if (!fileId) {
    method = 'POST';
    url = `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&${fields}`;
    meta = { name: title, mimeType: GDOC, parents: [parent], appProperties: TAG };
  }
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${markdown}\r\n--${boundary}--`;
  return api(url, { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}

/**
 * Save a note to Drive as a Google Doc (converted from Markdown).
 * - Updating (fileId given): the same Doc is updated wherever it lives.
 * - New note with a course home folder: saved in "<home>/Notes/" (Notes is reused or created).
 * - No home folder, or the app may not write there: saved in "Class Notes/<Course>/".
 * Returns { id, webViewLink, location: 'course' | 'fallback' | undefined, folderId, accessError }.
 */
export async function saveNoteToDrive({ title, markdown, courseName, fileId, homeFolderId }) {
  if (fileId) return upload({ title, markdown, fileId });
  let accessError = null;
  if (homeFolderId) {
    try {
      const folderId = await findOrCreateFolder('Notes', homeFolderId);
      const r = await upload({ title, markdown, parent: folderId });
      return { ...r, location: 'course', folderId };
    } catch (e) {
      if (!isAccessError(e)) throw e;
      accessError = e;
    }
  }
  const root = await findOrCreateFolder('Class Notes');
  const folderId = await findOrCreateFolder(courseName || 'General', root);
  const r = await upload({ title, markdown, parent: folderId });
  return { ...r, location: 'fallback', folderId, accessError };
}

/** Move a note Doc this app created into "<home>/Notes/". Returns { id, webViewLink, folderId } or { gone: true }. */
export async function moveNoteToCourse(fileId, homeFolderId) {
  let f;
  try {
    f = await getFile(fileId);
  } catch (e) {
    if (e.status === 404) return { gone: true }; // the Doc was deleted from Drive
    throw e;
  }
  const folderId = await findOrCreateFolder('Notes', homeFolderId);
  if (f.parents?.includes(folderId)) return { ...f, folderId };
  const params = new URLSearchParams({ addParents: folderId, fields: 'id,webViewLink,parents', supportsAllDrives: 'true' });
  if (f.parents?.length) params.set('removeParents', f.parents.join(','));
  const r = await api(`/files/${fileId}?${params}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return { ...r, folderId };
}
