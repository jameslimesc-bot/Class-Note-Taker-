// Fetch the event lists in feeds.json and publish copies next to the app (dist/feeds/), so the app can
// read event lists from sites that don't allow other web pages to read them directly (CORS).
// Runs in the GitHub Pages workflow after the build (and on a schedule). A failing feed is skipped.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const list = JSON.parse(await readFile(new URL('../feeds.json', import.meta.url), 'utf8')).feeds || [];
const out = new URL('../dist/feeds/', import.meta.url);
await mkdir(out, { recursive: true });
const index = {};
const urls = [];
for (const f of list) {
  urls.push(f.url);
  // A Localist calendar's API is paged: fetch the pages the app asks for.
  if (/\/api\/2\/events/.test(f.url)) {
    const u = new URL(f.url);
    if (!u.searchParams.has('pp')) u.searchParams.set('pp', '100');
    if (!u.searchParams.has('days')) u.searchParams.set('days', '90');
    for (let p = 1; p <= 4; p++) {
      u.searchParams.set('page', String(p));
      urls.push(u.href);
    }
  }
}
for (const url of urls) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (class-notes event list reader)', Accept: '*/*' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const text = await res.text();
    const file = `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.txt`;
    await writeFile(new URL(file, out), text);
    index[url] = { file, at: Date.now() };
    console.log(`ok   ${url} (${text.length} bytes)`);
  } catch (e) {
    console.log(`skip ${url}: ${e.message}`);
  }
}
await writeFile(new URL('index.json', out), JSON.stringify(index));
console.log(`${Object.keys(index).length} of ${urls.length} fetched`);
