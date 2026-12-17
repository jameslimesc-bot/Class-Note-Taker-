// Audio recording, playback, and the clean transcript made after class.
import { store, uid } from '../store.js';
import { getSettings } from '../settings.js';
import { transcribeRecording } from '../ondevice.js';
import { AudioRecorder } from '../recorder.js';
import { logEvent } from '../diag.js';
import { $, $$, S, els } from '../main.js';
import { fmtClock, safeName, toast } from './util.js';
import { elapsed, persistNote, renderNoteList, renderPreview, updateCounts } from './lectures.js';
import { micOn, renderMicState, renderTranscript } from './transcript.js';
import { switchTab } from './panels.js';

// ---------- Audio recording & playback ----------

export async function startRecorder(note) {
  if (S.recorder) return; // never two recordings at once
  const rec = new AudioRecorder({
    onSave: async (seg) => {
      if (S.discardedAudio?.has(seg.id)) return;
      await store.put('audio', seg);
      if (S.discardedAudio?.has(seg.id)) return;
      if (!note.hasAudio) {
        note.hasAudio = true;
        await store.put('notes', note);
        if (S.note === note) renderNoteList();
      }
      if (S.note === note) {
        S.audio = S.audio.filter((a) => a.id !== seg.id).concat(seg).sort((a, b) => a.startedAt - b.startedAt);
        renderRecordings();
        // The player holds a saved copy of the recording so far: swap in the longer one while it is paused.
        const p = $('#player');
        if (S.playerSeg?.id === seg.id && p.paused) {
          const at = p.currentTime;
          const ended = p.ended;
          loadSeg(seg).then((pl) => { if (!ended) pl.currentTime = at; }).catch(() => {});
        }
      }
    },
    onLevel: (v) => {
      $('#recLevel').style.width = `${Math.round(v * 100)}%`;
      if (v > 0.2) S.soundTicks = (S.soundTicks || 0) + 1;
    },
  });
  S.recorder = rec;
  $('#recState').hidden = false;
  renderMicState(true);
  try {
    await rec.start({ id: uid(), courseId: note.courseId, noteId: note.id, startElapsed: elapsed() }, S.micStream);
    // If the microphone feed ever drops (device change, the browser ending it), keep recording on a fresh one.
    rec.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (S.recorder !== rec || !S.micActive || S.micNote !== note) return;
      S.micStream = null;
      Promise.resolve(stopRecorder()).finally(() => S.micActive && S.micNote === note && startRecorder(note));
      toast('The microphone feed dropped; recording continues in a new part.');
    });
  } catch (e) {
    if (S.recorder === rec) S.recorder = null;
    $('#recState').hidden = true;
    if (!micOn()) renderMicState(false);
    toast(/denied|NotAllowed/i.test(`${e.name} ${e.message}`) ? 'Microphone access was blocked, so the lecture is not being recorded.' : `Could not start recording: ${e.message}`, { error: true, ms: 6000 });
  }
}
export function stopRecorder() {
  const r = S.recorder;
  S.recorder = null;
  $('#recState').hidden = true;
  // Accidental taps make useless 1-second parts: drop anything shorter than 3 seconds.
  return r?.stop().then(async (seg) => {
    if (!seg || seg.duration >= 3000) return;
    (S.discardedAudio ||= new Set()).add(seg.id);
    await store.del('audio', seg.id);
    S.audio = S.audio.filter((a) => a.id !== seg.id);
    renderRecordings();
  });
}
// ---------- Clean transcript: re-run on-device Whisper over the saved recordings after class ----------

