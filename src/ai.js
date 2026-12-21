// Everything that talks to Claude: grounded Q&A with citations, lecture tools, flashcards.
import { getSettings } from './settings.js';
import { Index, sourceChars, tokenize } from './retrieval.js';

const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];

// The SDK is loaded the first time the assistant is used, so the app itself opens faster.
let sdk = null;
async function client() {
  const apiKey = getSettings().anthropicKey?.trim();
  if (!apiKey) throw new Error('Add your Anthropic API key in Settings to use the assistant.');
  sdk ||= import('@anthropic-ai/sdk').then((m) => m.default).catch((e) => ((sdk = null), Promise.reject(e)));
  const Anthropic = await sdk;
  // This is a personal app that runs only in your browser, so the key is used client-side.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

function systemPrompt(course) {
  return [
    "You are the study companion inside a student's personal note-taking app. The student is often sitting in a live lecture while using you, so their time and attention are scarce, and your job is to help them understand the material and learn it well.",
    '',
    `Course: ${course?.name || 'General'}`,
    course?.instructions ? `About this course (from the student): ${course.instructions}` : '',
    '',
    'How to answer:',
    "- Ground factual claims in the course sources, which arrive as search results, and cite them. The sources are the authority for this course: prefer their definitions, notation and terminology over general conventions, and point out when the course's usage differs from the common one.",
    '- Each request says whether the student chose CLOSED mode (course material only) or OPEN mode (course material first, outside knowledge allowed). Follow that choice exactly.',
    "- If tools for the student's Google Drive are available, use them to find and read their own documents when a question refers to one (including a pasted Docs or Drive link) or when the course sources don't cover it. Never claim you cannot access their Drive while those tools are available.",
    "- A <live_context> block may contain the student's own notes for this lecture and a live speech-recognition transcript of what the lecturer said recently (expect recognition errors). Use it to work out what is being discussed right now and to resolve references such as \"this\" or \"what he just said\". It is context, not a source to cite.",
    "- An attached image labelled as the student's sketch page is their handwritten notes and drawings for this lecture. Read it like notes (handwriting, diagrams, annotations on pasted slides).",
    '- Teach, do not just tell: when it helps understanding, connect the idea to what came earlier in the course or give a quick intuition or example.',
    '- Write in Markdown. Use LaTeX with $...$ inline and $$...$$ for display math.',
    '- When a picture genuinely makes something clearer (a process or cycle, cause and effect, a hierarchy or classification, a timeline, a comparison, or numbers), include a diagram or chart as a ```mermaid code block. Use flowchart (TD or LR), sequenceDiagram, timeline, mindmap, pie, xychart-beta (bar or line) or quadrantChart. Keep it small with short labels, put labels containing punctuation in double quotes, and still explain in text. Skip the diagram when plain text is enough.',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

const STYLES = {
  quick:
    'Answer style: QUICK. The student is in class. Give the direct answer first in one or two sentences, then at most four short bullets only if they add something essential. Stay under about 120 words. No preamble and no closing offers.',
  deep:
    'Answer style: DEEP. Explain thoroughly for studying: the intuition, the precise definition or statement as the course sources give it, a short worked example where useful, and common mistakes. Use short sections.',
};

/** The student's closed/open choice, sent with every request (kept out of the system prompt so caching survives a switch). */
export const AI_MODES = {
  closed: {
    label: 'Closed',
    hint: 'Answers use only your course sources and notes',
    text: 'MODE: CLOSED (course material only). The student wants answers that stay inside their course. Use only the course sources and the student\'s own notes, sketch and transcript. Do not add facts, examples or claims from general knowledge or the web. If the material does not cover something, say "Your course material doesn\'t cover this." and point to the closest thing it does cover. Rephrasing, simplifying and analogies are fine as long as they add no new facts.',
  },
  open: {
    label: 'Open',
    hint: 'Course sources first, plus general knowledge',
    text: 'MODE: OPEN. Ground answers in the course sources first and cite them. You may add general knowledge (and web results, if a search tool is available) where it helps; when you do, make clear in a few words which parts come from outside the course material, and if the sources do not cover the question say so in one short line before answering.',
  },
};
const modeText = (aiMode) => (AI_MODES[aiMode] || AI_MODES.open).text;

function webTool(aiMode) {
  const s = getSettings();
  if (aiMode !== 'open' || !s.webSearch) return null;
  const type = /haiku/.test(s.model) ? 'web_search_20250305' : 'web_search_20260209';
  return { type, name: 'web_search', max_uses: 3 };
}

const imageBlock = (dataUrl) => {
  const m = /^data:(image\/[\w+]+);base64,(.*)$/.exec(dataUrl || '');
  return m ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } : null;
};

/** Remove web-search blocks from an earlier answer when this request has no search tool (e.g. after switching to Closed). */
/** An earlier answer as plain text for replaying (citation markers and tool steps removed). */
function plainAnswer(m) {
  const text = Array.isArray(m.api) ? m.api.filter((b) => b.type === 'text').map((b) => b.text).join('') : '';
  return (text || m.display || '(answer)').replace(/⟦\d+⟧/g, '').trim() || '(answer)';
}


// ---------- Building the source context ----------

const block = (text) => ({ type: 'text', text });

/**
 * Decide how to give the assistant the course material.
 * - "full": the course is small enough to send every source (cached, so repeat questions are cheap).
 * - "retrieval": pick the most relevant passages for this question, plus the lecture's focus sources.
 */
export function contextMode(sources) {
  const total = sources.reduce((a, s) => a + sourceChars(s), 0);
  return total <= getSettings().fullContextChars ? 'full' : 'retrieval';
}

function fullSourceBlocks(sources, { citations = true } = {}) {
  const sorted = [...sources].sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0) || a.id.localeCompare(b.id));
  const map = {};
  const blocks = [];
  for (const s of sorted) {
    if (!s.sections?.length) continue;
    const key = `src:${s.id}`;
    map[key] = { sourceId: s.id, name: s.name, labels: s.sections.map((x) => x.label) };
    blocks.push({
      type: 'search_result',
      source: key,
      title: s.path ? `${s.path}${s.name}` : s.name,
      content: s.sections.map((x) => block(x.label ? `[${x.label}]\n${x.text}` : x.text)),
      citations: { enabled: citations },
    });
  }
  return { blocks, map };
}

let indexCache = { key: '', index: null };
function getIndex(sources) {
  const key = sources.map((s) => `${s.id}:${s.updatedAt || s.addedAt}`).join('|');
  if (indexCache.key !== key) indexCache = { key, index: new Index(sources) };
  return indexCache.index;
}

function retrievedBlocks(sources, query, focusIds = [], { citations = true, k = 24 } = {}) {
  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  const picked = new Map(); // sourceId -> [{label,text}]
  const add = (sourceId, label, text) => {
    if (!picked.has(sourceId)) picked.set(sourceId, []);
    picked.get(sourceId).push({ label, text });
  };
  // Focus sources (e.g. today's slides) are always included in full when reasonably sized.
  let budget = 120000;
  for (const id of focusIds) {
    const s = byId[id];
    if (!s) continue;
    const size = sourceChars(s);
    if (size > budget) continue;
    budget -= size;
    s.sections.forEach((sec) => add(id, sec.label, sec.text));
  }
  const hits = getIndex(sources).search(query, { k, boostSources: focusIds });
  for (const h of hits) {
    if (focusIds.includes(h.sourceId) && picked.has(h.sourceId) && budget >= 0 && sourceChars(byId[h.sourceId]) <= 120000) continue;
    add(h.sourceId, h.label, h.text);
  }
  const map = {};
  const blocks = [];
  const nonce = Date.now().toString(36);
  for (const [sourceId, parts] of picked) {
    const s = byId[sourceId];
    const key = `src:${sourceId}:${nonce}${blocks.length}`;
    map[key] = { sourceId, name: s.name, labels: parts.map((p) => p.label) };
    blocks.push({
      type: 'search_result',
      source: key,
      title: s.path ? `${s.path}${s.name}` : s.name,
      content: parts.map((p) => block(p.label ? `[${p.label}]\n${p.text}` : p.text)),
      citations: { enabled: citations },
    });
  }
  return { blocks, map };
}

