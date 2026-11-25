// Settings live in localStorage (they are small and per-device).
const KEY = 'cnt-settings';

export const DEFAULTS = {
  anthropicKey: '',
  model: 'claude-opus-5-5',
  googleClientId: '',
  googleProjectNumber: '', // enables Google's folder picker, which lets the app save notes into a course folder
  googleApiKey: '', // optional browser API key for the picker
  answerStyle: 'quick', // quick | deep
  fullContextChars: 400000, // send every source when the course is smaller than this
  theme: 'auto', // auto | light | dark
  fontSize: 16,
  editorFont: 'sans', // sans | mono | serif
  smartSymbols: true,
  autoTimestamp: false,
  speechLang: 'en-US',
  driveAutoSave: false,
  transcriptMinutes: 10, // how much recent transcript the assistant sees
  lastCourseId: null,
  lastNoteId: null,
  viewMode: 'edit', // edit | split | preview
  rightTab: 'ask',
  focusMode: false,
};

let cache;
export function getSettings() {
  if (!cache) {
    try {
      cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {
      cache = { ...DEFAULTS };
    }
  }
  return cache;
}

export function setSettings(patch) {
  cache = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full or blocked: keep in memory */
  }
  return cache;
}

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best answers)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
];