export async function cleanTranscript() {
  const n = S.note;
  if (!n) return;
  if (S.recorder || micOn()) return toast('Stop recording first; the clean transcript is made from the finished recordings.');
  if (S.cleanAbort) return S.cleanAbort.abort();
  const segs = (S.audio || []).filter((a) => a.blob);
  if (!segs.length) return toast('No recordings for this lecture. The clean transcript is made from the audio recording.');
  const mins = Math.round(segs.reduce((a, x) => a + (x.duration || 0), 0) / 60000);
  const s = getSettings();
  const ok = confirm(
    `Make a clean transcript?\n\nYour recordings (${mins || '<1'} min) are transcribed again on this device with the Whisper "${s.sttModel || 'base'}" model, with the full audio and no rushing, which is usually cleaner than the live version. It takes roughly ${Math.max(1, Math.round(mins / (navigator.gpu ? 6 : 2)))} min on this computer; keep this tab open. The live transcript is kept, and you can switch back.`,
  );
  if (!ok) return;
  const abort = (S.cleanAbort = new AbortController());
  renderCleanBtn();
  const btn = $('#cleanTrBtn');
  const label = (t) => btn && S.note === n && (btn.textContent = t);
  const lines = [];
  try {
    let done = 0;
    for (const seg of segs) {
      const parts = await transcribeRecording(seg.blob, {
        lang: s.speechLang,
        model: s.sttModel,
        signal: abort.signal,
        onLoad: (f) => label(`Downloading speech model ${Math.round(f * 100)}%… (stop)`),
        onProgress: (f) => label(`Cleaning ${Math.round(((done + f) / segs.length) * 100)}%… (stop)`),
      });
      done++;
      for (const p of parts) {
        const start = seg.startedAt + p.offset;
        lines.push({ at: seg.startedAt + p.end, start, clock: fmtClock((seg.startElapsed || 0) + p.offset), text: p.text, clean: true });
      }
    }
    // Keep live lines from times no recording covers (e.g. a deleted recording).
    const covered = (t) => segs.some((a) => t >= a.startedAt - 1000 && t <= a.startedAt + (a.duration || 0) + 1000);
    const live = n.transcriptLive || n.transcript;
    const keep = live.filter((l) => !covered(l.start || l.at));
    if (!lines.length) throw new Error('No speech found in the recordings.');
    n.transcriptLive = live;
    n.transcript = [...keep, ...lines].sort((a, b) => (a.start || a.at) - (b.start || b.at));
    n.transcriptClean = Date.now();
    n.updatedAt = Date.now();
    await store.put('notes', n);
    if (S.note === n) renderTranscript();
    toast(`Clean transcript ready: ${lines.length} passages.`, { ms: 6000, action: { label: 'Undo', run: () => restoreLiveTranscript(n) } });
    logEvent('clean-transcript', `${lines.length} lines from ${segs.length} recordings`);
  } catch (e) {
    if (e.name !== 'AbortError') {
      logEvent('clean-transcript', e.message);
      toast(`Could not make the clean transcript: ${e.message}`, { error: true, ms: 7000 });
    }
  } finally {
    S.cleanAbort = null;
    if (S.note === n) renderCleanBtn();
  }
}
export async function restoreLiveTranscript(n = S.note) {
  if (!n?.transcriptLive) return;
  n.transcript = n.transcriptLive;
  delete n.transcriptLive;
  delete n.transcriptClean;
  n.updatedAt = Date.now();
  await store.put('notes', n);
  if (S.note === n) (renderTranscript(), renderCleanBtn());
  toast('Back to the live transcript.');
}
export function renderCleanBtn() {
  const b = $('#cleanTrBtn');
  const r = $('#liveTrBtn');
  if (!b) return;
  b.hidden = !S.audio?.length;
  b.textContent = S.cleanAbort ? 'Cleaning… (stop)' : S.note?.transcriptClean ? 'Redo clean transcript' : 'Make clean transcript';
  r.hidden = !S.note?.transcriptLive || !!S.cleanAbort;
}
export async function loadAudio(note) {
  const list = (await store.byNote('audio', note.id)).sort((a, b) => a.startedAt - b.startedAt);
  if (S.note !== note) return;
  S.audio = list;
  renderRecordings();
  if (list.length && getSettings().viewMode !== 'edit') renderPreview();
}
export function renderRecordings() {
  updateCounts();
  const box = $('#recBox');
  box.hidden = !S.audio.length;
  renderCleanBtn();
  if (!S.audio.length) {
    $('#player').removeAttribute('src');
    S.playerSeg = null;
    return;
  }
  const total = S.audio.reduce((a, x) => a + (x.duration || 0), 0);
  $('#recTotal').textContent = S.audio.length > 1 ? `${S.audio.length} · ${fmtClock(total)} total` : `${fmtClock(total)}`;
  $('#recList').innerHTML = S.audio
    .map(
      (a, i) => `<div class="row rec-item ${S.playerSeg?.id === a.id ? 'active' : ''}"><button class="link" data-play="${i}" title="Each time you start recording (or resume the class) a new recording begins. Playback continues into the next one automatically.">▶ ${new Date(a.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</button><span class="muted">${fmtClock(a.duration || 0)} long · class time ${fmtClock(a.startElapsed || 0)}</span><span class="grow"></span><button class="icon-btn" data-delrec="${i}" title="Delete this recording">🗑️</button></div>`,
    )
    .join('');
}
export const waitFor = (el, ev, ms = 4000) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    el.addEventListener(ev, () => (clearTimeout(t), resolve()), { once: true });
  });