const fmtLine = (t) => `[${t.clock}] ${t.text}`;
const LECTURE_WORDS = new Set('lecturer lecture professor prof teacher she he they say said saying talk talked talking mention mentioned explain explained discuss discussed cover covered class today earlier before just now minute minutes part bit thing stuff tell told mean meant'.split(' ').map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w)));
const linesChars = (lines) => lines.reduce((a, t) => a + t.text.length + 10, 0);

/**
 * The parts of the lecture transcript worth sending with a request.
 * - A short lecture goes in whole.
 * - Otherwise: the last few minutes of the lecture (counted back from its LAST line, so it also works
 *   after class), plus the earlier passages that best match the question.
 * `budget` is in characters; `whole` sends as much of the lecture as fits (one-shot study tools).
 */
export function transcriptContext(transcript, { query = '', minutes = getSettings().transcriptMinutes, budget = 24000, whole = false } = {}) {
  const lines = (transcript || []).filter((t) => t.text?.trim());
  if (!lines.length) return '';
  const total = linesChars(lines);
  if (total <= (whole ? Math.max(budget, 120000) : budget)) {
    return `<lecture_transcript span="the whole lecture so far" lines="${lines.length}">\n${lines.map(fmtLine).join('\n')}\n</lecture_transcript>`;
  }
  if (whole) {
    // Too long even for a study tool: keep the start and the end, trim the middle evenly.
    const keep = Math.floor(lines.length * (120000 / total));
    const step = lines.length / keep;
    const picked = Array.from({ length: keep }, (_, i) => lines[Math.floor(i * step)]);
    return `<lecture_transcript span="the whole lecture, thinned evenly to fit" lines="${picked.length} of ${lines.length}">\n${picked.map(fmtLine).join('\n')}\n</lecture_transcript>`;
  }
  const lastAt = lines[lines.length - 1].at;
  const cutoff = lastAt - minutes * 60000;
  let recent = lines.filter((t) => t.at >= cutoff);
  while (recent.length > 1 && linesChars(recent) > budget * 0.6) recent = recent.slice(1);
  const earlier = lines.slice(0, lines.length - recent.length);
  const parts = [];
  // Words about the lecture itself ("what did the lecturer say about…") say nothing about the topic.
  const q = new Set(tokenize(query).filter((w) => !LECTURE_WORDS.has(w)));
  if (q.size && earlier.length) {
    // Score ~1-minute passages by how many question words they contain (rarer words count more).
    const groups = [];
    for (let i = 0; i < earlier.length; ) {
      const g = [earlier[i]];
      let j = i + 1;
      while (j < earlier.length && earlier[j].at - earlier[i].at < 60000 && g.length < 12) g.push(earlier[j++]);
      groups.push(g);
      i = j;
    }
    const df = new Map();
    const toks = groups.map((g) => new Set(tokenize(g.map((t) => t.text).join(' '))));
    for (const set of toks) for (const w of set) if (q.has(w)) df.set(w, (df.get(w) || 0) + 1);
    const scored = groups
      .map((g, i) => ({ g, i, sc: [...toks[i]].reduce((a, w) => a + (q.has(w) ? Math.log(1 + groups.length / df.get(w)) : 0), 0) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc);
    // Keep only clear matches: a passage scoring under half of the best one is probably noise.
    const top = scored[0]?.sc || 0;
    scored.splice(0, scored.length, ...scored.filter((x) => x.sc >= top * 0.5));
    let room = budget - linesChars(recent);
    const picked = [];
    for (const x of scored) {
      // include the neighbouring passage too, so the answer has the lead-up
      for (const k of [x.i - 1, x.i, x.i + 1]) {
        if (k < 0 || k >= groups.length || picked.includes(k)) continue;
        const c = linesChars(groups[k]);
        if (c > room) continue;
        picked.push(k);
        room -= c;
      }
      if (room < 800 || picked.length >= 12) break;
    }
    if (picked.length) {
      picked.sort((a, b) => a - b);
      let out = '';
      let prev = -2;
      for (const k of picked) {
        if (k !== prev + 1) out += '…\n';
        out += groups[k].map(fmtLine).join('\n') + '\n';
        prev = k;
      }
      parts.push(`<earlier_in_lecture note="passages from earlier in this lecture that match the question; '…' marks skipped parts">\n${out.trim()}\n</earlier_in_lecture>`);
    }
  }
  parts.push(`<lecture_transcript span="the last ${minutes} minutes of the lecture"${earlier.length ? ` note="the lecture started earlier, at ${lines[0].clock}"` : ''}>\n${recent.map(fmtLine).join('\n')}\n</lecture_transcript>`);
  return parts.join('\n');
}

function liveContext({ note, transcript, selection, query = '', interim = '', whole = false, recentOnly = false }) {
  const parts = [];
  // Study tools read all of both note sets; live questions see the latest part.
  const mineMax = whole ? 60000 : 8000;
  const aiMax = whole ? 60000 : 6000;
  if (note?.content?.trim()) {
    const c = note.content;
    parts.push(`<my_notes title="${(note.title || 'Untitled').replace(/"/g, "'")}">\n${c.length > mineMax ? '…' + c.slice(-mineMax) : c}\n</my_notes>`);
  }
  if (note?.aiNotes?.trim()) {
    const c = note.aiNotes;
    parts.push(`<ai_live_notes note="written live from the transcript by AI, possibly edited by the student; part of the lecture notes">\n${c.length > aiMax ? '…' + c.slice(-aiMax) : c}\n</ai_live_notes>`);
  }
  const tr = transcriptContext(transcript, { query, whole, budget: recentOnly ? 8000 : 24000 });
  if (tr) parts.push(tr);
  if (interim?.trim()) parts.push(`<being_said_now note="the lecturer's words right now, not yet final">\n${interim.trim()}\n</being_said_now>`);
  if (selection?.trim()) parts.push(`<highlighted_text>\n${selection.trim()}\n</highlighted_text>`);
  return parts.length ? `<live_context>\n${parts.join('\n')}\n</live_context>` : '';
}

function sketchBlocks(sketch) {
  const img = imageBlock(sketch);
  return img ? [block("The student's sketch page for this lecture (handwritten notes / drawings):"), img] : [];
}

// ---------- Streaming with citations ----------

const MARK = (n) => `⟦${n}⟧`;

/** The model for the frequent background jobs while recording (AI live notes, live summaries). */
export const liveModel = () => getSettings().liveModel || getSettings().model;

function requestParams({ course, messages, effort, maxTokens = 16000, extra = {}, model = getSettings().model }) {
  const betas = ['thinking-binding-controls-2026-08-01'];
  const params = {
    model,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: systemPrompt(course) }],
    // Drop (rather than fail on) older reasoning if the sources changed mid-conversation.
    thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    output_config: { effort },
    messages,
    ...extra,
  };
  if (FALLBACK_MODELS.includes(model)) {
    betas.push('server-side-fallback-2026-07-01');
    params.fallbacks = 'default';
  }
  params.betas = betas;
  return params;
}

/**
 * Stream one request. `onUpdate({text, cites, status})` fires as text arrives.
 * Resolves with { content (raw blocks to replay), text, cites }.
 */
