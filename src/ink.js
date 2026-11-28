// Freehand drawing for a lecture: pen, highlighter, eraser, pasted images (annotate slides),
// paper backgrounds, undo/redo, stylus pressure and pen-only palm rejection.
//
// The drawing is stored as vectors in logical units (page width = 1000), so it stays sharp at any size:
//   { v: 1, height, bg, items: [ {t:'s', tool:'pen'|'hl', c, w, pts:[x,y,p, x,y,p, …]}, {t:'img', id, x,y,w,h, src} ] }

export const PAGE_W = 1000;
const PAGE_STEP = 1300; // the page grows by this much when you draw near the bottom
const HANDLE = 18; // image resize handle size (logical units)

export const emptyInk = () => ({ v: 1, height: PAGE_STEP, bg: 'lined', items: [] });
export const hasInk = (ink) => !!ink?.items?.length;

export class InkCanvas {
  constructor(scroller, { onChange, getPenOnly }) {
    this.scroller = scroller; // scrollable element holding the page
    this.onChange = onChange;
    this.getPenOnly = getPenOnly;
    this.page = document.createElement('div');
    this.page.className = 'ink-page';
    this.base = document.createElement('canvas');
    this.live = document.createElement('canvas');
    this.live.className = 'ink-live';
    this.page.append(this.base, this.live);
    scroller.appendChild(this.page);
    this.tool = 'pen';
    this.color = '#1b1d24';
    this.width = 3;
    this.data = emptyInk();
    this.undoStack = [];
    this.redoStack = [];
    this.selected = null; // selected image (move tool)
    this.imgCache = new Map();
    this.cur = null;
    this._bind();
    new ResizeObserver(() => this.layout()).observe(scroller);
  }

  load(data) {
    this.data = data && data.items ? data : emptyInk();
    this.data.height ||= PAGE_STEP;
    this.undoStack = [];
    this.redoStack = [];
    this.selected = null;
    this.layout();
  }

  // ---------- layout & rendering ----------

  get scale() {
    return this.cssW / PAGE_W;
  }

