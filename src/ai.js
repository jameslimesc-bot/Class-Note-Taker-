// Everything that talks to Claude: grounded Q&A with citations, lecture tools, flashcards.
import Anthropic from '@anthropic-ai/sdk';
import { getSettings } from './settings.js';
import { Index, sourceChars } from './retrieval.js';

const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];

function client() {
  const apiKey = getSettings().anthropicKey?.trim();
  if (!apiKey) throw new Error('Add your Anthropic API key in Settings to use the assistant.');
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
    "- If the sources don't cover the question, say so in one short line and then answer from general knowledge, so the student knows which parts come from their course and which don't.",
    "- A <live_context> block may contain the student's own notes for this lecture and a live speech-recognition transcript of what the lecturer said recently (expect recognition errors). Use it to work out what is being discussed right now and to resolve references such as \"this\" or \"what he just said\". It is context, not a source to cite.",
    '- Teach, do not just tell: when it helps understanding, connect the idea to what came earlier in the course or give a quick intuition or example.',
    '- Write in Markdown. Use LaTeX with $...$ inline and $$...$$ for display math.',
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

function liveContext({ note, transcript, selection }) {
  const parts = [];
  const minutes = getSettings().transcriptMinutes;
  if (note?.content?.trim()) {
    const c = note.content;
    parts.push(`<my_notes title="${(note.title || 'Untitled').replace(/"/g, "'")}">\n${c.length > 8000 ? '…' + c.slice(-8000) : c}\n</my_notes>`);
  }
  if (transcript?.length) {
    const cutoff = Date.now() - minutes * 60000;
    const recent = transcript.filter((t) => t.at >= cutoff);
    if (recent.length) parts.push(`<lecture_transcript last_minutes="${minutes}">\n${recent.map((t) => `[${t.clock}] ${t.text}`).join('\n')}\n</lecture_transcript>`);
  }
  if (selection?.trim()) parts.push(`<highlighted_text>\n${selection.trim()}\n</highlighted_text>`);
  return parts.length ? `<live_context>\n${parts.join('\n')}\n</live_context>` : '';
}

// ---------- Streaming with citations ----------

const MARK = (n) => `⟦${n}⟧`;

function requestParams({ course, messages, effort, maxTokens = 16000, extra = {} }) {
  const { model } = getSettings();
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
export async function streamAnswer(params, sourceMap, { onUpdate, signal } = {}) {
  const anthropic = client();
  let text = '';
  const cites = [];
  const citeKeys = new Map();
  let status = 'thinking';
  const emit = () => onUpdate?.({ text, cites, status });
  emit();

  const run = async (p) => {
    const stream = anthropic.beta.messages.stream(p, { signal });
    for await (const ev of stream) {
      if (ev.type === 'content_block_start') {
        if (ev.content_block.type === 'text') {
          status = 'writing';
          emit();
        } else if (ev.content_block.type === 'thinking') {
          status = 'thinking';
          emit();
        }
      } else if (ev.type === 'content_block_delta') {
        if (ev.delta.type === 'text_delta') {
          text += ev.delta.text;
          emit();
        } else if (ev.delta.type === 'citations_delta') {
          const c = ev.delta.citation;
          if (c.type !== 'search_result_location') continue;
          const info = sourceMap[c.source] || {};
          const key = `${info.sourceId || c.source}:${c.start_block_index}-${c.end_block_index}`;
          let n = citeKeys.get(key);
          if (!n) {
            n = cites.length + 1;
            citeKeys.set(key, n);
            const labels = (info.labels || []).slice(c.start_block_index, c.end_block_index).filter(Boolean);
            cites.push({ n, sourceId: info.sourceId, name: info.name || c.title, title: c.title, where: labels.join(', '), quote: c.cited_text });
          }
          text += MARK(n);
          emit();
        }
      }
    }
    return stream.finalMessage();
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
async function withCompat(params, fn) {
  let p = params;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn(p);
    } catch (e) {
      const m = e?.message || '';
      if (e?.status === 400 && p.thinking?.block_binding && /block_binding|prefix_mismatch|thinking-binding/i.test(m)) {
        p = { ...p, thinking: { type: 'adaptive' }, betas: p.betas.filter((b) => b !== 'thinking-binding-controls-2026-08-01') };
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
  return e instanceof Error ? e : new Error(String(e));
}

// ---------- Chat (per lecture thread, append-only so caching works) ----------

/**
 * Ask a question in the lecture's chat thread.
 * thread: [{role, api (content sent/received), display}] persisted on the note.
 */
export async function ask({ course, sources, note, transcript, thread, question, selection, focusIds = [], style, onUpdate, signal }) {
  const s = getSettings();
  style = style || s.answerStyle;
  const mode = contextMode(sources);
  const messages = [];
  let sourceMap = {};
  const history = thread.filter((m) => m.api);

  // Full mode: every source goes at the very start of the thread (stable bytes → cache hits).
  let full = null;
  if (mode === 'full' && sources.length) {
    full = fullSourceBlocks(sources);
    sourceMap = { ...full.map };
    if (full.blocks.length) full.blocks[full.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  }

  history.forEach((m, i) => {
    if (m.role === 'user') {
      let content = m.api;
      if (i === 0 && full) content = [...full.blocks, ...content.filter((b) => b.type !== 'search_result')];
      messages.push({ role: 'user', content });
      Object.assign(sourceMap, m.sourceMap || {});
    } else messages.push({ role: 'assistant', content: m.api });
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
  const live = liveContext({ note, transcript, selection });
  if (live) turn.push(block(live));
  const focusNames = focusIds.map((id) => sources.find((x) => x.id === id)?.name).filter(Boolean);
  if (focusNames.length) turn.push(block(`Today's lecture material: ${focusNames.join(', ')}.`));
  turn.push(block(`${STYLES[style] || STYLES.quick}\n\nQuestion: ${question}`));

  const isFirst = history.length === 0;
  const sendContent = isFirst && full ? [...full.blocks, ...turn] : turn;
  // Cache the conversation so far, too (helps follow-up questions).
  const last = { ...sendContent[sendContent.length - 1], cache_control: { type: 'ephemeral' } };
  messages.push({ role: 'user', content: [...sendContent.slice(0, -1), last] });

  if (!sources.length) {
    messages[messages.length - 1].content.unshift(block('(No course sources have been added yet, so answer from general knowledge.)'));
  }

  const params = requestParams({ course, messages, effort: style === 'deep' ? 'medium' : 'low', maxTokens: style === 'deep' ? 32000 : 16000 });
  const result = await streamAnswer(params, sourceMap, { onUpdate, signal });

  // Store what was sent (without the shared full-source blocks or cache markers) so the thread replays identically.
  const stored = turn.map((b) => {
    const { cache_control, ...rest } = b;
    return rest;
  });
  return {
    userMsg: { role: 'user', display: question, selection: selection || '', api: stored, sourceMap: turnMap, at: Date.now() },
    assistantMsg: { role: 'assistant', api: result.content, display: result.text, cites: result.cites, at: Date.now() },
    mode,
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
      'Write a clean study summary of this lecture from my notes (and the transcript, if present), using the course sources to correct and complete it. Structure: a 2-sentence overview; key concepts with one-line definitions; important formulas or facts; how this connects to earlier material; 3 things to review. Cite sources.',
  },
  gaps: {
    label: 'What did I miss?',
    style: 'deep',
    prompt:
      "Compare my notes with today's lecture material and the transcript. List the important points I missed or got wrong, most important first. For each: what it is, a 1-2 sentence explanation, and a citation. Finish with any of my notes that look incorrect, with a correction.",
  },
  confusions: {
    label: 'Explain my ❓ questions',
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

export async function runTool({ tool, course, sources, note, transcript, focusIds = [], onUpdate, signal, extraPrompt }) {
  const t = TOOLS[tool];
  const mode = contextMode(sources);
  const citations = !t.noCite;
  const query = `${note?.title || ''} ${(note?.content || '').slice(-3000)} ${(transcript || []).slice(-30).map((x) => x.text).join(' ')}`;
  const ctx = mode === 'full' ? fullSourceBlocks(sources, { citations }) : retrievedBlocks(sources, query, focusIds, { citations, k: 30 });
  if (mode === 'full' && ctx.blocks.length) ctx.blocks[ctx.blocks.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' };
  const content = [...ctx.blocks];
  const live = liveContext({ note, transcript });
  if (live) content.push(block(live));
  const focusNames = focusIds.map((id) => sources.find((x) => x.id === id)?.name).filter(Boolean);
  if (focusNames.length) content.push(block(`Today's lecture material: ${focusNames.join(', ')}.`));
  content.push(block(`${STYLES[t.style]}\n\n${extraPrompt || t.prompt}`));
  const params = requestParams({ course, messages: [{ role: 'user', content }], effort: t.style === 'deep' ? 'medium' : 'low', maxTokens: 32000 });
  return streamAnswer(params, ctx.map, { onUpdate, signal });
}

// ---------- Flashcards (structured output) ----------

export async function makeFlashcards({ course, sources, note, focusIds = [], count = 12 }) {
  const query = `${note.title} ${note.content.slice(-4000)}`;
  const mode = contextMode(sources);
  const ctx = mode === 'full' ? fullSourceBlocks(sources, { citations: false }) : retrievedBlocks(sources, query, focusIds, { citations: false, k: 16 });
  const content = [
    ...ctx.blocks,
    block(liveContext({ note }) || '(no notes yet)'),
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
  const params = requestParams({
    course,
    messages: [{ role: 'user', content }],
    effort: 'low',
    maxTokens: 16000,
    extra: {},
  });
  params.output_config = { effort: 'low', format: { type: 'json_schema', schema } };
  const anthropic = client();
  const msg = await withCompat(params, (p) => anthropic.beta.messages.stream(p).finalMessage());
  if (msg.stop_reason === 'refusal') throw new Error('The assistant declined to make cards for this note.');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text).cards || [];
  } catch {
    throw new Error('Could not read the generated flashcards. Try again.');
  }
}

/** Check that the API key works (tiny request). */
export async function testKey() {
  const anthropic = client();
  const { model } = getSettings();
  const r = await anthropic.messages.create({ model, max_tokens: 64, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Reply with just: ok' }] });
  return r.content.find((b) => b.type === 'text')?.text || 'ok';
}