export async function streamAnswer(params, sourceMap, { onUpdate, signal, clientTools } = {}) {
  const anthropic = await client();
  let text = '';
  const cites = [];
  const citeKeys = new Map();
  let status = 'thinking';
  const emit = () => onUpdate?.({ text, cites, status });
  emit();

  const cite = (key, make) => {
    let n = citeKeys.get(key);
    if (!n) {
      n = cites.length + 1;
      citeKeys.set(key, n);
      cites.push({ n, ...make() });
    }
    text += MARK(n);
    emit();
  };

  const runOnce = async (p) => {
    const stream = anthropic.beta.messages.stream(p, { signal });
    for await (const ev of stream) {
      if (ev.type === 'content_block_start') {
        const t = ev.content_block.type;
        if (t === 'text') status = 'writing';
        else if (t === 'thinking') status = 'thinking';
        else if (t === 'server_tool_use') status = 'searching';
        else if (t === 'tool_use') status = { drive_read: 'reading-drive', drive_search: 'searching-drive' }[ev.content_block.name] || `tool:${ev.content_block.name}`;
        else continue;
        emit();
      } else if (ev.type === 'content_block_delta') {
        if (ev.delta.type === 'text_delta') {
          text += ev.delta.text;
          emit();
        } else if (ev.delta.type === 'citations_delta') {
          const c = ev.delta.citation;
          if (c.type === 'search_result_location') {
            const info = sourceMap[c.source] || {};
            cite(`${info.sourceId || c.source}:${c.start_block_index}-${c.end_block_index}`, () => ({
              sourceId: info.sourceId,
              link: info.link,
              driveId: info.driveId,
              name: info.name || c.title,
              title: c.title,
              where: (info.labels || []).slice(c.start_block_index, c.end_block_index).filter(Boolean).join(', '),
              quote: c.cited_text,
            }));
          } else if (c.type === 'web_search_result_location') {
            let host = '';
            try {
              host = new URL(c.url).hostname.replace(/^www\./, '');
            } catch {}
            cite(`web:${c.url}`, () => ({ url: c.url, name: c.title || host, where: `🌐 ${host}`, quote: c.cited_text, web: true }));
          }
        }
      }
    }
    return stream.finalMessage();
  };

  // Server tools (web search) can pause a long turn; client tools (Google Drive) run here and the turn continues.
  const run = async (p) => {
    let messages = p.messages;
    const content = [];
    let msg;
    for (let i = 0; i < 10; i++) {
      msg = await runOnce({ ...p, messages });
      content.push(...msg.content);
      if (msg.stop_reason === 'pause_turn') {
        messages = [...messages, { role: 'assistant', content: msg.content }];
        continue;
      }
      if (msg.stop_reason === 'tool_use' && clientTools) {
        const uses = msg.content.filter((b) => b.type === 'tool_use');
        const results = await Promise.all(
          uses.map(async (u) => {
            try {
              const r = await clientTools.run(u.name, u.input || {});
              Object.assign(sourceMap, r.map || {});
              return { type: 'tool_result', tool_use_id: u.id, content: r.content };
            } catch (e) {
              return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: String(e?.message || e) };
            }
          }),
        );
        if (text && !/\n\n$/.test(text)) text += '\n\n';
        messages = [...messages, { role: 'assistant', content: msg.content }, { role: 'user', content: results }];
        continue;
      }
      break;
    }
    return { ...msg, content };
  };

  const msg = await withCompat(params, (p) => {
    text = '';
    cites.length = 0;
    citeKeys.clear();
    return run(p);
  });
  status = 'done';
  if (msg.stop_reason === 'refusal') {
    text += text ? '\n\n_(The answer was stopped by a safety filter.)_' : '_The assistant declined to answer this one. Try rephrasing._';
  } else if (msg.stop_reason === 'max_tokens') {
    text += '\n\n_(Answer cut off at the length limit.)_';
  }
  emit();
  return { content: msg.content, text, cites, usage: msg.usage, stopReason: msg.stop_reason };
}

/**
 * Run a request; if the API rejects one of the optional features (reasoning binding control,
 * server-side fallbacks), retry without it so the app keeps working.
 */
/** Set when a request had to drop web search because the account or model doesn't allow it. */
export const webState = { unavailable: false };

async function withCompat(params, fn) {
  let p = params;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn(p);
    } catch (e) {
      const m = e?.message || '';
      if (e?.status === 400 && p.thinking?.block_binding && /block_binding|prefix_mismatch|thinking-binding/i.test(m)) {
        p = { ...p, thinking: { type: 'adaptive' }, betas: p.betas.filter((b) => b !== 'thinking-binding-controls-2026-08-01') };
      } else if (e?.status === 400 && p.tools?.length && /web_search|tool/i.test(m)) {
        const { tools, ...rest } = p; // web search not enabled for this account/model: answer without it
        if (tools.some((t) => t.name === 'web_search')) webState.unavailable = true;
        p = rest;
      } else if (e?.status === 400 && p.fallbacks && /fallback/i.test(m)) {
        const { fallbacks, ...rest } = p;
        p = { ...rest, betas: p.betas.filter((b) => !b.startsWith('server-side-fallback')) };
      } else throw friendlyError(e);
    }
  }
  return fn(p);
}

function friendlyError(e) {
  if (e?.name === 'AbortError' || /abort/i.test(e?.message || '')) return Object.assign(new Error('Stopped.'), { aborted: true });
  if (e?.status === 401) return new Error('Anthropic rejected the API key. Check it in Settings.');
  if (e?.status === 429) return new Error('Rate limited by the API. Wait a few seconds and try again.');
  if (e?.status === 529 || e?.status >= 500) return new Error('The API is overloaded right now. Try again in a moment.');
  if (e instanceof TypeError || /fetch|network/i.test(e?.message || '')) return new Error('Network error: are you online?');
  if (e?.status === 400 || e?.status === 403 || e?.status === 404) {
    const why = e?.error?.error?.message || e?.error?.message || String(e?.message || '').replace(/^\d{3}\s*/, '');
    return Object.assign(new Error(`The API refused this request (${e.status}): ${why}`), { status: e.status });
  }
  return e instanceof Error ? e : new Error(String(e));
}

// ---------- Google Drive tools for the chat ----------

const DRIVE_TOOLS = [
  {
    name: 'drive_search',
    description:
      "Search the student's whole Google Drive (every file they can open, not only this course's sources) by words in a file's name or contents. Use it when the student mentions a document, doc, slides, sheet or file in their Drive that is not among the course sources, asks you to find or look something up in their Drive, or when the course sources don't cover a question that their own files might. Returns up to 12 files with their ids.",
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'A few distinctive words (a title or a phrase likely to be inside the file).' } }, required: ['query'], additionalProperties: false },
    strict: true,
  },
  {
    name: 'drive_read',
    description:
      "Read the text of one Google Drive file (Google Docs, Slides, Sheets, PDF, Word, PowerPoint, text). Pass a file id from drive_search, or a Google Docs / Drive link the student pasted. Cite what you use from it.",
    input_schema: { type: 'object', properties: { file: { type: 'string', description: 'The file id, or a docs.google.com / drive.google.com link.' } }, required: ['file'], additionalProperties: false },
    strict: true,
  },
];

const DRIVE_READ_LIMIT = 120000; // characters of one file sent back to the model

async function runDriveTool(drive, name, input) {
  if (name === 'drive_search') {
    const files = await drive.search(String(input.query || ''));
    if (!files.length) return { content: `No files in the student's Drive match "${input.query}". Try other words.` };
    return {
      content: files
        .map((f) => `- ${f.name} | id: ${f.id} | ${f.mimeType.replace('application/vnd.google-apps.', 'Google ')} | modified ${String(f.modifiedTime || '').slice(0, 10)}`)
        .join('\n'),
    };
  }
  if (name === 'drive_read') {
    const { file, sections } = await drive.read(String(input.file || ''));
    let used = 0;
    const parts = [];
    for (const s of sections) {
      if (used >= DRIVE_READ_LIMIT) break;
      const text = s.text.slice(0, DRIVE_READ_LIMIT - used);
      used += text.length;
      parts.push({ label: s.label, text });
    }
    if (!parts.length) return { content: `"${file.name}" has no readable text (it may be scanned or image-only).` };
    const key = `drive:${file.id}`;
    const block = {
      type: 'search_result',
      source: key,
      title: file.name,
      content: parts.map((p) => ({ type: 'text', text: p.label ? `[${p.label}]\n${p.text}` : p.text })),
      citations: { enabled: true },
    };
    return { content: [block], map: { [key]: { name: file.name, labels: parts.map((p) => p.label), link: file.webViewLink, driveId: file.id } } };
  }
  throw new Error(`Unknown tool ${name}`);
}

// ---------- Chat (per lecture thread, append-only so caching works) ----------

/**
 * Ask a question in the lecture's chat thread.
 * thread: [{role, api (content sent/received), display}] persisted on the note.
 */
