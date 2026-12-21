// Google Drive: sign in (Google Identity Services), browse folders, pull course files, save notes.
import { getSettings } from './settings.js';
import { extractSections, textToSections, slidesTextToSections, canExtract } from './extract.js';

const DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';
export const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
// Google Calendar and Gmail access are asked for only once the student turns them on.
const scopes = () => DRIVE_SCOPES + (getSettings().gcalSync ? ` ${CAL_SCOPE} https://www.googleapis.com/auth/calendar.readonly` : '') + (getSettings().gmail ? ` ${GMAIL_SCOPE}` : '');
let granted = '';
/** True when the current sign-in includes this permission. */
export const hasScope = (s) => isConnected() && granted.split(' ').includes(s);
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

export async function connect({ silent = false, consent = false } = {}) {
  const clientId = getSettings().googleClientId?.trim();
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first (see README → "Google Drive setup").');
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: scopes(),
      include_granted_scopes: true,
      callback: (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        token = resp.access_token;
        tokenExpiry = Date.now() + (Number(resp.expires_in) - 60) * 1000;
        granted = resp.scope || scopes();
        try {
          sessionStorage.setItem('cnt-gtoken', JSON.stringify({ token, tokenExpiry, granted }));
        } catch {}
        resolve(token);
      },
      error_callback: (err) => reject(new Error(err?.message || 'Google sign-in was closed.')),
    });
    tokenClient.requestAccessToken({ prompt: silent ? '' : consent ? 'consent' : undefined });
  });
}

// Reuse a token from this tab session so a page reload mid-class doesn't need a new sign-in.
try {
  const saved = JSON.parse(sessionStorage.getItem('cnt-gtoken') || 'null');
  if (saved && Date.now() < saved.tokenExpiry) ({ token, tokenExpiry, granted = DRIVE_SCOPES } = saved);
} catch {}

async function ensureToken() {
  if (isConnected()) return token;
  return connect({ silent: true });
}

async function api(path, { method = 'GET', headers = {}, body, raw = false, base = API, label = 'Google Drive' } = {}, retry = true) {
  const t = await ensureToken();
  const res = await fetch(path.startsWith('http') ? path : base + path, {
    method,
    headers: { Authorization: `Bearer ${t}`, ...headers },
    body,
  });
  if (res.status === 401 && retry) {
    token = null;
    return api(path, { method, headers, body, raw, base, label }, false);
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error?.message || msg;
    } catch {}
    throw Object.assign(new Error(`${label}: ${msg}`), { status: res.status });
  }
  return raw ? res : res.json();
}

const FIELDS = 'id,name,mimeType,modifiedTime,createdTime,size,parents,shortcutDetails,webViewLink';

async function list(q, { orderBy = 'folder,name', pageSize = 200, max = Infinity } = {}) {
  const files = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: String(pageSize),
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (orderBy) params.set('orderBy', orderBy); // not allowed with full-text queries
    if (pageToken) params.set('pageToken', pageToken);
    const r = await api(`/files?${params}`);
    files.push(...r.files);
    pageToken = r.nextPageToken;
  } while (pageToken && files.length < max);
  return files.slice(0, max);
}

