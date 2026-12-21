// Settings live in localStorage (they are small and per-device).
const KEY = 'cnt-settings';

export const DEFAULTS = {
  anthropicKey: '',
  model: 'claude-opus-5-5',
  googleClientId: '',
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
  recordWithClass: true, // the Record class button also starts recording + live transcript
  panelHidden: false,
  setupDismissed: false,
  aiMode: 'open', // default for new courses: closed (course material only) | open (plus general knowledge)
  webSearch: false, // in Open mode, also let the assistant search the web
  recordAudio: true, // record lecture audio alongside the live transcript
  liveSummaryMinutes: 5, // live AI summary cadence while the transcript runs (0 = manual only)
  liveSummaryAuto: true,
  sttEngine: 'auto', // auto | browser | ondevice
  sttModel: 'base', // tiny | base | small (on-device Whisper)
  aiNotesAuto: true, // write AI live notes into the notes page while the transcript runs
  aiNotesEvery: 30, // seconds between AI live-note updates
  liveModel: 'claude-haiku-5-5', // AI live notes and live summaries: frequent, so fast and cheap by default
  quickModel: '', // '' = the main model; a faster one makes Quick answers in class snappier
  hubStart: 'today', // what opens when the app starts: 'today' (the hub) or 'notes' (the last lecture)
  hubTab: 'today',
  calView: 'month',
  calShow: null, // calendar filters (null = everything)
  gcalTimetable: false, // also put class and activity times in Google Calendar as weekly events
  planId: '',
  gcalCalendars: [], // Google calendars to show: [{ account: 'main' | email, id, name, color, show }]
  gcalAccounts: [], // extra Google accounts (read-only), e.g. a school account
  feeds: [], // event lists: [{ id, url, name, color, show }]
  feedHidden: [], // events marked "not interested"
  feedsSeeded: false, // Georgetown lists added on first open
  planner: null, // Sunday Planner preferences { start, end, len, perDay, prefs, remind }
  readingDrafter: null, // Reading-response drafter { words, lectures, voice (your writing samples), prompts: {courseId: prompt} }
  plaudFolder: null, // Lecture Brain: the Drive folder with recording transcripts { id, name }
  plaudSkipped: [], // transcript files the student chose not to import
  gmail: false, // Ask Claude can search and read Gmail (read-only, with the Google sign-in)
  canvasUrl: '', // the school's Canvas address, e.g. https://school.instructure.com
  canvasBridge: '', // the student's Canvas bridge (Apps Script web app …/exec)
  canvasKey: '', // private key the bridge checks
  canvasMap: {}, // Canvas course id → app course id ('-' = not linked)
  canvasDone: [], // Canvas items ticked off here
  gcalSync: false, // two-way sync of the hub calendar with Google Calendar (primary calendar)
  term: { name: '', start: '', end: '' }, // the current term: class meetings repeat between these dates
  gpaScale: '4.0',
  priorGpa: '', // cumulative GPA before this term (optional)
  priorCredits: '',
  aiNotesDetail: 'brief', // brief | balanced | detailed: how much the AI live notes say
  recColor: '', // the Record button's colour ('' = red)
  accentColor: '', // the app's accent colour ('' = blue)
  transcriptSize: 13.5, // transcript text size (px)
  pageWidth: 'normal', // normal | wide | full: how wide the notes page is
  driveSync: false, // keep the whole library in Google Drive and sync it across devices
  driveSyncAudio: true, // include audio recordings in the sync
  aiNotesPlace: 'separate', // 'inline' = the AI writes into your notes page; 'separate' = its own AI notes page
  aiNotesView: 'read', // read (formatted) | edit
  aiOnly: false, // AI notes view: hide my own notes column
  penOnly: false, // drawing: only a stylus draws; fingers scroll (palm rejection)
  inkTool: 'pen',
  inkColor: '#1b1d24',
  inkHlColor: '#facc15',
  inkWidth: 3,
  pomodoroWork: 25,
  pomodoroBreak: 5,
};

let cache;
export function getSettings() {
  if (!cache) {
    try {
      cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
      if (cache.aiNotesEvery === 45) cache.aiNotesEvery = 30; // the old default: AI notes now update more often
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