export async function ask({ course, sources, note, transcript, thread, question, selection, focusIds = [], style, aiMode = 'open', sketch, drive, hub, home = false, interim = '', onUpdate, signal }) {
  const s = getSettings();
  style = style || s.answerStyle;
  const mode = contextMode(sources);
  const messages = [];
  let sourceMap = {};
  // Earlier turns are replayed lean: just the question (and highlighted text) and the answer's text.
  // Their old notes/transcript snapshots and source passages are left out: the newest turn carries
  // fresh ones, and this keeps long conversations fast and cheap. Only the last 20 messages are kept.
  const history = thread.filter((m) => m.api && (m.role === 'user' || m.role === 'assistant')).slice(-20);
  if (history[0]?.role === 'assistant') history.shift();
  const web = webTool(aiMode);

  // Full mode: every source goes at the very start of the thread (stable bytes → cache hits).
  let full = null;
  if (mode === 'full' && sources.length) {
    full = fullSourceBlocks(sources);
    sourceMap = { ...full.map };
    if (full.blocks.length) full.blocks[full.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  }

  history.forEach((m, i) => {
    if (m.role === 'user') {
      let content = [block(`${m.selection ? `<highlighted_text>\n${m.selection}\n</highlighted_text>\n` : ''}Question: ${m.display}`)];
      if (i === 0 && full) content = [...full.blocks, ...content];
      messages.push({ role: 'user', content });
    } else messages.push({ role: 'assistant', content: [block(plainAnswer(m))] });
  });

  const turn = [];
  let turnMap = {};
  if (mode === 'retrieval' && sources.length) {
    const prevQ = [...thread].reverse().find((m) => m.role === 'user')?.display || '';
    const r = retrievedBlocks(sources, `${question} ${selection || ''} ${prevQ}`, focusIds);
    turn.push(...r.blocks);
    turnMap = r.map;
    Object.assign(sourceMap, r.map);
  }
  const prevQ = [...thread].reverse().find((m) => m.role === 'user')?.display || '';
  const live = liveContext({ note, transcript, selection, interim, query: `${question} ${selection || ''} ${/^(it|that|this|why|how|and|so|what about)\b/i.test(question) ? prevQ : ''}` });
  if (live) turn.push(block(live));
  const focusNames = focusIds.map((id) => sources.find((x) => x.id === id)?.name).filter(Boolean);
  if (focusNames.length) turn.push(block(`Today's lecture material: ${focusNames.join(', ')}.`));
  if (sketch) turn.push(...sketchBlocks(sketch));
  // The hub tools (calendar, events, notes, grades) need to know what "today" is.
  if (hub?.context) turn.push(block(hub.context));
  turn.push(block(`${home ? '' : `${modeText(aiMode)}\n\n`}${STYLES[style] || STYLES.quick}\n\nQuestion: ${question}`));

  const isFirst = history.length === 0;
  const sendContent = isFirst && full ? [...full.blocks, ...turn] : turn;
  // Cache the conversation so far, too (helps follow-up questions).
  const last = { ...sendContent[sendContent.length - 1], cache_control: { type: 'ephemeral' } };
  messages.push({ role: 'user', content: [...sendContent.slice(0, -1), last] });

  if (!sources.length && !home) {
    messages[messages.length - 1].content.unshift(
      block(aiMode === 'closed' ? '(No course sources have been added yet: rely only on the student\'s notes and transcript.)' : '(No course sources have been added yet, so answer from general knowledge.)'),
    );
  }

  const tools = [...(drive ? DRIVE_TOOLS : []), ...(hub ? hub.tools : []), ...(web ? [web] : [])];
  const quickModel = style !== 'deep' && s.quickModel ? s.quickModel : undefined;
  const params = requestParams({ course, messages, effort: style === 'deep' ? 'medium' : 'low', maxTokens: style === 'deep' ? 32000 : 16000, extra: tools.length ? { tools } : {}, model: quickModel });
  const clientTools = drive || hub ? { run: (name, input) => (hub?.names.has(name) ? hub.run(name, input) : runDriveTool(drive, name, input)) } : null;
  let result;
  let fresh = false;
  try {
    result = await streamAnswer(params, sourceMap, { onUpdate, signal, clientTools });
  } catch (e) {
    // The saved conversation can't be replayed (e.g. it was written by another model or feature set):
    // answer this question on its own rather than failing every question in this lecture.
    if (e.status !== 400 || messages.length < 2) throw e;
    const only = isFirst || !full ? messages[messages.length - 1] : { role: 'user', content: [...full.blocks, ...messages[messages.length - 1].content] };
    result = await streamAnswer({ ...params, messages: [only] }, sourceMap, { onUpdate, signal, clientTools });
    fresh = true;
  }

  // Store what was sent (without the shared full-source blocks or cache markers) so the thread replays identically.
  const stored = turn.map((b) => {
    const { cache_control, ...rest } = b;
    return rest;
  });
  return {
    userMsg: { role: 'user', display: question, selection: selection || '', api: stored, sourceMap: turnMap, at: Date.now() },
    assistantMsg: { role: 'assistant', api: result.content, display: result.text, cites: result.cites, at: Date.now() },
    mode,
    fresh,
  };
}

// ---------- One-shot lecture tools ----------

export const TOOLS = {
  catchup: {
    label: 'Catch me up',
    style: 'quick',
    prompt:
      'I lost focus for a moment. Using the lecture transcript, tell me what the lecturer covered in the last few minutes: the main points in 3 to 6 bullets, then one line on what they seem to be doing right now. Add a citation where the course sources cover a point.',
  },
  summary: {
    label: 'Summarize lecture',
    style: 'deep',
    prompt:
      'Write a clean study summary of this lecture from all of its notes: my own notes AND the AI notes written during the lecture (<ai_live_notes>), plus the transcript if present, using the course sources to correct and complete it. Structure: a 2-sentence overview; key concepts with one-line definitions; important formulas or facts; how this connects to earlier material; 3 things to review. Cite sources.',
  },
  gaps: {
    label: 'What did I miss?',
    style: 'deep',
    prompt:
      "Compare my notes with today's lecture material and the transcript. List the important points I missed or got wrong, most important first. For each: what it is, a 1-2 sentence explanation, and a citation. Finish with any of my notes that look incorrect, with a correction.",
  },
  confusions: {
    label: 'Explain my questions',
    style: 'deep',
    prompt:
      'In my notes, lines marked with ❓ (or ending in "?") are things I was confused about during class. Answer each one clearly and briefly, grounded in the course sources with citations. Use the line itself as a heading for each answer.',
  },
  quiz: {
    label: 'Quiz me',
    style: 'deep',
    prompt:
      'Write a 6-question practice quiz on this lecture (mix of recall, conceptual and one applied problem), ordered from easiest to hardest. Format each as a numbered question followed by the answer hidden in an HTML <details><summary>Answer</summary> … </details> block, with a short explanation and citation inside.',
  },
  cleanup: {
    label: 'Clean up my notes',
    style: 'deep',
    prompt:
      'Rewrite my notes for this lecture into well-organized Markdown study notes. Keep everything I wrote (including timestamps like [12:34] and markers like ⭐ ❓ 📌), fix typos and fragments, group by topic with headings, and fill small gaps using the course sources. Mark anything you added with *(added)*. Output only the notes, no citations and no commentary.',
    noCite: true,
  },
};

export async function runTool({ tool, course, sources, note, transcript, focusIds = [], aiMode = 'open', sketch, onUpdate, signal, extraPrompt }) {
  const t = TOOLS[tool];
  const mode = contextMode(sources);
  const citations = !t.noCite;
  const query = `${note?.title || ''} ${(note?.content || '').slice(-3000)} ${(transcript || []).slice(-30).map((x) => x.text).join(' ')}`;
  const ctx = mode === 'full' ? fullSourceBlocks(sources, { citations }) : retrievedBlocks(sources, query, focusIds, { citations, k: 30 });
  if (mode === 'full' && ctx.blocks.length) ctx.blocks[ctx.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  const content = [...ctx.blocks];
  const live = liveContext({ note, transcript, whole: tool !== 'catchup', recentOnly: tool === 'catchup' });
  if (live) content.push(block(live));
  const focusNames = focusIds.map((id) => sources.find((x) => x.id === id)?.name).filter(Boolean);
  if (focusNames.length) content.push(block(`Today's lecture material: ${focusNames.join(', ')}.`));
  if (sketch) content.push(...sketchBlocks(sketch));
  content.push(block(`${modeText(aiMode)}\n\n${STYLES[t.style]}\n\n${extraPrompt || t.prompt}`));
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: t.style === 'deep' ? 'medium' : 'low', maxTokens: 32000 });
  return streamAnswer(params, ctx.map, { onUpdate, signal });
}

