// Library sync with Google Drive: your courses, lectures, course files, flashcards and (optionally)
// recordings are kept in "Class Notes/App library" in your own Drive, so they are backed up and
// the same on every device where you sign in.
//
// How it works (three-way sync): for every item we remember a fingerprint of how it looked at the
// last sync. If only this device changed it, it is uploaded; if only Drive changed, it is
// downloaded; if both changed, the newer one wins and (for lectures) the other version is kept in
// the lecture's history. Deletions travel the same way. Nothing is ever deleted when the library
// on Drive is new or different from the one this device last synced with.
import * as drive from './drive.js';
import { store, uid } from './store.js';

const META_KEY = 'cnt-sync';
const INDEX = 'index.json';
const INLINE = ['courses', 'cards', 'hub']; // small: kept inside index.json
const FILES = ['notes', 'sources']; // one JSON file each
// 'audio' (optional): one audio file each, details in index.json

function loadMeta() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || '{}');
  } catch {
    return {};
  }
}
function saveMeta(m) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m));
  } catch {}
}
export const lastSync = () => loadMeta().lastSync || 0;

/** Fast 53-bit string hash (cyrb53). */
function hash(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const audioMeta = (rec) => {
  const { blob, ...m } = rec;
  return m;
};
function fingerprint(type, rec) {
  if (type === 'audio') return 'a' + hash(JSON.stringify(audioMeta(rec))) + (rec.blob?.size || 0);
  return hash(JSON.stringify(rec));
}
const fileName = (type, id) => `${type}-${id}.${type === 'audio' ? 'webm' : 'json'}`;
const stamp = (rec) => rec?.updatedAt || rec?.createdAt || rec?.addedAt || 0;

/**
 * Sync now. Returns { up, down, removed, conflicts, changed: Set of "type/id" changed on this device }.
 * `skip(type, rec)` can leave items out for now (e.g. a recording that is still being made).
 */
export async function syncLibrary({ includeAudio = true, skip = () => false, onProgress = () => {}, confirmMassDelete = async () => false } = {}) {
  const meta = loadMeta();
  onProgress('Looking at your Drive…');
  const folder = await drive.libraryFolder();
  const files = await drive.listFiles(folder);
  const byName = new Map(files.map((f) => [f.name, f]));
  const indexFile = byName.get(INDEX);
  const remote = indexFile ? await drive.downloadFile(indexFile.id, 'json') : null;
  const items = remote?.items || {};
  const libraryId = remote?.libraryId || uid();
  // Only trust "what it looked like at the last sync" for the same library; otherwise merge without deleting.
  const base = meta.libraryId && meta.libraryId === libraryId ? meta.base || {} : {};

  const types = [...INLINE, ...FILES, ...(includeAudio ? ['audio'] : [])];
  const local = {};
  for (const type of types) {
    for (const rec of await store.all(type)) {
      if (skip(type, rec)) continue;
      local[`${type}/${rec.id}`] = { type, rec, h: fingerprint(type, rec) };
    }
  }

  const next = { ...items };
  const newBase = { ...base };
  const res = { up: 0, down: 0, removed: 0, conflicts: 0, changed: new Set() };
  const plan = [];
  for (const key of new Set([...Object.keys(local), ...Object.keys(items)])) {
    const type = key.slice(0, key.indexOf('/'));
    const id = key.slice(key.indexOf('/') + 1);
    if (!types.includes(type)) continue;
    const L = local[key];
    const R = items[key];
    const B = base[key];
    if (!L && R && skip(type, { id })) continue;
    if (L && R) {
      if (L.h === R.h) newBase[key] = L.h;
      else if (L.h !== B && R.h === B) plan.push({ op: 'up', key, type, id, L, R });
      else if (R.h !== B && L.h === B) plan.push({ op: 'down', key, type, id, L, R });
      else plan.push({ op: 'conflict', key, type, id, L, R });
    } else if (L) {
      if (B && L.h === B) plan.push({ op: 'delLocal', key, type, id, L });
      else plan.push({ op: 'up', key, type, id, L });
    } else if (R) {
      if (B && R.h === B) plan.push({ op: 'delRemote', key, type, id, R });
      else plan.push({ op: 'down', key, type, id, R });
    }
  }

  // Safety net: a sync that would delete a large part of this device's library needs a yes.
  const localDeletes = plan.filter((p) => p.op === 'delLocal').length;
  const localCount = Object.keys(local).length;
  if (localDeletes > 5 && localDeletes > localCount / 2 && !(await confirmMassDelete(localDeletes))) {
    for (const p of plan) if (p.op === 'delLocal') p.op = 'up';
  }

  const upload = async (type, id, rec, R) => {
    const name = fileName(type, id);
    const h = fingerprint(type, rec);
    if (INLINE.includes(type)) next[`${type}/${id}`] = { h, d: rec, u: stamp(rec) };
    else {
      const existing = R?.f || byName.get(name)?.id;
      const data = type === 'audio' ? rec.blob : JSON.stringify(rec);
      const mime = type === 'audio' ? rec.blob?.type || 'audio/webm' : 'application/json';
      const f = await drive.uploadFile({ id: existing, name, parent: folder, data, mime });
      next[`${type}/${id}`] = { h, f: f.id, u: stamp(rec), ...(type === 'audio' ? { m: audioMeta(rec) } : {}) };
    }
    newBase[`${type}/${id}`] = h;
    return h;
  };
  const download = async (type, R) => {
    if (INLINE.includes(type)) return structuredClone(R.d);
    if (type === 'audio') return { ...R.m, blob: await drive.downloadFile(R.f, 'blob') };
    return drive.downloadFile(R.f, 'json');
  };

  let done = 0;
  for (const p of plan) {
    onProgress(`Syncing ${++done} of ${plan.length}…`);
    if (p.op === 'up') {
      await upload(p.type, p.id, p.L.rec, p.R);
      res.up++;
    } else if (p.op === 'down') {
      const rec = await download(p.type, p.R);
      await store.put(p.type, rec);
      newBase[p.key] = fingerprint(p.type, rec);
      res.down++;
      res.changed.add(p.key);
    } else if (p.op === 'delLocal') {
      await store.del(p.type, p.id);
      delete newBase[p.key];
      res.removed++;
      res.changed.add(p.key);
    } else if (p.op === 'delRemote') {
      if (p.R.f) await drive.deleteFile(p.R.f).catch(() => {});
      delete next[p.key];
      delete newBase[p.key];
      res.removed++;
    } else if (p.op === 'conflict') {
      // Changed on both sides: the newer version wins; a lecture keeps the other version in its history.
      const remoteRec = await download(p.type, p.R);
      const localWins = stamp(p.L.rec) >= stamp(remoteRec);
      const win = structuredClone(localWins ? p.L.rec : remoteRec);
      const lose = localWins ? remoteRec : p.L.rec;
      if (p.type === 'notes' && lose.content !== win.content) {
        win.history = [...(win.history || []), { at: Date.now(), content: lose.content, html: lose.html, note: `Version from ${localWins ? 'another device' : 'this device'} (sync conflict)` }].slice(-20);
      }
      await store.put(p.type, win);
      await upload(p.type, p.id, win, p.R);
      res.conflicts++;
      res.changed.add(p.key);
    }
  }

  if (plan.length || !indexFile) {
    onProgress('Saving the library index…');
    const index = { app: 'class-note-taker-library', version: 1, libraryId, updatedAt: Date.now(), items: next };
    await drive.uploadFile({ id: indexFile?.id, name: INDEX, parent: folder, data: JSON.stringify(index), mime: 'application/json' });
  }
  saveMeta({ libraryId, base: newBase, lastSync: Date.now(), folderId: folder });
  return res;
}

/** Link to the library folder in Drive (after the first sync). */
export const folderLink = () => {
  const id = loadMeta().folderId;
  return id ? `https://drive.google.com/drive/folders/${id}` : '';
};
