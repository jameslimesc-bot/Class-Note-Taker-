// Line icons (Lucide, ISC licence) used across the interface instead of emoji.
import {
  Bold, Italic, Underline, Strikethrough, Subscript, Superscript, Highlighter, Baseline, AlignLeft, AlignCenter, AlignRight,
  AlignJustify, List, ListOrdered, ListTodo, IndentIncrease, IndentDecrease, Link, Table, Quote, Code, Minus, RemoveFormatting,
  Undo2, Redo2, Sigma, Clock, Star, CircleHelp, Pin, BookOpen, Sparkles, MessageCircle, Rewind, Command, Menu, PanelRight,
  Maximize2, Ellipsis, Pause, Mic, PenLine, FileText, Search, Plus, GraduationCap, Layers, CalendarCheck, Timer, Moon, Sun,
  Keyboard, Settings, X, ChevronDown, Pencil, Eraser, Hand, Image, Download, Trash2, Copy, Cloud, Printer, History, ArrowUp,
  RefreshCw, Columns2, Library, AudioLines, Brain, Check, Play, Palette, Type, BookMarked, Hash, CaseSensitive, Notebook,
  Folder, TriangleAlert, ExternalLink, Square, Globe, ChartColumn, Workflow, SquarePlus, WandSparkles, CloudOff, CloudAlert, CloudCheck,
  BetweenHorizontalStart, BetweenHorizontalEnd, BetweenVerticalStart, BetweenVerticalEnd, TableCellsMerge, TableCellsSplit, PanelTop,
  UserPen, Combine, Eye, Monitor, Database, SlidersHorizontal, LayoutPanelLeft,
  House, CalendarDays, Users, ClipboardList, Award, MapPin, ChevronLeft, ChevronRight, CalendarClock, Ticket, BellRing, CircleCheck, Circle, CalendarPlus,
} from 'lucide';

const ICONS = {
  bold: Bold, italic: Italic, underline: Underline, strike: Strikethrough, sub: Subscript, sup: Superscript,
  highlight: Highlighter, color: Baseline, 'align-left': AlignLeft, 'align-center': AlignCenter, 'align-right': AlignRight,
  'align-justify': AlignJustify, bullets: List, numbers: ListOrdered, checklist: ListTodo, indent: IndentIncrease,
  outdent: IndentDecrease, link: Link, table: Table, quote: Quote, code: Code, rule: Minus, clear: RemoveFormatting,
  undo: Undo2, redo: Redo2, math: Sigma, clock: Clock, star: Star, question: CircleHelp, pin: Pin, book: BookOpen,
  sparkles: Sparkles, chat: MessageCircle, rewind: Rewind, command: Command, menu: Menu, panel: PanelRight,
  focus: Maximize2, more: Ellipsis, pause: Pause, mic: Mic, pen: PenLine, file: FileText, search: Search, plus: Plus,
  study: GraduationCap, cards: Layers, deadlines: CalendarCheck, timer: Timer, moon: Moon, sun: Sun, keyboard: Keyboard,
  settings: Settings, x: X, chevron: ChevronDown, pencil: Pencil, eraser: Eraser, hand: Hand, image: Image, chart: ChartColumn, wand: WandSparkles, 'cloud-off': CloudOff, 'cloud-alert': CloudAlert, 'cloud-check': CloudCheck, diagram: Workflow, insert: SquarePlus,
  download: Download, trash: Trash2, copy: Copy, cloud: Cloud, print: Printer, history: History, send: ArrowUp,
  refresh: RefreshCw, columns: Columns2, library: Library, audio: AudioLines, brain: Brain, check: Check, play: Play,
  palette: Palette, type: Type, bookmark: BookMarked, hash: Hash, font: CaseSensitive, notebook: Notebook,
  folder: Folder, warn: TriangleAlert, external: ExternalLink, stop: Square, globe: Globe,
  'row-above': BetweenHorizontalStart, 'row-below': BetweenHorizontalEnd, 'col-left': BetweenVerticalStart, 'col-right': BetweenVerticalEnd,
  'cells-merge': TableCellsMerge, 'cells-split': TableCellsSplit, 'header-row': PanelTop, mine: UserPen, combine: Combine,
  eye: Eye, monitor: Monitor, database: Database, sliders: SlidersHorizontal, layout: LayoutPanelLeft,
  home: House, calendar: CalendarDays, users: Users, clipboard: ClipboardList, award: Award, place: MapPin, left: ChevronLeft, right: ChevronRight,
  'cal-clock': CalendarClock, ticket: Ticket, bell: BellRing, 'circle-check': CircleCheck, circle: Circle, 'cal-plus': CalendarPlus,
};

const attr = (o) => Object.entries(o).map(([k, v]) => `${k}="${v}"`).join(' ');

/** SVG markup for an icon, sized in px. Inherits the text colour. */
export function icon(name, size = 16) {
  const node = ICONS[name];
  if (!node) return '';
  const inner = node.map(([tag, a]) => `<${tag} ${attr(a)}/>`).join('');
  return `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

/** Replace every <i data-i="name"></i> placeholder inside root with its icon. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('i[data-i]')) {
    el.outerHTML = icon(el.dataset.i, Number(el.dataset.size) || 16);
  }
}