// ---------- Flashcards (structured output) ----------

export async function makeFlashcards({ course, sources, note, focusIds = [], count = 12, sketch }) {
  const query = `${note.title} ${note.content.slice(-4000)}`;
  const mode = contextMode(sources);
  const ctx = mode === 'full' ? fullSourceBlocks(sources, { citations: false }) : retrievedBlocks(sources, query, focusIds, { citations: false, k: 16 });
  const content = [
    ...ctx.blocks,
    block(liveContext({ note }) || '(no notes yet)'),
    ...sketchBlocks(sketch),
    block(
      `Create up to ${count} high-quality flashcards for this lecture, based mainly on my notes and checked against the course sources. One idea per card; front is a specific question or term, back is a concise answer (1-3 sentences, LaTeX allowed with $...$). Prefer cards that test understanding over trivia. Skip anything already obvious.`,
    ),
  ];
  const schema = {
    type: 'object',
    properties: {
      cards: {
        type: 'array',
        items: {
          type: 'object',
          properties: { front: { type: 'string' }, back: { type: 'string' } },
          required: ['front', 'back'],
          additionalProperties: false,
        },
      },
    },
    required: ['cards'],
    additionalProperties: false,
  };
  const out = await structured({ course, content, schema, effort: 'low', what: 'flashcards' });
  return out.cards || [];
}

/** One request whose answer must match a JSON schema (structured outputs). */
async function structured({ course, content, schema, effort = 'low', what = 'the result', signal, model }) {
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort, maxTokens: 16000, model });
  params.output_config = { effort, format: { type: 'json_schema', schema } };
  const anthropic = await client();
  const msg = await withCompat(params, (p) => anthropic.beta.messages.stream(p, { signal }).finalMessage());
  if (msg.stop_reason === 'refusal') throw new Error(`The assistant declined to make ${what}.`);
  if (msg.stop_reason === 'max_tokens') throw new Error(`The answer for ${what} was too long and got cut off. Try a smaller selection.`);
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Could not read ${what}. Try again.`);
  }
}

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = { type: 'string' };
const arr = (items) => ({ type: 'array', items });

function sourceContext(sources, query, focusIds, { k = 16 } = {}) {
  const mode = contextMode(sources);
  const ctx = mode === 'full' ? fullSourceBlocks(sources, { citations: false }) : retrievedBlocks(sources, query, focusIds, { citations: false, k });
  if (mode === 'full' && ctx.blocks.length) ctx.blocks[ctx.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  return ctx;
}

// ---------- Live summary (runs every few minutes during class) ----------

/**
 * Summarize what happened in class since the last update.
 * Returns { summary: [bullets], terms: [{term, definition}], add_to_notes: [..], question: '' }.
 */
export async function liveSummary({ course, sources, note, transcript, sinceAt, aiSince = 0, previous = [], focusIds = [], aiMode = 'open', signal }) {
  const fresh = (transcript || []).filter((t) => t.at > (sinceAt || 0));
  const query = `${note?.title || ''} ${fresh.map((t) => t.text).join(' ')} ${(note?.content || '').slice(-1500)}`;
  const ctx = sourceContext(sources, query, focusIds, { k: 10 });
  const content = [...ctx.blocks];
  const parts = [];
  if (previous.length) parts.push(`<earlier_summary>\n${previous.slice(-6).map((p) => `[${p.from}–${p.to}] ${p.summary.join(' ')}`).join('\n')}\n</earlier_summary>`);
  if (fresh.length) parts.push(`<new_transcript>\n${fresh.map((t) => `[${t.clock}] ${t.text}`).join('\n')}\n</new_transcript>`);
  const aiNew = (note?.aiNotes || '').slice(aiSince).trim();
  if (aiNew) parts.push(`<new_ai_notes note="notes the AI wrote from the lecture since the earlier summary">\n${aiNew.slice(-12000)}\n</new_ai_notes>`);
  if (note?.content?.trim()) parts.push(`<my_notes>\n${note.content.slice(-6000)}\n</my_notes>`);
  content.push(block(parts.join('\n') || '(nothing new yet)'));
  content.push(
    block(
      `${modeText(aiMode)}\n\nYou are writing a LIVE summary while the class is still going. Summarize only what is new since the earlier summary: the new transcript and the new AI notes (or new notes of mine if there is neither). Keep it skimmable:\n- summary: 2 to 5 short bullets of what was just covered (plain text, $math$ allowed, no leading dashes).\n- terms: key terms or formulas just introduced, each with a one-line definition as the course uses it (0 to 4).\n- add_to_notes: important points from the lecture that are missing from my notes, phrased as ready-to-paste note lines (0 to 3).\n- question: one good question I could ask the lecturer or check later, or an empty string.\nThe transcript comes from speech recognition, so fix obvious recognition errors using the course material.`,
    ),
  );
  const schema = obj({ summary: arr(str), terms: arr(obj({ term: str, definition: str })), add_to_notes: arr(str), question: str });
  return structured({ course, content, schema, effort: 'low', what: 'the live summary', signal, model: liveModel() });
}

// ---------- AI live notes (written into the notes page as the lecture happens) ----------

/**
 * Write the next part of the lecture notes from the newest transcript lines.
 * Returns only the Markdown to append; the existing notes (including the student's edits) are never rewritten.
 */
/** How much the AI live notes say per update. */
const NOTE_DETAIL = {
  brief: `LENGTH: BRIEF. These notes must stay short and skimmable. Per update write at most about 5 bullets in total, each under ~14 words; capture only the main points, definitions, formulas and anything stressed as important. Skip examples, anecdotes, side remarks and detail unless they are essential. No diagram unless the lecture is literally drawing one. Add a new heading only when the topic clearly changes (at most one per update); otherwise continue under the current heading.`,
  balanced: `LENGTH: BALANCED. Keep the notes concise: roughly 4 to 10 short bullets per update, one level of nesting at most, examples only when they make a point clearer. Add a new heading only when the topic clearly changes.`,
  detailed: `LENGTH: DETAILED. Thorough notes: cover every point, with nested details, steps and examples.`,
};

export async function liveNotes({ course, sources, note, existing = '', fresh = [], focusIds = [], aiMode = 'open', inline = false, detail = 'brief', model, onUpdate, signal }) {
  const query = `${note?.title || ''} ${fresh.map((t) => t.text).join(' ')}`;
  const ctx = sourceContext(sources, query, focusIds, { k: 8 });
  const content = [...ctx.blocks];
  const parts = [];
  parts.push(`<notes_so_far>\n${existing.trim() ? (existing.length > 9000 ? '…' + existing.slice(-9000) : existing) : '(empty: this is the start of the lecture)'}\n</notes_so_far>`);
  if (!inline && note?.content?.trim()) parts.push(`<student_own_notes>\n${note.content.slice(-3000)}\n</student_own_notes>`);
  parts.push(`<new_transcript>\n${fresh.map((t) => `[${t.clock}] ${t.text}`).join('\n')}\n</new_transcript>`);
  content.push(block(parts.join('\n')));
  content.push(
    block(
      `${modeText(aiMode)}

${inline
  ? `You are adding to the student's lecture notes LIVE, a minute or so behind the lecturer, from a speech-recognition transcript. <notes_so_far> is the student's one notes page: what they are typing themselves during class, plus what you added earlier. Their own notes are authoritative.

Write ONLY the Markdown to add to the page, covering what is said in <new_transcript>. Complement the student: do not repeat points they already wrote (even in other words); add what they missed, and the structure around it. No preamble, no closing remarks.`
  : `You are writing the student's lecture notes LIVE, a minute or so behind the lecturer, from a speech-recognition transcript. <notes_so_far> is the notes document as it stands; the student may have edited it, and their edits are authoritative: keep their structure and wording, never repeat or contradict them.

Write ONLY the Markdown to append to the end of <notes_so_far>, covering what is said in <new_transcript>. No preamble, no closing remarks, and do not repeat anything already in the notes.`}

