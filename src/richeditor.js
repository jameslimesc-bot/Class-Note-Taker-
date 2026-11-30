// The notes editor: formatted as you type (like Word or Pages), saved as HTML for full fidelity and as
// Markdown for everything else in the app (AI, search, flashcards, deadlines, exports).
import { Editor, Extension, InputRule, Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TextStyleKit } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Placeholder, CharacterCount } from '@tiptap/extensions';
import { Mathematics, migrateMathStrings } from '@tiptap/extension-mathematics';
import CodeBlock from '@tiptap/extension-code-block';
import 'katex/dist/katex.min.css';
import { DiagramNode, NoteImage } from './diagrams.js';

// Notes the AI wrote live into your page. Shown with a thin accent bar so you can tell them apart;
// edit them like anything else. In Markdown they are just their contents.
const AiBlock = Node.create({
  name: 'aiBlock',
  group: 'block',
  content: 'block+',
  defining: false,
  parseHTML: () => [{ tag: 'div[data-type="ai-block"]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'ai-block', class: 'ai-block', title: 'Written by the AI from the lecture' }), 0],
  renderMarkdown: (node, h) => h.renderChildren(node.content, '\n\n'),
});

// ```mermaid blocks open as drawn diagrams; other code blocks stay code.
const NoteCodeBlock = CodeBlock.extend({
  parseMarkdown: (token, helpers) => {
    const info = (token.lang || '').trim();
    if (/^mermaid\b/i.test(info)) return helpers.createNode('diagram', { code: token.text || '', width: /width=(\d{1,3}%)/.exec(info)?.[1] || null });
    if (token.raw?.startsWith('```') === false && token.raw?.startsWith('~~~') === false && token.codeBlockStyle !== 'indented') return [];
    return helpers.createNode('codeBlock', { language: token.lang || null }, token.text ? [helpers.createTextNode(token.text)] : []);
  },
});

// Typing shortcuts: -> becomes →, != becomes ≠ and so on (when "Smart symbols" is on).
const SYMBOLS = [
  ['<=>', '⇔'],
  ['->', '→'],
  ['<-', '←'],
  ['=>', '⇒'],
  ['!=', '≠'],
  ['>=', '≥'],
  ['<=', '≤'],
  ['+-', '±'],
  ['~=', '≈'],
];

function smartSymbols(enabled) {
  return Extension.create({
    name: 'smartSymbols',
    addInputRules() {
      return SYMBOLS.map(
        ([from, to]) =>
          new InputRule({
            find: new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} $`),
            handler: ({ state, range }) => {
              if (!enabled()) return null;
              const $from = state.doc.resolve(range.from);
              if ($from.parent.type.name === 'codeBlock' || state.schema.marks.code?.isInSet($from.marks())) return null;
              state.tr.insertText(`${to} `, range.from, range.to);
            },
          }),
      );
    },
  });
}

// Markdown habits inside lists: "- " on a line that is already a bullet does nothing (no "- - "),
// and "[ ] " / "[x] " at the start of a list item turns the list into a checklist.
const listHabits = Extension.create({
  name: 'listHabits',
  priority: 1000, // before the default list rules
  addInputRules() {
    const editor = this.editor;
    const inList = (state, range, type) => {
      const $from = state.doc.resolve(range.from);
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
          const list = $from.node(d - 1);
          return !type || list.type.name === type;
        }
      }
      return false;
    };
    return [
      new InputRule({
        find: /^\s*([-+*])\s$/,
        handler: ({ state, range }) => {
          if (!inList(state, range, 'bulletList')) return null;
          state.tr.delete(range.from, range.to);
        },
      }),
      new InputRule({
        find: /^\s*\[([ xX])?\]\s$/,
        handler: ({ state, range, match }) => {
          if (!inList(state, range) || inList(state, range, 'taskList')) return null;
          state.tr.delete(range.from, range.to);
          // Then, as its own step: only this line becomes a checklist item, like Apple Notes (not the whole list).
          const checked = /x/i.test(match[1] || '');
          setTimeout(() => {
            const c = editor.chain().focus().liftListItem('listItem').toggleTaskList();
            if (checked) c.updateAttributes('taskItem', { checked: true });
            c.run();
          });
        },
      }),
    ];
  },
});

// [12:34] timestamps are shown as small chips; clicking one replays the recording from there.
const TS = /\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/g;
const timestampChips = Extension.create({
  name: 'timestampChips',
  addProseMirrorPlugins() {
    const build = (doc) => {
      const decos = [];
      doc.descendants((node, pos) => {
        if (!node.isText) return;
        for (const m of node.text.matchAll(TS)) decos.push(Decoration.inline(pos + m.index, pos + m.index + m[0].length, { class: 'ts-chip', 'data-ts': m[0].slice(1, -1) }));
      });
      return DecorationSet.create(doc, decos);
    };
    return [
      new Plugin({
        key: new PluginKey('timestampChips'),
        state: { init: (_, { doc }) => build(doc), apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old) },
        props: { decorations(state) {
          return this.getState(state);
        } },
      }),
    ];
  },
});

/**
 * Create the editor inside `mount`. Returns an adapter that the rest of the app uses like the old
 * text box: `value` (Markdown) can be read and set, plus helpers for selections and inserting blocks.
 */
export function createRichEditor(mount, { placeholder = '', onChange, onSelectionChange, onMathClick, onDiagramEdit, onImageFiles, keys = {}, getSettings }) {
  let mdCache = null;
  let silent = 0;
  const editor = new Editor({
    element: mount,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        codeBlock: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
      }),
      Markdown.configure({ indentation: { style: 'space', size: 2 } }),
      TextStyleKit.configure({ lineHeight: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight.configure({ multicolor: true }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: true, cellMinWidth: 48, lastColumnResizable: true } }),
      Subscript,
      Superscript,
      Placeholder.configure({ placeholder }),
      CharacterCount,
      Mathematics.configure({
        katexOptions: { throwOnError: false },
        inlineOptions: { onClick: (node, pos) => onMathClick?.(node, pos, 'inline') },
        blockOptions: { onClick: (node, pos) => onMathClick?.(node, pos, 'block') },
      }),
      NoteCodeBlock,
      AiBlock,
      DiagramNode.configure({ onEdit: (x) => onDiagramEdit?.(x) }),
      NoteImage,
      timestampChips,
      listHabits,
      smartSymbols(() => getSettings().smartSymbols),
      Extension.create({
        name: 'appKeys',
        addKeyboardShortcuts() {
          const out = {};
          // A handler returns false to let the editor handle the key as usual.
          for (const [combo, fn] of Object.entries(keys)) out[combo] = () => fn() !== false;
          return out;
        },
      }),
    ],
    editorProps: {
      attributes: { class: 'rich', spellcheck: 'true' },
      // Pictures pasted or dropped into the notes are added as images.
      handlePaste: (view, event) => {
        const files = [...(event.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length || !onImageFiles) return false;
        onImageFiles(files, null);
        return true;
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length || !onImageFiles) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        onImageFiles(files, at?.pos ?? null);
        return true;
      },
    },
    onUpdate: () => {
      mdCache = null;
      if (!silent) onChange?.();
    },
    onSelectionUpdate: () => onSelectionChange?.(),
  });

  const markdown = () => {
    if (mdCache === null) mdCache = cleanMarkdown(editor.getMarkdown());
    return mdCache;
  };

  const setMarkdown = (md) => {
    silent++;
    editor.commands.setContent(md || '', { contentType: 'markdown', emitUpdate: false });
    migrateMathStrings(editor);
    silent--;
    mdCache = null;
  };

  const api = {
    editor,
    get value() {
      return markdown();
    },
    set value(md) {
      setMarkdown(md);
    },
    get html() {
      return editor.getHTML();
    },
    /** Load a lecture: rich HTML when it still matches the saved Markdown, otherwise the Markdown. */
    load({ html, md }) {
      silent++;
      if (html) editor.commands.setContent(html, { emitUpdate: false });
      else editor.commands.setContent(md || '', { contentType: 'markdown', emitUpdate: false });
      migrateMathStrings(editor);
      editor.commands.setTextSelection(editor.state.doc.content.size);
      silent--;
      mdCache = null;
    },
    /** Remove the parts the AI wrote into the page; returns them as Markdown. */
    extractAiBlocks() {
      const parts = [];
      const ranges = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'aiBlock') return true;
        parts.push(cleanMarkdown(editor.markdown.serialize({ type: 'doc', content: node.toJSON().content || [] })).trim());
        ranges.push([pos, pos + node.nodeSize]);
        return false;
      });
      if (!ranges.length) return '';
      const tr = editor.state.tr;
      for (const [a, b] of ranges.reverse()) tr.delete(a, b);
      editor.view.dispatch(tr);
      return parts.filter(Boolean).join('\n\n');
    },
    get hasAiBlocks() {
      let found = false;
      editor.state.doc.descendants((node) => {
        if (found) return false;
        if (node.type.name === 'aiBlock') found = true;
        return !found;
      });
      return found;
    },
    focus(opts = {}) {
      editor.commands.focus(opts.at ?? null, { scrollIntoView: !opts.preventScroll });
    },
    get hasFocus() {
      return editor.isFocused;
    },
    get words() {
      return editor.storage.characterCount.words();
    },
    selection() {
      return api.selectedText();
    },
    selectedText() {
      const { from, to } = editor.state.selection;
      return editor.state.doc.textBetween(from, to, '\n');
    },
    /** Text of the paragraph / list item the cursor is in. */
    currentLine() {
      const $from = editor.state.selection.$from;
      return $from.parent.textContent;
    },
    /** All text from the start of the note up to the cursor. */
    textBeforeCursor() {
      return editor.state.doc.textBetween(0, editor.state.selection.from, '\n');
    },
    /** Text of the block just above the cursor's block. */
    previousBlockText() {
      const { $from } = editor.state.selection;
      const before = editor.state.doc.textBetween(0, $from.start(), '\n').split('\n').reverse();
      return before.find((l) => l.trim()) || '';
    },
    getSelection() {
      const { from, to } = editor.state.selection;
      return { from, to };
    },
    setSelection({ from, to }) {
      const max = editor.state.doc.content.size;
      editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to ?? from, max) });
    },
    /** Insert Markdown as new block(s) after the block the cursor is in (keeps your place). */
    insertBlock(md) {
      const { $from } = editor.state.selection;
      const depth = Math.max(1, $from.depth > 0 ? 1 : 0);
      const pos = $from.depth ? $from.after(depth) : editor.state.doc.content.size;
      editor.chain().insertContentAt(pos, md.trim(), { contentType: 'markdown' }).run();
      migrateMathStrings(editor);
    },
    /** Insert a diagram (Mermaid code) after the current block, or replace the one at `pos`. */
    setDiagram(code, pos = null) {
      if (pos != null && editor.state.doc.nodeAt(pos)?.type.name === 'diagram') {
        editor.chain().focus().command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, { code });
          return true;
        }).run();
        return;
      }
      api.insertNodeAfterBlock({ type: 'diagram', attrs: { code } });
    },
    /** Insert a picture at `pos`, or after the current block. */
    insertImage(src, pos = null) {
      if (pos != null) editor.chain().focus().insertContentAt(pos, { type: 'image', attrs: { src } }).run();
      else api.insertNodeAfterBlock({ type: 'image', attrs: { src } });
    },
    insertNodeAfterBlock(node) {
      const { $from } = editor.state.selection;
      const empty = $from.parent.isTextblock && !$from.parent.textContent && $from.depth === 1;
      const pos = empty ? $from.before(1) : $from.depth ? $from.after(1) : editor.state.doc.content.size;
      const chain = editor.chain().focus();
      if (empty) chain.deleteRange({ from: $from.before(1), to: $from.after(1) });
      chain.insertContentAt(pos, [node, { type: 'paragraph' }]).run();
    },
    /**
     * Add notes written by the AI. If you are typing near the end of the page they go just above
     * the line you are on, so you can keep typing undisturbed; otherwise at the end.
     */
    insertAiNotes(md) {
      const parsed = editor.markdown.parse(md.trim());
      const content = (parsed?.content || []).filter(Boolean);
      if (!content.length) return;
      const { doc, selection } = editor.state;
      let pos = doc.content.size;
      const $f = selection.$from;
      if (editor.isFocused && $f.depth >= 1 && $f.index(0) >= doc.childCount - 2) pos = $f.before(1);
      // A trailing empty paragraph stays last, so there is always a line to type on below.
      const last = doc.lastChild;
      if (pos === doc.content.size && last?.type.name === 'paragraph' && !last.textContent) pos -= last.nodeSize;
      silent++;
      // Right after an earlier AI block: continue that block rather than starting a new one.
      if (editor.state.doc.resolve(pos).nodeBefore?.type.name === 'aiBlock') editor.chain().insertContentAt(pos - 1, content, { updateSelection: false }).run();
      else editor.chain().insertContentAt(pos, { type: 'aiBlock', content }, { updateSelection: false }).run();
      migrateMathStrings(editor);
      silent--;
      mdCache = null;
      onChange?.();
    },
    /** Add Markdown at the very end of the note. */
    appendBlock(md) {
      editor.chain().insertContentAt(editor.state.doc.content.size, md.trim(), { contentType: 'markdown' }).run();
      migrateMathStrings(editor);
      editor.commands.setTextSelection(editor.state.doc.content.size);
      editor.commands.scrollIntoView();
    },
    /** Add or remove a marker such as "⭐ " at the start of the current paragraph or list item. */
    togglePrefix(prefix) {
      const { $from } = editor.state.selection;
      const start = $from.start();
      const text = $from.parent.textContent;
      const markers = ['⭐ ', '❓ ', '📌 '];
      const existing = markers.find((m) => text.startsWith(m));
      const chain = editor.chain().focus();
      if (existing) chain.deleteRange({ from: start, to: start + existing.length });
      if (existing !== prefix) chain.insertContentAt(start, prefix);
      chain.run();
    },
    /** Add text at the end of the current paragraph and put the cursor after it. */
    appendToBlock(text) {
      const { $from } = editor.state.selection;
      const end = $from.end();
      editor.chain().focus().insertContentAt(end, text).setTextSelection(end + text.length).run();
    },
    /** Insert plain text at the cursor. */
    insertText(text) {
      editor.chain().focus().insertContent(text).run();
    },
    /** Find the n-th occurrence of `q` (case-insensitive) and select it. */
    findAndSelect(q, nth = 0) {
      const needle = q.toLowerCase();
      let seen = 0;
      let hit = null;
      editor.state.doc.descendants((node, pos) => {
        if (hit || !node.isText) return !hit;
        const t = node.text.toLowerCase();
        let i = t.indexOf(needle);
        while (i >= 0 && !hit) {
          if (seen++ === nth) hit = { from: pos + i, to: pos + i + q.length };
          i = t.indexOf(needle, i + 1);
        }
        return true;
      });
      if (!hit) return false;
      editor.chain().focus().setTextSelection(hit).scrollIntoView().run();
      return true;
    },
    /** Remove the characters just before the cursor (used by the "/" menu). */
    deleteBefore(n) {
      const { from } = editor.state.selection;
      editor.chain().deleteRange({ from: Math.max(0, from - n), to: from }).run();
    },
    coordsAtCursor() {
      return editor.view.coordsAtPos(editor.state.selection.from);
    },
    get scrollTop() {
      return mount.scrollTop;
    },
    set scrollTop(v) {
      mount.scrollTop = v;
    },
    get scrollHeight() {
      return mount.scrollHeight;
    },
    addEventListener: (...a) => mount.addEventListener(...a),
    get dom() {
      return editor.view.dom;
    },
  };
  return api;
}

/** Plain characters instead of HTML entities, so search, flashcards and the AI read "5 > 3" as written. */
function cleanMarkdown(md) {
  return md
    .replace(/&gt;/g, '>')
    .replace(/&lt;(?![a-z/!])/gi, '<')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/^(&nbsp;|\u00a0)\s*$/gm, '')
    .replace(/\\\[(\d{1,2}:\d{2}(?::\d{2})?)\\\]/g, '[$1]') // timestamps are text, not links
    // Other text in brackets too, unless it could turn into a link or a checkbox.
    .replace(/\\\[([^\]\n]{2,}?)\\\](?![(\[:])/g, '[$1]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
