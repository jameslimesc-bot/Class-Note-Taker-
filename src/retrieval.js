// Finds the passages of your course sources most relevant to a question (BM25 ranking).
// Small courses skip this entirely and send every source to the assistant.

const STOP = new Set(
  'a an and are as at be but by can do does for from has have how i if in into is it its of on or so than that the their then there these this to was were what when where which who why will with you your about also any been being between both each more most not only other over same such through under up very would should could may might just like we our they them he she his her'.split(
    ' ',
  ),
);

export function tokenize(text) {
  return (text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[\p{L}\p{N}]+/gu) || [])
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map((t) => (t.length > 4 ? t.replace(/(ing|ed|es|s)$/, '') : t));
}

const CHUNK = 1400;
const OVERLAP = 200;

/** Break every section of every source into overlapping chunks. */
export function buildChunks(sources) {
  const chunks = [];
  for (const src of sources) {
    (src.sections || []).forEach((sec, si) => {
      const t = sec.text;
      for (let i = 0; i < t.length; i += CHUNK - OVERLAP) {
        const text = t.slice(i, i + CHUNK);
        if (text.trim().length < 40 && i > 0) continue;
        chunks.push({ sourceId: src.id, sectionIndex: si, label: sec.label, text });
        if (i + CHUNK >= t.length) break;
      }
    });
  }
  return chunks;
}

export class Index {
  constructor(sources) {
    this.chunks = buildChunks(sources);
    this.df = new Map();
    this.tf = this.chunks.map((c) => {
      const counts = new Map();
      const toks = tokenize(`${c.label} ${c.text}`);
      for (const tok of toks) counts.set(tok, (counts.get(tok) || 0) + 1);
      for (const tok of counts.keys()) this.df.set(tok, (this.df.get(tok) || 0) + 1);
      c.len = toks.length;
      return counts;
    });
    this.avgLen = this.chunks.reduce((a, c) => a + c.len, 0) / Math.max(1, this.chunks.length);
  }

  search(query, { k = 20, boostSources = [] } = {}) {
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const N = this.chunks.length;
    const k1 = 1.4;
    const b = 0.75;
    const scored = [];
    this.chunks.forEach((c, i) => {
      let s = 0;
      const tf = this.tf[i];
      for (const term of q) {
        const f = tf.get(term);
        if (!f) continue;
        const df = this.df.get(term) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * c.len) / this.avgLen));
      }
      if (s > 0) {
        if (boostSources.includes(c.sourceId)) s *= 1.5;
        scored.push({ chunk: c, score: s });
      }
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k).map((x) => x.chunk);
  }
}

export const sourceChars = (src) => (src.sections || []).reduce((a, s) => a + s.text.length, 0);