Format like excellent study notes, not a transcript:
- If the lecturer is still on the topic of the last heading, continue with bullets and no new heading. When a new topic starts, add "## Topic name [mm:ss]" using the transcript time where it starts.
- Short bullets, with nested bullets for details, steps and examples ("e.g. …"). Merge repetition; drop filler, jokes and housekeeping.
- **Bold** key terms. Write a definition as its own bullet "term :: definition" (these become flashcards).
- Math and formulas in LaTeX ($…$ inline, $$…$$ display).
- When the lecturer walks through a process, cycle, hierarchy, timeline or data that is much clearer as a picture, add one small diagram or chart after the bullets as a \`\`\`mermaid code block (flowchart LR/TD, mindmap, timeline, pie or xychart-beta), short labels, labels with punctuation in double quotes. At most one per update, and only when it truly helps.
- Start a bullet with ⭐ for things the lecturer stresses as important or examinable, 📌 for assignments, deadlines or exam info, and ❓ where the transcript is too garbled to be sure.
- Fix obvious speech-recognition errors using the course material and context.
- Only note what the lecturer actually said.${aiMode === 'closed' ? '' : ' If one short clarification would really help, you may add it marked *(added)*.'}
- The transcript IS the lecture, and the student decides what is relevant: always write notes on whatever is said, even when it has nothing to do with the course or its material. Never comment on whether the audio is the right lecture, on transcript quality or on relevance, and never add warnings or remarks addressed to the student.


${NOTE_DETAIL[detail] || NOTE_DETAIL.brief}

Only if the new transcript holds no real content at all (silence, a few stray words, pure filler), output exactly: (nothing new)`,
    ),
  );
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 8000, model: model || liveModel() });
  return streamAnswer(params, ctx.map, { onUpdate, signal });
}

/** Ways to rewrite a lecture's notes into a consistent format. */
export const REWRITE_STYLES = {
  standard: {
    label: 'Standard',
    hint: 'The house format: topics, bullets, key terms',
    text: `Use this exact standard format, so every lecture looks the same:
- First line: a one-sentence overview of the lecture in italics.
- "## Topic" for each topic, in the order covered. Add the [mm:ss] timestamp after the heading if the notes have one for it.
- Under each topic: short bullets, nested bullets for details, steps and examples ("e.g. …").
- **Bold** key terms. Every definition as its own bullet "term :: definition".
- Formulas in LaTeX. Worked examples as numbered steps.
- End with "## Key takeaways" (3–6 bullets) and, if there are any, "## To do" with the 📌 items as "- [ ]" checklist items.`,
  },
  outline: {
    label: 'Outline',
    hint: 'A numbered hierarchy',
    text: 'Rewrite as a strict hierarchical outline: "## " for main topics, then numbered points (1., 2., …) with nested numbered sub-points for details. Bold key terms; keep definitions as "term :: definition" bullets.',
  },
  cornell: {
    label: 'Cornell',
    hint: 'Cues, notes and a summary',
    text: 'Rewrite in the Cornell format: for each topic a "## Topic" heading followed by a two-column Markdown table with the header "| Cues / questions | Notes |" (one row per idea: a short cue or question on the left, the note on the right). Then a "## Summary" section of 3–5 sentences at the end. Keep "term :: definition" lines as bullets below the relevant table.',
  },
  concise: {
    label: 'Concise',
    hint: 'Only what you need for the exam',
    text: 'Rewrite as concise revision notes: only the essential points, definitions, formulas and anything marked important. Short bullets under "## Topic" headings. Aim for about a third of the length.',
  },
  tidy: {
    label: 'Tidy only',
    hint: 'Keep my wording, fix the mess',
    text: 'Keep my wording and order as much as possible. Only fix typos and fragments, make the formatting consistent (headings, bullets, bold terms), merge duplicates, and group lines that clearly belong together. Do not add new content.',
  },
};

/** Rewrite a lecture's notes in one of the REWRITE_STYLES (streamed Markdown). */
export async function rewriteNotes({ course, sources = [], note, notes, style = 'standard', extra = '', fillGaps = false, aiMode = 'open', onUpdate, signal }) {
  const ctx = fillGaps ? sourceContext(sources, `${note?.title || ''} ${notes.slice(0, 2000)}`, note?.focusIds || [], { k: 10 }) : { blocks: [] };
  const content = [
    ...ctx.blocks,
    block(`<my_notes title="${(note?.title || 'Lecture').replace(/"/g, "'")}">\n${notes}\n</my_notes>`),
    block(`${modeText(aiMode)}

Rewrite <my_notes> into clean, consistent study notes.

${(REWRITE_STYLES[style] || REWRITE_STYLES.standard).text}

Always:
- Keep every fact, example and point from my notes (unless the style says to shorten). Never invent lecture content.
- Keep exactly as written: ⭐ ❓ 📌 markers, [mm:ss] timestamps, LaTeX, \`\`\`mermaid diagram blocks (including any "width=" after mermaid), and picture lines like ![…](img:…) (put each near the text it belongs to).
- ${fillGaps ? 'Where my notes are unclear or have an obvious gap, you may fill it from the course material; mark each addition with *(added)*.' : 'Do not add information that is not in my notes.'}
${extra.trim() ? `- Also: ${extra.trim()}\n` : ''}Output only the rewritten notes in Markdown, without a title line, preamble or commentary.`),
  ];
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 32000 });
  return streamAnswer(params, ctx.map || {}, { onUpdate, signal });
}

/** Merge the student's own notes and the AI's live notes into one set of notes (Markdown). */
export async function mergeNotes({ course, mine, ai, aiMode = 'open', onUpdate, signal }) {
  const content = [
    block(`<my_notes>\n${mine || '(empty)'}\n</my_notes>\n\n<ai_notes>\n${ai}\n</ai_notes>`),
    block(`${modeText(aiMode)}

Merge these into ONE set of lecture notes.
- <my_notes> are the student's own notes. Keep every point they wrote, in their own words (fix only obvious typos). You may move a point under the heading where it belongs.
- <ai_notes> were written by AI from the lecture transcript. Add everything from them that my notes don't already cover, in the right place, without repeating anything.
- Order by the flow of the lecture; use "## Topic [mm:ss]" headings where the notes have them, bullets underneath.
- Keep exactly as written: ⭐ ❓ 📌 markers, "term :: definition" lines, [mm:ss] timestamps, checklist items "- [ ]", LaTeX, \`\`\`mermaid diagrams, and image lines like ![…](img:…).
Output only the merged Markdown, no preamble.`),
  ];
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 32000 });
  return streamAnswer(params, {}, { onUpdate, signal });
}

// ---------- Study hub (works across many lectures) ----------

function lecturesBlock(notes, budget = 160000) {
  const per = Math.max(3000, Math.floor(budget / Math.max(1, notes.length)));
  return notes
    .map((n) => {
      const c = (n.content || '') + (n.aiNotes?.trim() ? `\n\n(AI live notes)\n${n.aiNotes}` : '');
      const extra = (n.liveSummaries || []).map((x) => x.summary.join(' ')).join(' ');
      return `<lecture title="${(n.title || 'Untitled').replace(/"/g, "'")}" date="${n.date || ''}">\n${c.length > per ? c.slice(0, per) + '\n…' : c}${extra ? `\n(live summary: ${extra.slice(0, 1500)})` : ''}\n</lecture>`;
    })
    .join('\n');
}

