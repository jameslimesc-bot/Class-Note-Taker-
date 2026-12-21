// The approval card the assistant shows before it changes anything, and the hub tools wired to it.
import { HUB_TOOLS, HUB_TOOL_NAMES, TOOL_STATUS, hubTools, hubContextLine } from './tools.js';
import { esc, icon } from './ui.js';
import { canvasOn } from './canvas.js';
import { gmailOn } from './gmail.js';

export { TOOL_STATUS };

/**
 * Hub tools for one assistant turn. `place(card)` puts an approval card in the chat. The cards are kept
 * in `cards` so the caller can move them into the finished answer.
 */
export function hubForChat({ place, signal }) {
  const cards = [];
  const confirm = ({ summary, items }) =>
    new Promise((resolve) => {
      const card = document.createElement('div');
      card.className = 'ai-confirm';
      card.innerHTML = `<div class="ac-head">${icon('calendar', 14)} ${esc(summary || 'Proposed changes')}</div>
        <div class="ac-list">${items
          .map(
            (x, i) => `<label class="ac-item"><input type="checkbox" checked data-i="${i}" /><span><b>${esc(x.label)}</b><small>${esc(x.when)}${x.sub ? ` · ${esc(x.sub)}` : ''}</small>${x.reason ? `<small class="ac-why">${esc(x.reason)}</small>` : ''}</span></label>`,
          )
          .join('')}</div>
        <div class="ac-foot"><button type="button" class="primary" data-ok>${icon('check', 14)} ${items.length > 1 ? 'Approve selected' : 'Approve'}</button><button type="button" data-no>Not now</button></div>`;
      cards.push(card);
      place(card);
      let settled = false;
      const finish = (idx, text) => {
        if (settled) return;
        settled = true;
        card.classList.add('decided');
        card.innerHTML = `<div class="ac-head">${icon(idx.length ? 'check' : 'x', 14)} ${esc(text)}</div>`;
        resolve(idx);
      };
      const boxes = [...card.querySelectorAll('input[data-i]')];
      const ok = card.querySelector('[data-ok]');
      card.addEventListener('change', () => (ok.disabled = !boxes.some((b) => b.checked)));
      ok.onclick = () => {
        const idx = boxes.filter((b) => b.checked).map((b) => Number(b.dataset.i));
        finish(idx, `${summary ? `${summary}: ` : ''}${idx.length} of ${items.length} done`);
      };
      card.querySelector('[data-no]').onclick = () => finish([], `${summary ? `${summary}: ` : ''}not changed`);
      signal?.addEventListener('abort', () => finish([], 'Stopped: nothing changed'));
      ok.focus({ preventScroll: true });
    });
  return { tools: HUB_TOOLS.filter((t) => (t.name !== 'get_canvas' || canvasOn()) && (!/_email$/.test(t.name) || gmailOn())), names: HUB_TOOL_NAMES, context: hubContextLine(), run: hubTools({ confirm }).run, cards };
}

/** The status line text for a tool the assistant is using. */
export const toolStatus = (status) => (status?.startsWith('tool:') ? TOOL_STATUS[status.slice(5)] || 'Working…' : '');
