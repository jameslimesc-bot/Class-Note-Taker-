// Background worker: runs the Whisper speech-to-text model on this device (no server, no key).
// The model downloads once from Hugging Face and is then cached by the browser.
import { pipeline, env } from '@huggingface/transformers';

env.allowLocalModels = false;

let asr = null;
let loadedKey = '';

async function load({ model, device }) {
  const key = `${model}|${device}`;
  if (asr && loadedKey === key) return device;
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.total) postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total });
  };
  const tryLoad = (dev) =>
    pipeline('automatic-speech-recognition', model, {
      device: dev,
      dtype: dev === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback,
    });
  try {
    asr = await tryLoad(device);
  } catch (e) {
    if (device !== 'webgpu') throw e;
    device = 'wasm'; // the GPU path isn't available on this computer: use the CPU instead
    asr = await tryLoad('wasm');
  }
  loadedKey = `${model}|${device}`;
  return device;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      const device = await load(data);
      postMessage({ type: 'ready', device });
    } else if (data.type === 'chunk') {
      if (!asr) throw new Error('Speech model is not loaded yet.');
      const t0 = performance.now();
      const out = await asr(data.audio, { language: data.language || null, task: 'transcribe' });
      postMessage({ type: 'text', id: data.id, text: (out?.text || '').trim(), ms: performance.now() - t0 });
    }
  } catch (e) {
    postMessage({ type: 'error', id: data.id, message: e?.message || String(e) });
  }
};