export const STUDY = {
  guide: {
    label: 'Study guide',
    prompt:
      'Synthesize these lectures into one exam study guide. Structure: the big picture in 3 sentences; then each major topic with key ideas, definitions, formulas and worked mini-examples; then how the topics connect; then a checklist of what I must be able to do. Correct my notes where the sources disagree. Cite sources.',
  },
  connect: {
    label: 'Connect the lectures',
    prompt:
      'Show how these lectures connect. Build a concept outline (nested bullets) from the most fundamental ideas to the most advanced, and for each link say in one line how one idea builds on or relates to another. Then list 5 "big questions" that tie several lectures together, each with a short answer. Cite sources.',
  },
  weak: {
    label: 'My weak spots',
    prompt:
      'Using my flashcard and quiz history, my ❓ questions and my notes, identify my weakest topics. For each (most urgent first): why it is likely weak, a clear re-explanation, one quick self-check question with the answer hidden in <details><summary>Answer</summary>…</details>. Cite sources.',
  },
  plan: {
    label: 'Study plan',
    prompt:
      'Make me a day-by-day study plan until the exam date (or for the next 7 days if there is none). Prioritize my weak spots and the most important topics, use spaced repetition (revisit topics), mix in practice questions, and keep each day realistic (about 60-90 minutes unless the exam is close). Format as a checklist per day with "- [ ]" items so I can tick them off.',
  },
  cheatsheet: {
    label: 'Cheat sheet',
    prompt:
      'Make a dense one-page cheat sheet for these lectures: definitions, formulas (LaTeX), key facts, common pitfalls and a mini-example where it saves time. Use compact headings and bullets, no fluff. Cite sources sparingly (only for formulas and definitions).',
  },
};

export async function studyTool({ kind, course, sources, notes, history = '', examDate = '', aiMode = 'open', userText = '', onUpdate, signal }) {
  const query = notes.map((n) => `${n.title} ${(n.content || '').slice(0, 800)}`).join(' ') + ' ' + userText;
  const mode = contextMode(sources);
  const ctx = mode === 'full' ? fullSourceBlocks(sources) : retrievedBlocks(sources, query, [], { k: 36 });
  if (mode === 'full' && ctx.blocks.length) ctx.blocks[ctx.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  const content = [...ctx.blocks, block(`<my_lectures>\n${lecturesBlock(notes)}\n</my_lectures>`)];
  if (history) content.push(block(`<my_study_history>\n${history}\n</my_study_history>`));
  const dated = examDate ? `Today is ${new Date().toISOString().slice(0, 10)}. My exam is on ${examDate}.` : `Today is ${new Date().toISOString().slice(0, 10)}.`;
  let prompt;
  if (kind === 'teach') {
    prompt = `Teach-it-back check (Feynman technique). I will explain a concept in my own words. Grade my explanation against the course material: start with a score out of 5, then what I got right, what is missing or vague, any misconceptions (quote my words), a corrected model explanation in 4-6 sentences, and one follow-up question to test deeper understanding. Be encouraging but precise. Cite sources.\n\n<my_explanation>\n${userText}\n</my_explanation>`;
  } else if (kind === 'custom') {
    prompt = userText;
  } else prompt = STUDY[kind].prompt;
  content.push(block(`${modeText(aiMode)}\n\n${STYLES.deep}\n\n${dated}\n\n${prompt}`));
  const web = webTool(aiMode);
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: 'medium', maxTokens: 64000, extra: web ? { tools: [web] } : {} });
  return streamAnswer(params, ctx.map, { onUpdate, signal });
}

/** Interactive practice test: multiple choice questions with explanations. */
export async function practiceTest({ course, sources, notes, count = 10, history = '', difficulty = 'mixed', aiMode = 'open', signal }) {
  const query = notes.map((n) => `${n.title} ${(n.content || '').slice(0, 1200)}`).join(' ');
  const ctx = sourceContext(sources, query, [], { k: 30 });
  const content = [...ctx.blocks, block(`<my_lectures>\n${lecturesBlock(notes, 120000)}\n</my_lectures>`)];
  if (history) content.push(block(`<my_study_history>\n${history}\n</my_study_history>`));
  content.push(
    block(
      `${modeText(aiMode)}\n\nWrite a ${count}-question multiple-choice practice test on these lectures. Difficulty: ${difficulty}. Cover the topics broadly, weight my weak spots more if a history is given, and test understanding and application rather than trivia. Each question has 4 options with exactly one correct answer (answer = its 0-based index) and plausible distractors based on common misconceptions. explanation: 1-3 sentences on why the answer is right and the most tempting wrong one is wrong. topic: a 1-4 word topic label. LaTeX with $...$ is allowed.`,
    ),
  );
  const schema = obj({ questions: arr(obj({ question: str, options: arr(str), answer: { type: 'integer' }, explanation: str, topic: str })) });
  const out = await structured({ course, content, schema, effort: 'medium', what: 'the practice test', signal });
  return (out.questions || []).filter((q) => q.options?.length >= 2 && q.answer >= 0 && q.answer < q.options.length);
}

// ---------- Lecture Brain: a recorded lecture's transcript → notes ----------

/**
 * Notes from a whole-lecture transcript (e.g. a Plaud recording): a title, summary, key concepts,
 * readings and other works mentioned, likely exam topics and logistics.
 */
export async function lectureBrain({ course, transcript, fileName = '', date = '', signal }) {
  const content = [
    block(`<lecture_transcript course="${(course?.name || '').replace(/"/g, '')}"${date ? ` date="${date}"` : ''}${fileName ? ` file="${fileName.replace(/"/g, '')}"` : ''}>\n${transcript.slice(0, 160000)}\n</lecture_transcript>`),
    block(
      [
        'This is a recording transcript of one of my lectures (speech recognition, so expect misheard words and names: correct them from context, and use the course’s usual terms). It may begin with a summary the recorder made; rely on the transcript itself.',
        'Write my study notes for it:',
        '- title: a short, specific lecture title (the topic, not "Lecture 5").',
        '- summary: 4–8 bullets on what the lecture covered and argued, in order.',
        "- key_concepts: the important terms, models, cases and findings, each with a 1–3 sentence explanation as the lecturer presented it (include numbers, examples and who said what when it matters).",
        '- readings: every reading, paper, book, report, dataset, author or case the lecturer mentioned or assigned, with what was said about it ("" if nothing).',
        '- exam_topics: what is likely to be examined, judging by emphasis ("this will be on the exam", repetition, time spent, "make sure you understand"), each with why.',
        '- logistics: announcements about deadlines, exams, assignments, office hours or changes, as said (empty if none).',
        'Write plainly and concisely. LaTeX with $...$ is allowed. Leave a list empty rather than inventing anything.',
      ].join('\n'),
    ),
  ];
  const schema = obj({
    title: str,
    summary: arr(str),
    key_concepts: arr(obj({ term: str, explanation: str })),
    readings: arr(obj({ title: str, detail: str })),
    exam_topics: arr(obj({ topic: str, why: str })),
    logistics: arr(str),
  });
  return structured({ course, content, schema, effort: 'low', what: 'the lecture notes', signal });
}

// ---------- Reading-response drafter ----------

/**
 * A first draft of a reading response in the student's voice. The parts that need the student's own
 * judgment are left as [[YOUR TURN: question]] markers instead of being written for them.
 * `reading` is { name, text } with page labels in the text, or { name, pdf } (base64).
 */
