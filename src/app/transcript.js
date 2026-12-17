// Live transcript: speech engines, paragraphs, search.
import { getSettings } from '../settings.js';
import { esc } from '../render.js';
import { LiveTranscriber, speechSupported, browserSpeechLikelyWorks } from '../speech.js';
import { OnDeviceTranscriber } from '../ondevice.js';
import { recordingSupported, openMic } from '../recorder.js';
import { logEvent } from '../diag.js';
import { $, $$, S, editor, h } from '../main.js';
import { fmtClock, toast } from './util.js';
import { elapsed, persistNote, toggleClass } from './lectures.js';
import { playAt, playWall, startRecorder, stopRecorder } from './audio.js';
import { runAiNotes } from './ainotes.js';
import { switchTab } from './panels.js';

// ---------- Live transcript ----------

export function micOn() {
  return !!(S.micActive || S.transcriber || S.recorder);
}
/** Which live-transcription engine to use. 'auto' picks the browser's own speech service only where it really works. */
export function sttEngine() {
  const pref = getSettings().sttEngine || 'auto';
  if (pref === 'browser' && speechSupported) return 'browser';
  if (pref === 'ondevice') return 'ondevice';
  return browserSpeechLikelyWorks ? 'browser' : 'ondevice';
}
export function setSttStatus(text, kind = '') {
  const el = $('#sttStatus');
  el.textContent = text;
  el.className = `stt-status ${kind}`;
  el.hidden = !text;
}
export function toggleMic() {
  if (micOn()) return stopMic();
  if (!S.note) return toast('Open or create a lecture first.');
  const note = S.note;
  S.micActive = true;
  S.micNote = note;
  // Start the class timer too (its own "start recording" step is skipped: we're already starting it).
  if (!note.classResumedAt) toggleClass(true);
  renderMicState(true);
  startMic(note);
}
/** Open the microphone once and share it between the live transcript and the recording. */
export async function startMic(note) {
  let stream = null;
  try {
    stream = recordingSupported ? await openMic() : null;
  } catch {
    /* each part will ask for the microphone itself and report the problem */
  }
  if (!S.micActive || S.micNote !== note || S.micStream || S.transcriber) return stream?.getTracks().forEach((t) => t.stop());
  S.micStream = stream;
  startTranscriber(note, sttEngine());
  // Start the recorder a moment later so the two don't start at the same instant
  // (on some computers that made the browser's live transcription fail).
  if (getSettings().recordAudio && recordingSupported) setTimeout(() => S.micActive && S.micNote === note && !S.recorder && startRecorder(note), 700);
}
export function startTranscriber(note, engine) {
  const s = getSettings();
  const handlers = {
    onFinal: (text, meta = {}) => {
      if (t !== S.transcriber && !(t && !S.transcriber)) return; // a replaced engine: ignore
      const start = meta.startedAt || Date.now() - 3000;
      const last = note.transcript[note.transcript.length - 1];
      const norm = (x) => String(x).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
      if (last && Date.now() - last.at < 20000 && (norm(last.text) === norm(text) || (norm(text).length > 24 && norm(last.text).endsWith(norm(text))))) return;
      note.transcript.push({ at: Date.now(), start, clock: fmtClock(Math.max(0, elapsed() - (Date.now() - start))), text });
      persistNote();
      if (S.note === note) appendTranscriptLine(note.transcript[note.transcript.length - 1]);
      $('#liveCaption').textContent = text;
    },
    onInterim: (t) => {
      $('#interim').textContent = t;
      if (t) $('#liveCaption').textContent = t;
    },
  };
  let t;
  handlers.onState = (state, detail) => onSttState(t, note, engine, state, detail);
  // Chrome's speech service opens the microphone itself: handing it the shared track made Chrome end
  // that track at every session restart, which also stopped the recording.
  if (engine === 'browser') t = new LiveTranscriber({ lang: s.speechLang, ...handlers });
  else {
    t = new OnDeviceTranscriber({
      lang: s.speechLang,
      stream: S.micStream,
      model: s.sttModel,
      ...handlers,
      onProgress: (f, total) => t === S.transcriber && setSttStatus(`⬇️ Downloading the speech model: ${Math.round(f * 100)}% of ${Math.round(total / 1e6)} MB (first time only; recording already running)`, 'busy'),
    });
  }
  S.transcriber = t;
  S.sttEngineUsed = engine;
  S.sttStartedAt = Date.now();
  S.soundTicks = 0;
  setSttStatus(engine === 'browser' ? 'Live transcript: starting…' : 'Live transcript: starting the on-device speech model…', 'busy');
  try {
    const r = t.start();
    if (r?.catch) r.catch((e) => onSttState(t, note, engine, 'unavailable', e.message));
  } catch (e) {
    onSttState(t, note, engine, 'unavailable', e.message);
  }
}
export function onSttState(t, note, engine, state, detail) {
  if (t && S.transcriber !== t) return; // an engine we already replaced
  if (state === 'on') {
    setSttStatus(engine === 'browser' ? 'Live transcript on (browser speech service)' : `Live transcript on (on-device${detail === 'webgpu' ? ', using your GPU' : ''}; a few seconds behind)`, 'ok');
  } else if (state === 'error') {
    console.warn('Transcription error', detail);
    setSttStatus(engine === 'browser' && detail === 'network' ? 'Speech service connection problem, retrying… (recording continues)' : `Transcription problem: ${detail}. Retrying…`, 'warn');
  } else if (state === 'unavailable') {
    logEvent('stt', engine, 'unavailable', detail);
    const why = { 'not-allowed': 'the browser blocked its speech service', 'service-not-allowed': 'the browser blocked its speech service', 'audio-capture': 'it could not get the microphone', 'no-response': 'its speech service is not responding', 'no-transcript': 'it heard sound but returned no text', network: 'its speech service is unreachable' }[detail] ||
      (/fetch|network|load|404|connect/i.test(detail || '') ? "the speech model couldn't be downloaded (it needs the internet the first time, and huggingface.co must not be blocked, e.g. by school Wi-Fi)" : detail);
    const recNote = getSettings().recordAudio && recordingSupported ? ' The audio recording continues.' : '';
    if (engine === 'browser' && getSettings().sttEngine !== 'browser' && S.micActive) {
      toast(`The browser's live transcription isn't working here (${why}). Switching to on-device transcription; the recording continues.`, { ms: 7000 });
      startTranscriber(note, 'ondevice');
    } else {
      S.transcriber = null;
      setSttStatus(`Live transcript unavailable: ${why}.${recNote} You can change the engine in Settings → Live transcription engine.`, 'error');
      toast(`Live transcription unavailable: ${why}.${recNote}`, { error: true, ms: 8000 });
      if (!S.recorder && !S.micActive) renderMicState(false);
    }
  } else if (state === 'loading') {
    setSttStatus('Live transcript: loading the on-device speech model…', 'busy');
  }
}
/** If the browser engine stays silent while the microphone clearly hears someone talking, switch engines. */
export function sttWatchdog() {
  const t = S.transcriber;
  if (!t || S.sttEngineUsed !== 'browser' || t.heardAnything) return;
  if (Date.now() - S.sttStartedAt > 20000 && S.soundTicks > 40) onSttState(t, S.micNote, 'browser', 'unavailable', 'no-transcript');
}
export function stopMic() {
  if (!micOn()) return;
  const note = S.micNote || S.note;
  const hadTranscript = !!S.transcriber;
  S.micActive = false;
  S.transcriber?.stop();
  S.transcriber = null;
  // Write up whatever the lecturer said since the last AI-notes update.
  if (hadTranscript && note && getSettings().aiNotesAuto) setTimeout(() => runAiNotes({ note, minWords: 5 }), 1500);
  const stream = S.micStream;
  S.micStream = null;
  // Close the shared microphone once the recording has written its last piece.
  Promise.resolve(stopRecorder()).finally(() => stream?.getTracks().forEach((t) => t.stop()));
  renderMicState(false);
  setSttStatus('');
  $('#interim').textContent = '';
  $('#liveCaption').textContent = '';
}
export function renderMicState(on) {
  $('#micBtn').classList.toggle('on', on);
  $('#micBtn2').classList.toggle('on', on);
  $('#micBtn2').textContent = on ? 'Stop' : 'Record and transcribe';
}
/** Tidy a speech-recognition phrase for reading: capital first letter, no stutters ("the the"), end punctuation. */
export function tidyPhrase(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim().replace(/\b(\w+)(?: \1\b)+/gi, '$1');
  if (!s) return s;
  if (/^en/i.test(getSettings().speechLang || 'en')) s = s.replace(/\bi\b/g, 'I').replace(/\bi'(m|ve|ll|d)\b/g, "I'$1");
  s = s[0].toUpperCase() + s.slice(1);
  if (!/[.?!…:;,]$/.test(s)) s += '.';
  return s;
}
// The transcript reads as paragraphs: phrases that follow each other closely share one paragraph and one time.
export const PARA = { gap: 12000, chars: 520, span: 80000 };
export function appendTranscriptLine(t) {
  const box = $('#transcript');
  box.querySelector('p.muted')?.remove();
  $('#speechHint').hidden = true;
  const sc = $('#transcriptScroll');
  const nearBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
  const when = t.start || t.at;
  let p = box.lastElementChild?.classList.contains('para') ? box.lastElementChild : null;
  if (p && (when - p._last > PARA.gap || p._chars > PARA.chars || when - p._first > PARA.span)) p = null;
  if (!p) {
    p = h(`<div class="para"><button class="ts" title="Play the recording from here">${esc(t.clock)}</button><p></p></div>`);
    p._first = when;
    p._chars = 0;
    $('.ts', p).onclick = () => {
      if (!playWall(t.start ? t.start - 1500 : t.at - 6000)) toast('No recording covers this moment.');
    };
    box.appendChild(p);
  }
  p._last = t.at;
  p._chars += t.text.length;
  const ph = h(`<span class="ph" data-at="${t.start || t.at}" title="${esc(t.clock)} · click to add this to your notes">${esc(tidyPhrase(t.text))}</span>`);
  ph.onclick = () => {
    if (String(getSelection() || '').trim()) return; // selecting text to copy, not adding
    editor.insertBlock(`> [${t.clock}] ${tidyPhrase(t.text)}`);
    ph.classList.add('added');
    toast('Added to notes');
  };
  p.lastElementChild.append(ph, ' ');
  box._words = (box._words || 0) + countWords(t.text);
  $('#trCount').textContent = `${box._words.toLocaleString()} words`;
  if (S.trQuery) markTranscriptHits();
  if (nearBottom) sc.scrollTop = sc.scrollHeight;
  else $('#toLatest').hidden = false;
}
export function renderTranscript() {
  $('#transcript').innerHTML = '';
  $('#transcript')._words = 0;
  $('#trCount').textContent = '';
  $('#speechHint').textContent = `Press Record to record the lecture and transcribe it live (${sttEngine() === 'browser' ? 'browser speech service, switching to on-device if it fails' : 'on-device: the first time, the speech model downloads once'}). Click a sentence to add it to your notes, or a time to replay the audio from there.`;
  (S.note?.transcript || []).forEach(appendTranscriptLine);
  $('#speechHint').hidden = !!S.note?.transcript?.length;
  if (!S.note?.transcript?.length) $('#transcript').innerHTML = '<p class="muted">No transcript yet.</p>';
  markTranscriptHits();
}
export function countWords(s) {
  return (String(s).match(/\S+/g) || []).length;
}
/** Search the transcript: show only the paragraphs that mention the words, highlighted. */
/** Open the transcript at a line, highlight the search words, and play the recording from there. */
export async function jumpToTranscript(line, q = '') {
  switchTab('transcript');
  const inp = $('#trSearch');
  if (q && inp) {
    inp.value = q;
    S.trQuery = q;
    markTranscriptHits();
  }
  const at = String(line.start || line.at);
  const ph = $(`#transcript .ph[data-at="${at}"]`) || $$('#transcript .ph.hit')[0];
  if (ph) {
    ph.scrollIntoView({ block: 'center', behavior: 'smooth' });
    ph.classList.add('jump');
    setTimeout(() => ph.classList.remove('jump'), 2400);
  }
  for (let i = 0; i < 20 && !S.audio?.length; i++) await new Promise((r) => setTimeout(r, 100)); // recordings load just after the lecture opens
  if (S.audio?.length && !playWall(line.start || line.at)) {
    const ms = clockMs(line.clock);
    if (ms != null) playAt(ms);
  }
}
export const clockMs = (c) => {
  const m = String(c || '').match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  return m ? ((+m[1] || 0) * 3600 + +m[2] * 60 + +m[3]) * 1000 : null;
};
export function markTranscriptHits() {
  const q = (S.trQuery || '').trim().toLowerCase();
  let hits = 0;
  for (const p of $$('#transcript .para')) {
    let any = false;
    for (const ph of $$('.ph', p)) {
      const hit = !!q && ph.textContent.toLowerCase().includes(q);
      ph.classList.toggle('hit', hit);
      if (hit) (any = true), hits++;
    }
    p.hidden = !!q && !any;
  }
  const info = $('#trHits');
  info.textContent = q ? (hits ? `${hits} found` : 'Not found') : '';
  $('#trSearchClear').hidden = !q;
}
