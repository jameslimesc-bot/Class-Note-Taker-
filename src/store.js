// Tiny IndexedDB wrapper. All of your notes, sources and flashcards live in this browser.
const DB_NAME = 'class-note-taker';
const DB_VERSION = 4;
// Stores included in the JSON backup. Audio recordings ('audio') are large blobs and are kept out of it.
// 'hub' holds the student hub: events, activities, registration plans and grades (small records with a `type`).
const STORES = ['courses', 'sources', 'notes', 'cards', 'hub'];
// 'files' holds the original uploaded course files (for viewing them); kept out of the backup like audio.
const ALL_STORES = [...STORES, 'audio', 'files'];

let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const name of ALL_STORES) {
          if (!d.objectStoreNames.contains(name)) {
            const s = d.createObjectStore(name, { keyPath: 'id' });
            if (name !== 'courses') s.createIndex('courseId', 'courseId');
            if (name === 'audio') s.createIndex('noteId', 'noteId');
          }
        }
      };
      req.onsuccess = () => {
        const d = req.result;
        // A newer version of the app opened in another tab: let it upgrade the database.
        d.onversionchange = () => d.close();
        resolve(d);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => {
        try {
          document.dispatchEvent(new CustomEvent('cnt-db-blocked'));
        } catch {}
      };
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(store, mode);
        const s = t.objectStore(store);
        let result;
        Promise.resolve(fn(s)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const store = {
  get: (name, id) => tx(name, 'readonly', (s) => wrap(s.get(id))),
  all: (name) => tx(name, 'readonly', (s) => wrap(s.getAll())),
  byCourse: (name, courseId) =>
    tx(name, 'readonly', (s) => wrap(s.index('courseId').getAll(courseId))),
  byNote: (name, noteId) =>
    tx(name, 'readonly', (s) => wrap(s.index('noteId').getAll(noteId))),
  put: (name, obj) => tx(name, 'readwrite', (s) => wrap(s.put(obj))).then(() => obj),
  del: (name, id) => tx(name, 'readwrite', (s) => wrap(s.delete(id))),
  clear: (name) => tx(name, 'readwrite', (s) => wrap(s.clear())),
};

export async function exportAll() {
  const out = { app: 'class-note-taker', version: 1, exportedAt: new Date().toISOString() };
  for (const name of STORES) out[name] = await store.all(name);
  return out;
}

export async function importAll(data, { replace = false } = {}) {
  if (!data || data.app !== 'class-note-taker') throw new Error('Not a Class Note Taker backup file.');
  for (const name of STORES) {
    if (replace) await store.clear(name);
    for (const obj of data[name] || []) await store.put(name, obj);
  }
}