export async function draftReadingResponse({ course, reading, assignment = '', words = 500, angle = '', voice = '', lectures = '', signal }) {
  const content = [];
  if (reading.pdf) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: reading.pdf }, title: reading.name || 'Reading' });
  else content.push(block(`<reading name="${(reading.name || '').replace(/"/g, '')}">\n${reading.text.slice(0, 220000)}\n</reading>`));
  if (lectures) content.push(block(`<my_lecture_notes>\n${lectures}\n</my_lecture_notes>`));
  if (voice) content.push(block(`<my_writing>\n${voice.slice(0, 16000)}\n</my_writing>`));
  content.push(
    block(
      [
        `Draft my response to this reading for ${course?.name || 'my class'}.`,
        assignment ? `<assignment_prompt>\n${assignment}\n</assignment_prompt>` : 'No prompt was given: write a standard reading response (the main argument, how it is supported, an evaluation, and a connection to the course).',
        `Length: about ${words} words for the draft.`,
        angle ? `What I want to focus on or argue: ${angle}` : '',
        '',
        'This is a starting point I will rewrite, not something to hand in. So:',
        voice
          ? '- Write in my voice, judging by <my_writing>: my sentence length, vocabulary, how I open and structure paragraphs, how formal I am. Match the style; do not copy sentences from it.'
          : '- Write like a capable student: first person where natural, plain and direct, varied sentence length.',
        '- Avoid the usual AI tells: no em dashes, no "delve", "tapestry", "multifaceted", "nuanced interplay", "it is important to note", "in conclusion", no rule-of-three flourishes or empty summary sentences.',
        '- Represent the reading accurately and specifically: its actual argument, evidence, cases and numbers.',
        lectures ? '- Where it genuinely fits, connect the reading to what was said in my lectures (name the lecture topic).' : '',
        '- Where the response needs MY judgment (my own evaluation, whether I agree, a personal or policy example, which critique I find strongest), do not decide for me. Put a marker [[YOUR TURN: a specific question I should answer here]] in that spot, with a short neutral scaffold around it so the paragraph still reads. Use 3 to 6 markers.',
        '- Quote only words that are actually in the reading, and give the page when the reading shows page numbers (e.g. "(p. 14)"). Never invent a quote or a page.',
        '',
        'Return:',
        '- title: a short title for the response.',
        '- draft: the response in Markdown (paragraphs; a heading only if the prompt asks for sections), with the markers in place.',
        '- your_turn: one entry per marker, in order: the question and why it matters for the grade or argument.',
        '- quotes: 3 to 6 short passages worth quoting or checking, verbatim, with page ("" if none) and how I could use each.',
        "- fit: 1-3 sentences on how the draft answers the prompt and anything the prompt asks for that the draft doesn't cover yet.",
      ]
        .filter((l) => l !== '')
        .join('\n'),
    ),
  );
  const schema = obj({
    title: str,
    draft: str,
    your_turn: arr(obj({ question: str, why: str })),
    quotes: arr(obj({ quote: str, page: str, use: str })),
    fit: str,
  });
  return structured({ course, content, schema, effort: 'medium', what: 'the draft', signal });
}

// ---------- Syllabus import ----------

/**
 * Read a syllabus and pull out what belongs in the student's calendar and grade book.
 * `pdf` is a base64 PDF (read natively, tables included); otherwise `text`.
 */
export async function readSyllabus({ course, text = '', pdf = '', fileName = '', today, term, signal }) {
  const content = [];
  if (pdf) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf }, title: fileName || 'Syllabus' });
  else content.push(block(`<syllabus${fileName ? ` name="${fileName.replace(/"/g, '')}"` : ''}>\n${text.slice(0, 180000)}\n</syllabus>`));
  content.push(
    block(
      [
        `Today is ${today}.${term?.start ? ` The current term runs ${term.start} to ${term.end || '?'}.` : ''} This is the syllabus for my course "${course?.name || ''}".`,
        'Extract what I should put in my calendar and grade book. Be accurate: only include what the syllabus actually says, and never invent dates.',
        '- course: its title, code, instructor, office hours and room as written ("" when not given).',
        '- meetings: the weekly class times. days are numbers (0 Sunday … 6 Saturday), start/end 24h HH:MM. label like "Lecture", "Lab", "Recitation".',
        '- grading: the grade categories with their weights in percent (numbers). If an item is split (e.g. two midterms at 15% each), make one category per item only when the syllabus lists them separately, else one category with the total.',
        "- dates: every dated item that matters: exams and quizzes (kind exam), papers, problem sets, projects, presentations and other work that is due (kind deadline), field trips, guest lectures or required events (kind event), and days with no class or holidays (kind no_class). Skip ordinary weekly readings unless something is due. Dates as YYYY-MM-DD: when the syllabus gives no year, use the year that puts the date in the current term (or the coming months). When a date is given as a week number or a weekday of a week (\"Week 5 Tuesday\"), work out the date from the term start and the class days, and say so in notes. start/end as HH:MM when a time is given (for a due time like \"11:59pm\" put it in start), else \"\". notes: a few words (what to submit, chapters covered, how it's submitted), \"\" if nothing.",
        '- term: the first and last day of classes if the syllabus says, as YYYY-MM-DD, else "".',
        '- caveats: one or two short sentences about anything uncertain (e.g. "Dates in the schedule are marked tentative."), or "".',
      ].join('\n'),
    ),
  );
  const num = { type: 'number' };
  const int = { type: 'integer' };
  const schema = obj({
    course: obj({ title: str, code: str, instructor: str, office_hours: str, place: str }),
    meetings: arr(obj({ days: arr(int), start: str, end: str, place: str, label: str })),
    grading: arr(obj({ name: str, weight: num })),
    dates: arr(obj({ kind: { type: 'string', enum: ['exam', 'deadline', 'event', 'no_class'] }, title: str, date: str, start: str, end: str, place: str, notes: str })),
    term: obj({ start: str, end: str }),
    caveats: str,
  });
  return structured({ course, content, schema, effort: 'medium', what: 'the syllabus', signal });
}

/** Read a handwritten sketch page and turn it into Markdown notes. */
export async function readHandwriting({ course, image, onUpdate, signal }) {
  const img = imageBlock(image);
  if (!img) throw new Error('Nothing drawn yet.');
  const content = [
    img,
    block(
      'This is my handwritten lecture page. Transcribe it into clean Markdown notes: keep my structure (headings, bullets, arrows as →), write math in LaTeX ($...$), describe diagrams briefly in italics (e.g. *[diagram: supply and demand curves crossing at equilibrium]*), and mark words you cannot read as [?]. Output only the notes.',
    ),
  ];
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 16000 });
  return streamAnswer(params, {}, { onUpdate, signal });
}

/**
 * Draw a diagram or chart from a description. Returns Mermaid code.
 * `fix` = { code, error } asks for a corrected version of code that failed to draw.
 */
export async function makeDiagram({ course, sources = [], note, description, kind = 'auto', current = '', fix, aiMode = 'open', signal }) {
  const ctx = sourceContext(sources, `${description} ${note?.title || ''}`, [], { k: 6 });
  const parts = [];
  if (note?.content?.trim()) parts.push(`<student_notes>\n${note.content.slice(-6000)}\n</student_notes>`);
  if (current.trim()) parts.push(`<current_diagram>\n${current}\n</current_diagram>`);
  const want = {
    auto: 'Pick the clearest type: flowchart (TD or LR) for processes and cause and effect, mindmap for concept overviews, timeline for dates, sequenceDiagram for interactions, pie / xychart-beta (bar or line) / quadrantChart for data.',
    chart: 'Make a chart: pie for parts of a whole, xychart-beta with bar for comparing categories, xychart-beta with line for change over time, quadrantChart for a 2×2 comparison.',
    diagram: 'Make a diagram: flowchart (TD or LR), mindmap, timeline or sequenceDiagram, whichever fits best.',
  }[kind] || '';
  parts.push(
    fix
      ? `This Mermaid code failed to draw with the error: ${fix.error}\n<broken>\n${fix.code}\n</broken>\nReturn corrected Mermaid code that draws the same thing.`
      : `${current.trim() ? 'Change <current_diagram> as follows' : 'Draw'}: ${description}\n\n${want}`,
  );
  parts.push(
    `${modeText(aiMode)}\nRules: valid Mermaid syntax (version 11+). Short labels; wrap any label containing punctuation, brackets or non-ASCII symbols in double quotes. No styling, no classDef, no comments, no code fences. If data is needed and not given, use the student's notes or course material; if none exists, use clearly illustrative values and say so in the title.`,
  );
  const out = await structured({
    course,
    content: [...ctx.blocks, block(parts.join('\n\n'))],
    schema: obj({ code: str }),
    effort: 'low',
    what: 'the diagram',
    signal,
  });
  return out.code.replace(/^```(?:mermaid)?\s*|```\s*$/g, '').trim();
}

/** Check that the API key works (tiny request). */
export async function testKey() {
  const anthropic = await client();
  const { model } = getSettings();
  const r = await anthropic.messages.create({ model, max_tokens: 64, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Reply with just: ok' }] });
  return r.content.find((b) => b.type === 'text')?.text || 'ok';
}