/** Search every file the student can open in Drive, by name or by the words inside. */
export async function searchFiles(query, max = 12) {
  const safe = String(query || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").trim();
  if (!safe) return [];
  const files = await list(`(name contains '${safe}' or fullText contains '${safe}') and trashed=false and mimeType != '${FOLDER}'`, { orderBy: null, pageSize: max, max });
  return files.filter(isUsable);
}

/** A Drive file id from a Docs/Slides/Sheets/Drive link, or the id itself. */
export function parseFileId(input) {
  const s = String(input || '').trim();
  const m = s.match(/\/d\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/);
  if (m) return m[1];
  return /^[\w-]{10,}$/.test(s) ? s : null;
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

/** Everything directly inside a folder (folders first). */
export function listChildren(folderId) {
  return list(`'${folderId}' in parents and trashed=false`);
}

/** Every usable file under a folder, recursing into sub-folders (path recorded for display).
 *  Files that can't be read as text (images, videos…) are collected in `skipped`. */
export async function listFolderFiles(folderId, path = '', depth = 0, seen = new Set(), skipped = []) {
  if (seen.has(folderId) || depth > 12) return [];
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
    if (f.mimeType === FOLDER) out.push(...(await listFolderFiles(f.id, `${path}${f.name}/`, depth + 1, seen, skipped)));
    else if (isUsable(f)) out.push({ ...f, path });
    else skipped.push(f);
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

// ---------- Saving notes back to Drive ----------

async function findOrCreateFolder(name, parent) {
  const safe = name.replace(/'/g, "\\'");
  const q = `name='${safe}' and mimeType='${FOLDER}' and trashed=false` + (parent ? ` and '${parent}' in parents` : ` and 'root' in parents`);
  const found = await list(q, { orderBy: 'name', pageSize: 10 });
  if (found[0]) return found[0].id;
  const created = await api('/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: parent ? [parent] : undefined }),
  });
  return created.id;
}

/**
 * Save a note into "Class Notes/<Course>/" in your Drive as a Google Doc (converted from Markdown).
 * Returns the Drive file id; pass it back in to update the same document.
 */
export async function saveNoteToDrive({ title, markdown, courseName, fileId }) {
  const boundary = 'cnt' + Math.random().toString(36).slice(2);
  let meta = { name: title, mimeType: GDOC };
  let method = 'POST';
  let url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink';
  if (fileId) {
    method = 'PATCH';
    url = `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart&fields=id,webViewLink`;
    meta = { name: title };
  } else {
    const root = await findOrCreateFolder('Class Notes');
    meta.parents = [await findOrCreateFolder(courseName || 'General', root)];
  }
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${markdown}\r\n--${boundary}--`;
  return api(url, { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}


// ---------- Library sync (see sync.js) ----------

/** "Class Notes/App library" in My Drive (created if needed). */
export async function libraryFolder() {
  const root = await findOrCreateFolder('Class Notes');
  return findOrCreateFolder('App library', root);
}

/** Every file in a folder. */
export function listFiles(folderId) {
  return list(`'${folderId}' in parents and trashed=false`, { orderBy: 'name', pageSize: 1000 });
}

export async function downloadFile(id, as = 'json') {
  const res = await api(`/files/${id}?alt=media`, { raw: true });
  return as === 'blob' ? res.blob() : as === 'text' ? res.text() : res.json();
}

/** Create (no id) or replace (id) a file's contents. `data` is a string or Blob. */
export async function uploadFile({ id, name, parent, data, mime = 'application/json' }) {
  const b = 'cnt' + Math.random().toString(36).slice(2);
  const meta = id ? { name } : { name, parents: [parent] };
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`, data, `\r\n--${b}--`]);
  const url = `https://www.googleapis.com/upload/drive/v3/files${id ? '/' + id : ''}?uploadType=multipart&fields=id,modifiedTime`;
  return api(url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
}

export async function deleteFile(id) {
  await api(`/files/${id}`, { method: 'DELETE', raw: true });
}
export const findFolder = (name, parent) => findOrCreateFolder(name, parent);

/** A request to another Google API with the same sign-in (used for Google Calendar). */
export const googleApi = (url, opts = {}) => api(url, { label: 'Google Calendar', ...opts });
/** Gmail, read-only, with the same sign-in. */
export const gmailApi = (path) => api(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { label: 'Gmail' });

/** Read-only calendar access, for listing calendars and for extra accounts. */
export const CAL_READ_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

/**
 * A separate token for another Google account (e.g. a school account), used only to read its calendars.
 * `hint` is that account's email, so Google picks it without asking again; `prompt` 'select_account' asks.
 */
export async function requestToken({ scope, hint = '', prompt = '' }) {
  const clientId = getSettings().googleClientId?.trim();
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first.');
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      hint,
      login_hint: hint,
      callback: (resp) => (resp.error ? reject(new Error(resp.error_description || resp.error)) : resolve(resp)),
      error_callback: (err) => reject(new Error(err?.message || 'Google sign-in was closed.')),
    });
    client.requestAccessToken({ prompt });
  });
}