  layout() {
    const w = Math.max(200, this.scroller.clientWidth - 2);
    if (!this.scroller.clientWidth) return; // hidden
    this.cssW = w;
    const cssH = Math.round(this.data.height * this.scale);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [this.base, this.live]) {
      c.style.width = `${w}px`;
      c.style.height = `${cssH}px`;
      c.width = Math.round(w * dpr);
      c.height = Math.round(cssH * dpr);
    }
    this.page.style.height = `${cssH}px`;
    this.dpr = dpr;
    this.redraw();
    this.applyTouchMode();
  }

  applyTouchMode() {
    // Pen-only: fingers scroll the page instead of drawing.
    this.live.style.touchAction = this.getPenOnly?.() ? 'pan-y' : 'none';
  }

  ctx(c) {
    const ctx = c.getContext('2d');
    const k = this.dpr * this.scale;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    return ctx;
  }

  redraw() {
    if (!this.cssW) return;
    const ctx = this.ctx(this.base);
    ctx.clearRect(0, 0, PAGE_W, this.data.height);
    drawBackground(ctx, this.data.bg, this.data.height, getComputedStyle(this.page).getPropertyValue('--ink-line').trim() || '#d8dbe6');
    for (const it of this.data.items) this.drawItem(ctx, it);
    this.drawLive();
  }

  drawItem(ctx, it) {
    if (it.t === 's') drawStroke(ctx, it);
    else if (it.t === 'img') {
      const img = this.image(it);
      if (img.complete && img.naturalWidth) ctx.drawImage(img, it.x, it.y, it.w, it.h);
    }
  }

  image(it) {
    let img = this.imgCache.get(it.src);
    if (!img) {
      img = new Image();
      img.onload = () => this.redraw();
      img.src = it.src;
      this.imgCache.set(it.src, img);
    }
    return img;
  }

  drawLive() {
    const ctx = this.ctx(this.live);
    ctx.clearRect(0, 0, PAGE_W, this.data.height);
    if (this.cur?.item?.t === 's') drawStroke(ctx, this.cur.item);
    if (this.tool === 'eraser' && this.cur?.eraserAt) {
      const [x, y] = this.cur.eraserAt;
      ctx.beginPath();
      ctx.arc(x, y, this.eraseRadius(), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(120,120,140,.7)';
      ctx.lineWidth = 1 / this.scale;
      ctx.stroke();
    }
    if (this.selected && this.data.items.includes(this.selected)) {
      const s = this.selected;
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth = 2 / this.scale;
      ctx.setLineDash([6 / this.scale, 4 / this.scale]);
      ctx.strokeRect(s.x, s.y, s.w, s.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#4f46e5';
      ctx.fillRect(s.x + s.w - HANDLE / 2, s.y + s.h - HANDLE / 2, HANDLE, HANDLE);
    }
  }

  // ---------- input ----------

  point(e) {
    const r = this.live.getBoundingClientRect();
    const k = this.scale;
    const p = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k, p];
  }

  eraseRadius() {
    return Math.max(10, this.width * 4);
  }

  _bind() {
    const el = this.live;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.getPenOnly?.() && e.pointerType === 'touch') return; // let the finger scroll
      if (this.cur) return; // already drawing with another pointer (e.g. palm)
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const pt = this.point(e);
      // The barrel button or an eraser-end on a stylus erases.
      const tool = e.pointerType === 'pen' && (e.buttons & 32 || e.button === 5) ? 'eraser' : this.tool;
      this.cur = { id: e.pointerId, tool };
      if (tool === 'pen' || tool === 'hl') {
        this.cur.item = { t: 's', tool, c: this.color, w: tool === 'hl' ? Math.max(14, this.width * 5) : this.width, pts: [pt[0], pt[1], pt[2]] };
        this.drawLive();
      } else if (tool === 'eraser') {
        this.cur.erased = [];
        this.eraseAt(pt);
      } else if (tool === 'move') {
        const hit = this.hitImage(pt);
        this.selected = hit;
        if (hit) {
          const onHandle = pt[0] > hit.x + hit.w - HANDLE && pt[1] > hit.y + hit.h - HANDLE;
          this.cur.drag = { item: hit, mode: onHandle ? 'resize' : 'move', start: pt, orig: { x: hit.x, y: hit.y, w: hit.w, h: hit.h } };
        }
        this.drawLive();
        this.onSelect?.(this.selected);
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.cur || e.pointerId !== this.cur.id) return;
      e.preventDefault();
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      if (this.cur.item) {
        for (const ev of events.length ? events : [e]) {
          const pt = this.point(ev);
          const pts = this.cur.item.pts;
          const dx = pt[0] - pts[pts.length - 3];
          const dy = pt[1] - pts[pts.length - 2];
          if (dx * dx + dy * dy < 0.25) continue;
          pts.push(pt[0], pt[1], pt[2]);
        }
        this.drawLive();
      } else if (this.cur.tool === 'eraser') {
        for (const ev of events.length ? events : [e]) this.eraseAt(this.point(ev));
      } else if (this.cur.drag) {
        const pt = this.point(e);
        const d = this.cur.drag;
        const dx = pt[0] - d.start[0];
        const dy = pt[1] - d.start[1];
        if (d.mode === 'move') {
          d.item.x = d.orig.x + dx;
          d.item.y = Math.max(0, d.orig.y + dy);
        } else {
          const w = Math.max(60, d.orig.w + dx);
          d.item.w = w;
          d.item.h = (d.orig.h / d.orig.w) * w;
        }
        this.redraw();
      }
    });
    const end = (e) => {
      if (!this.cur || e.pointerId !== this.cur.id) return;
      const c = this.cur;
      this.cur = null;
      if (c.item) {
        if (c.item.pts.length === 3) c.item.pts.push(c.item.pts[0] + 0.3, c.item.pts[1] + 0.3, c.item.pts[2]); // a dot
        this.data.items.push(c.item);
        this.drawItem(this.ctx(this.base), c.item);
        this.push({ op: 'add', items: [c.item] });
        this.growIfNeeded(c.item);
      } else if (c.erased?.length) {
        this.push({ op: 'del', items: c.erased });
      } else if (c.drag) {
        const it = c.drag.item;
        const o = c.drag.orig;
        if (it.x !== o.x || it.y !== o.y || it.w !== o.w) {
          this.push({ op: 'xform', item: it, from: o, to: { x: it.x, y: it.y, w: it.w, h: it.h } });
          this.growIfNeeded(it);
        }
      }
      this.drawLive();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => {
      if (!this.cur && this.tool === 'eraser') this.drawLive();
    });
  }

  eraseAt(pt) {
    const r = this.eraseRadius();
    const r2 = r * r;
    let hit = false;
    for (let i = this.data.items.length - 1; i >= 0; i--) {
      const it = this.data.items[i];
      if (it.t !== 's') continue;
      const p = it.pts;
      const pad = it.w / 2;
      for (let j = 0; j < p.length; j += 3) {
        const dx = p[j] - pt[0];
        const dy = p[j + 1] - pt[1];
        if (dx * dx + dy * dy <= r2 + pad * pad) {
          this.cur.erased.push({ item: it, index: i });
          this.data.items.splice(i, 1);
          hit = true;
          break;
        }
      }
    }
    this.cur.eraserAt = pt;
    if (hit) this.redraw();
    else this.drawLive();
  }

  hitImage(pt) {
    for (let i = this.data.items.length - 1; i >= 0; i--) {
      const it = this.data.items[i];
      if (it.t === 'img' && pt[0] >= it.x && pt[0] <= it.x + it.w + HANDLE / 2 && pt[1] >= it.y && pt[1] <= it.y + it.h + HANDLE / 2) return it;
    }
    return null;
  }

  growIfNeeded(item) {
    let maxY = 0;
    if (item.t === 's') for (let j = 1; j < item.pts.length; j += 3) maxY = Math.max(maxY, item.pts[j]);
    else maxY = item.y + item.h;
    if (maxY > this.data.height - 300) {
      this.data.height = Math.ceil((maxY + PAGE_STEP) / PAGE_STEP) * PAGE_STEP;
      this.layout();
    }
  }

  // ---------- history ----------

  push(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.changed();
  }

  changed() {
    this.onChange?.(this.data);
  }

  undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    this.apply(e, true);
    this.redoStack.push(e);
    this.changed();
  }

  redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    this.apply(e, false);
    this.undoStack.push(e);
    this.changed();
  }

  apply(e, reverse) {
    const items = this.data.items;
    if (e.op === 'add') {
      if (reverse) for (const it of e.items) items.splice(items.lastIndexOf(it), 1);
      else items.push(...e.items);
    } else if (e.op === 'del') {
      if (reverse) [...e.items].reverse().forEach(({ item, index }) => items.splice(Math.min(index, items.length), 0, item));
      else for (const { item } of e.items) items.splice(items.indexOf(item), 1);
    } else if (e.op === 'clear') {
      this.data.items = reverse ? [...e.items] : [];
    } else if (e.op === 'xform') {
      Object.assign(e.item, reverse ? e.from : e.to);
    } else if (e.op === 'bg') {
      this.data.bg = reverse ? e.from : e.to;
    }
    this.selected = null;
    this.redraw();
  }

  // ---------- actions ----------

  setTool(tool) {
    this.tool = tool;
    if (tool !== 'move') this.selected = null;
    this.live.dataset.tool = tool;
    this.drawLive();
  }

  setBackground(bg) {
    if (bg === this.data.bg) return;
    this.push({ op: 'bg', from: this.data.bg, to: bg });
    this.data.bg = bg;
    this.redraw();
  }

  clear() {
    if (!this.data.items.length) return;
    this.push({ op: 'clear', items: [...this.data.items] });
    this.data.items = [];
    this.selected = null;
    this.redraw();
  }

  deleteSelected() {
    const it = this.selected;
    if (!it) return false;
    const index = this.data.items.indexOf(it);
    if (index < 0) return false;
    this.data.items.splice(index, 1);
    this.selected = null;
    this.push({ op: 'del', items: [{ item: it, index }] });
    this.redraw();
    return true;
  }

  /** Place an image (data URL) at the top of the visible area, fitted to the page width. */
  async addImage(src) {
    const img = await loadImage(src);
    const w = Math.min(PAGE_W - 80, img.naturalWidth);
    const h = (img.naturalHeight / img.naturalWidth) * w;
    const y = Math.max(20, this.scroller.scrollTop / this.scale + 20);
    const item = { t: 'img', x: (PAGE_W - w) / 2, y, w, h, src };
    this.imgCache.set(src, img);
    this.data.items.unshift(item); // images sit under the ink
    this.push({ op: 'add', items: [item] });
    this.growIfNeeded(item);
    this.redraw();
    return item;
  }

  /** Bounding box of everything drawn, in logical units. */
  bounds() {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const it of this.data.items) {
      if (it.t === 's') {
        for (let j = 1; j < it.pts.length; j += 3) {
          minY = Math.min(minY, it.pts[j] - it.w);
          maxY = Math.max(maxY, it.pts[j] + it.w);
        }
      } else {
        minY = Math.min(minY, it.y);
        maxY = Math.max(maxY, it.y + it.h);
      }
    }
    if (!isFinite(minY)) return null;
    return { y: Math.max(0, minY - 20), h: Math.min(this.data.height, maxY + 20) - Math.max(0, minY - 20) };
  }

  /**
   * Render the drawing to an image (white background, content area only).
   * maxSide limits the longest edge (Claude works best with images up to ~1500-2000px).
   */
  async exportImage({ type = 'image/jpeg', quality = 0.85, maxSide = 1800, background = true } = {}) {
    const b = this.bounds();
    if (!b) return null;
    await Promise.all(this.data.items.filter((i) => i.t === 'img').map((i) => loadImage(i.src).catch(() => null)));
    const k = Math.min(maxSide / PAGE_W, maxSide / b.h, 2);
    const c = document.createElement('canvas');
    c.width = Math.round(PAGE_W * k);
    c.height = Math.round(b.h * k);
    const ctx = c.getContext('2d');
    ctx.setTransform(k, 0, 0, k, 0, -b.y * k);
    if (background) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, b.y, PAGE_W, b.h);
      drawBackground(ctx, this.data.bg, this.data.height, '#dfe2ea');
    }
    for (const it of this.data.items) {
      if (it.t === 'img') ctx.drawImage(this.imgCache.get(it.src) || (await loadImage(it.src)), it.x, it.y, it.w, it.h);
      else drawStroke(ctx, it, { forceDark: true });
    }
    return c.toDataURL(type, quality);
  }
}

