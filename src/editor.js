// Smart behaviours for the note textarea: list continuation, indenting, markers, symbols.
// Edits go through execCommand('insertText') so Ctrl+Z keeps working.

const SYMBOLS = [
  ['->', '→'],
  ['<-', '←'],
  ['=>', '⇒'],
  ['<=>', '⇔'],
  ['!=', '≠'],
  ['>=', '≥'],
  ['<=', '≤'],
  ['+-', '±'],
  ['~=', '≈'],
  ['...', '…'],
];

export const MARKERS = { star: '⭐ ', confused: '❓ ', pin: '📌 ' };

export function createEditor(ta, { getSettings, getTimestamp, onChange }) {
  const insert = (text, start = ta.selectionStart, end = ta.selectionEnd) => {
    ta.focus();
    ta.setSelectionRange(start, end);
    const ok = text ? document.execCommand('insertText', false, text) : start === end || document.execCommand('delete');
    if (!ok) {
      ta.setRangeText(text, start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Browsers differ on where the caret lands (e.g. before a trailing newline); pin it.
    ta.setSelectionRange(start + text.length, start + text.length);
  };

  const lineBounds = (pos = ta.selectionStart) => {
    const v = ta.value;
    const start = v.lastIndexOf('\n', pos - 1) + 1;
    let end = v.indexOf('\n', pos);
    if (end === -1) end = v.length;
    return { start, end, text: v.slice(start, end) };
  };

  const selectedLines = () => {
    const v = ta.value;
    const start = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    let end = v.indexOf('\n', ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === '\n' ? 1 : 0));
    if (end === -1) end = v.length;
    return { start, end, text: v.slice(start, end) };
  };

  const LIST_RE = /^(\s*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

  function onEnter(e) {
    const { start, text } = lineBounds();
    const caretInLine = ta.selectionStart - start;
    const m = LIST_RE.exec(text);
    const indent = m[1] || '';
    let bullet = m[2] || '';
    const s = getSettings();
    if (!bullet) {
      if (s.autoTimestamp && !indent && text.trim()) {
        e.preventDefault();
        insert('\n' + getTimestamp() + ' ');
        return true;
      }
      if (indent) {
        e.preventDefault();
        insert('\n' + indent);
        return true;
      }
      return false;
    }
    e.preventDefault();
    const rest = text.slice(indent.length + bullet.length);
    if (!rest.trim() && caretInLine >= text.length) {
      // Empty list item: end the list (or outdent one level).
      if (indent.length) insert(indent.slice(0, Math.max(0, indent.length - 2)) + bullet, start, start + text.length);
      else insert('', start, start + text.length);
      return true;
    }
    const num = /^(\d+)([.)])/.exec(bullet);
    if (num) bullet = bullet.replace(/^\d+/, String(Number(num[1]) + 1));
    bullet = bullet.replace(/\[[xX]\]/, '[ ]');
    insert('\n' + indent + bullet);
    return true;
  }

  function indentLines(out) {
    const { start, end, text } = selectedLines();
    const lines = text.split('\n');
    const changed = lines.map((l) => (out ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l)).join('\n');
    if (changed === text) return;
    const selStart = ta.selectionStart;
    const delta = out ? -(lines[0].length - lines[0].replace(/^( {1,2}|\t)/, '').length) : 2;
    insert(changed, start, end);
    if (lines.length === 1) ta.setSelectionRange(Math.max(start, selStart + delta), Math.max(start, selStart + delta));
    else ta.setSelectionRange(start, start + changed.length);
  }

  /** Toggle a marker emoji at the start of the current line (after any bullet). */
  function toggleMarker(marker) {
    const { start, text } = lineBounds();
    const m = LIST_RE.exec(text);
    const prefixLen = (m[1] || '').length + (m[2] || '').length;
    const after = text.slice(prefixLen);
    const caret = ta.selectionStart;
    if (after.startsWith(marker)) {
      insert('', start + prefixLen, start + prefixLen + marker.length);
      ta.setSelectionRange(Math.max(start, caret - marker.length), Math.max(start, caret - marker.length));
    } else {
      const other = Object.values(MARKERS).find((x) => after.startsWith(x));
      insert(marker, start + prefixLen, start + prefixLen + (other ? other.length : 0));
      const shift = marker.length - (other ? other.length : 0);
      ta.setSelectionRange(caret + shift, caret + shift);
    }
  }

  function wrap(before, after = before) {
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = ta.value.slice(s, e);
    insert(before + sel + after, s, e);
    if (!sel) ta.setSelectionRange(s + before.length, s + before.length);
    else ta.setSelectionRange(s + before.length, s + before.length + sel.length);
  }

  function linePrefix(prefix, re) {
    const { start, text } = lineBounds();
    const cleaned = text.replace(re, '');
    const has = text !== cleaned && text.startsWith(prefix);
    const caret = ta.selectionStart;
    insert(has ? cleaned : prefix + cleaned, start, start + text.length);
    const pos = Math.max(start, caret + (has ? cleaned.length - text.length : prefix.length + cleaned.length - text.length));
    ta.setSelectionRange(pos, pos);
  }

  const fmt = {
    h1: () => linePrefix('# ', /^#{1,6}\s+/),
    h2: () => linePrefix('## ', /^#{1,6}\s+/),
    h3: () => linePrefix('### ', /^#{1,6}\s+/),
    bold: () => wrap('**'),
    italic: () => wrap('*'),
    math: () => wrap('$'),
    bullet: () => linePrefix('- ', /^\s*[-*+]\s+(\[[ xX]\]\s+)?/),
    todo: () => linePrefix('- [ ] ', /^\s*[-*+]\s+(\[[ xX]\]\s+)?/),
    time: () => insert(getTimestamp() + ' '),
    star: () => toggleMarker(MARKERS.star),
    confused: () => toggleMarker(MARKERS.confused),
    'todo-pin': () => toggleMarker(MARKERS.pin),
    def: () => {
      const { end, text } = lineBounds();
      if (text.includes('::')) return;
      insert(text.trim() ? ' :: ' : 'term :: definition', end, end);
    },
  };

  ta.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey && !e.isComposing) {
      if (onEnter(e)) return;
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      indentLines(e.shiftKey);
      return;
    }
    if (mod && !e.shiftKey && !e.altKey) {
      if (e.key === 'b') { e.preventDefault(); fmt.bold(); }
      else if (e.key === 'i') { e.preventDefault(); fmt.italic(); }
      else if (e.key === 'm') { e.preventDefault(); fmt.math(); }
      else if (e.key === ';') { e.preventDefault(); fmt.time(); }
    }
    if (mod && e.altKey && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
      e.preventDefault();
      fmt['h' + e.code.slice(-1)]();
    }
    if (e.altKey && !mod) {
      const map = { KeyI: 'star', KeyQ: 'confused', KeyA: 'todo-pin', KeyD: 'def' };
      if (map[e.code]) {
        e.preventDefault();
        fmt[map[e.code]]();
      }
    }
  });

  ta.addEventListener('input', (e) => {
    // Typing "- " (or "1. ") on a line that already got an automatic bullet: keep just yours, not "- - ".
    if (e.inputType === 'insertText' && e.data === ' ') {
      const pos = ta.selectionStart;
      const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      const m = /^(\s*)(?:[-*+]|\d+[.)]) ([-*+]|\d+[.)]) $/.exec(ta.value.slice(lineStart, pos));
      if (m) {
        insert(`${m[1]}${m[2]} `, lineStart, pos);
        onChange?.();
        return;
      }
    }
    if (getSettings().smartSymbols && e.inputType === 'insertText' && e.data && ' '.includes(e.data)) {
      const pos = ta.selectionStart;
      const before = ta.value.slice(Math.max(0, pos - 5), pos - 1);
      // Skip inside inline code or math.
      const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      const line = ta.value.slice(lineStart, pos);
      const inCode = (line.match(/`/g) || []).length % 2 === 1 || (line.match(/\$/g) || []).length % 2 === 1;
      if (!inCode) {
        for (const [from, to] of [...SYMBOLS].sort((a, b) => b[0].length - a[0].length)) {
          if (before.endsWith(from)) {
            insert(to + ' ', pos - 1 - from.length, pos);
            break;
          }
        }
      }
    }
    onChange?.();
  });

  return {
    fmt,
    insert,
    lineBounds,
    selection: () => ta.value.slice(ta.selectionStart, ta.selectionEnd),
    currentLine: () => lineBounds().text,
    /** Append a block at the end of the current paragraph (keeps the caret where the student is writing). */
    insertBlock(text) {
      const v = ta.value;
      let pos = ta.selectionEnd;
      const nextBreak = v.indexOf('\n', pos);
      pos = nextBreak === -1 ? v.length : nextBreak;
      const pre = v.slice(0, pos).endsWith('\n') || pos === 0 ? '' : '\n';
      insert(`${pre}\n${text.trim()}\n`, pos, pos);
    },
  };
}