export async function loadSeg(seg) {
  const p = $('#player');
  if (S.playerSeg?.id === seg.id && S.playerSegDur === seg.duration) return p;
  if (S.audioUrl) URL.revokeObjectURL(S.audioUrl);
  S.audioUrl = URL.createObjectURL(seg.blob);
  S.playerSeg = seg;
  S.playerSegDur = seg.duration;
  p.src = S.audioUrl;
  await waitFor(p, 'loadedmetadata');
  // Recordings from MediaRecorder have no duration header; this makes the browser index the file so seeking works.
  if (!isFinite(p.duration)) {
    p.currentTime = 1e101;
    await waitFor(p, 'durationchange', 3000);
    p.currentTime = 0;
  }
  renderRecordings();
  return p;
}
export async function playSeg(seg, offsetSec) {
  $('#recBox').open = true;
  const p = await loadSeg(seg);
  p.currentTime = Math.max(0, offsetSec);
  p.play().catch(() => {});
  if (getSettings().rightTab !== 'transcript') switchTab('transcript');
}
/** Play from a class-timer position (ms). Returns false if no recording covers it. */
export function playAt(ms) {
  const seg = S.audio.find((a) => ms >= (a.startElapsed || 0) - 2000 && ms <= (a.startElapsed || 0) + (a.duration || 0));
  if (!seg) return false;
  playSeg(seg, (ms - (seg.startElapsed || 0)) / 1000 - 2);
  return true;
}
/** Play from a wall-clock time (transcript lines). */
export function playWall(at) {
  const seg = S.audio.find((a) => at >= a.startedAt - 8000 && at <= a.startedAt + (a.duration || 0));
  if (!seg) return false;
  playSeg(seg, (at - seg.startedAt) / 1000);
  return true;
}
export const TS_RE = /\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]/g;
export const clockToMs = (h, m, s) => ((Number(h) || 0) * 3600 + Number(m) * 60 + Number(s)) * 1000;
/** In the Read view, make [mm:ss] timestamps clickable to replay the lecture from there. */
export function linkTimestamps(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('code, pre, .katex') ? NodeFilter.FILTER_REJECT : TS_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    TS_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of node.nodeValue.matchAll(TS_RE)) {
      frag.append(node.nodeValue.slice(last, m.index));
      const b = document.createElement('button');
      b.className = 'ts-link';
      b.textContent = `▶ ${m[0].slice(1, -1)}`;
      b.title = 'Play the recording from here';
      b.dataset.ms = clockToMs(m[1], m[2], m[3]);
      frag.append(b);
      last = m.index + m[0].length;
    }
    frag.append(node.nodeValue.slice(last));
    node.replaceWith(frag);
  }
  TS_RE.lastIndex = 0;
}
export function playCurrentLine() {
  if (!S.audio.length) return toast('No recording for this lecture yet. Press Record in class.');
  const before = `${els.editor.textBeforeCursor()} ${els.editor.currentLine()}`;
  const all = [...before.matchAll(TS_RE)];
  TS_RE.lastIndex = 0;
  const m = all[all.length - 1];
  if (!m) return toast('No [mm:ss] timestamp on or above this line.');
  if (!playAt(clockToMs(m[1], m[2], m[3]))) toast('No recording covers that timestamp.');
}
export function wireRecordings() {
  $('#recList').onclick = async (e) => {
    const play = e.target.closest('[data-play]');
    const del = e.target.closest('[data-delrec]');
    if (play) playSeg(S.audio[Number(play.dataset.play)], 0);
    else if (del) {
      const seg = S.audio[Number(del.dataset.delrec)];
      if (!confirm('Delete this recording? This cannot be undone.')) return;
      if (S.recorder?.segment?.id === seg.id) return toast('Stop recording first.');
      await store.del('audio', seg.id);
      S.audio = S.audio.filter((a) => a.id !== seg.id);
      if (S.playerSeg?.id === seg.id) S.playerSeg = null;
      if (!S.audio.length) {
        S.note.hasAudio = false;
        persistNote();
        renderNoteList();
      }
      renderRecordings();
    }
  };
  // Play the lecture straight through: when one recording ends, continue with the next.
  $('#player').addEventListener('ended', () => {
    // Still recording this one? Grab everything recorded so far and keep playing from here.
    const r = S.recorder;
    if (r?.segment && r.segment.id === S.playerSeg?.id) {
      r.flush();
      const seg = { ...r.segment };
      const at = $('#player').currentTime;
      if (seg.blob && seg.duration > (S.playerSegDur || 0) + 1000)
        loadSeg(seg).then((pl) => {
          pl.currentTime = at;
          pl.play().catch(() => {});
        });
      return;
    }
    const i = S.audio.findIndex((a) => a.id === S.playerSeg?.id);
    if (i >= 0 && S.audio[i + 1]) playSeg(S.audio[i + 1], 0);
  });
  $('#rateSeg').onclick = (e) => {
    const r = e.target.closest('[data-rate]')?.dataset.rate;
    if (!r) return;
    $('#player').playbackRate = Number(r);
    $$('#rateSeg button').forEach((b) => b.classList.toggle('active', b.dataset.rate === r));
  };
  $('#rateSeg button').classList.add('active');
  $('#cleanTrBtn').onclick = () => cleanTranscript();
  $('#liveTrBtn').onclick = () => restoreLiveTranscript();
  $('#recDownload').onclick = () => {
    const seg = S.playerSeg || S.audio[0];
    if (!seg) return;
    const ext = /mp4/.test(seg.mime) ? 'm4a' : /ogg/.test(seg.mime) ? 'ogg' : 'webm';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(seg.blob);
    a.download = `${safeName(`${S.note.date} ${S.note.title}`)} part ${S.audio.indexOf(seg) + 1}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
  els.preview.addEventListener('click', (e) => {
    const b = e.target.closest('.ts-link');
    if (b && !playAt(Number(b.dataset.ms))) toast('No recording covers that timestamp.');
  });
}