// ---------- drawing helpers ----------

function drawBackground(ctx, bg, height, color) {
  if (!bg || bg === 'blank') return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  const gap = 34;
  if (bg === 'lined') {
    ctx.beginPath();
    for (let y = gap * 2; y < height; y += gap) {
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_W, y);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(217,45,79,.35)';
    ctx.beginPath();
    ctx.moveTo(70, 0);
    ctx.lineTo(70, height);
    ctx.stroke();
  } else if (bg === 'grid') {
    ctx.beginPath();
    for (let y = gap; y < height; y += gap) {
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_W, y);
    }
    for (let x = gap; x < PAGE_W; x += gap) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();
  } else if (bg === 'dots') {
    for (let y = gap; y < height; y += gap) for (let x = gap; x < PAGE_W; x += gap) ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
  }
  ctx.restore();
}

// Ink colors that are near-black/near-white swap in dark mode so they stay readable.
function inkColor(c, forceDark) {
  if (forceDark) return c === '#f3f4f8' ? '#1b1d24' : c;
  const dark = document.documentElement.dataset.theme === 'dark';
  if (dark && c === '#1b1d24') return '#f3f4f8';
  if (!dark && c === '#f3f4f8') return '#1b1d24';
  return c;
}

function drawStroke(ctx, s, { forceDark = false } = {}) {
  const p = s.pts;
  if (p.length < 6) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = inkColor(s.c, forceDark);
  if (s.tool === 'hl') {
    // Highlighter: one translucent path so overlaps within a stroke don't darken.
    ctx.globalAlpha = 0.32;
    ctx.lineCap = 'square';
    ctx.lineWidth = s.w;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 3; i < p.length - 3; i += 3) ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 3]) / 2, (p[i + 1] + p[i + 4]) / 2);
    ctx.lineTo(p[p.length - 3], p[p.length - 2]);
    ctx.stroke();
  } else {
    // Pen: smooth curve through midpoints, width follows stylus pressure.
    let px = p[0];
    let py = p[1];
    for (let i = 3; i < p.length; i += 3) {
      const mx = i + 3 < p.length ? (p[i] + p[i + 3]) / 2 : p[i];
      const my = i + 3 < p.length ? (p[i + 1] + p[i + 4]) / 2 : p[i + 1];
      ctx.lineWidth = s.w * (0.45 + p[i + 2] * 1.1);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(p[i], p[i + 1], mx, my);
      ctx.stroke();
      px = mx;
      py = my;
    }
  }
  ctx.restore();
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });
}

/** Downscale an image file/blob to a JPEG data URL (keeps notes small). */
export async function fileToDataUrl(file, maxSide = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
