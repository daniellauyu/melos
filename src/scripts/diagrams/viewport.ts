import { copyText } from './loaders';

export type RenderKind = 'mermaid' | 'flow' | 'plantuml' | 'markmap' | 'img';

export interface DiagramViewHandle {
  zoomed: boolean;
  fit: () => void;
  zoomBy: (factor: number) => void;
  scale: () => number;
}

export interface DiagramItem {
  kind: RenderKind;
  box: HTMLDivElement;
  canvas: HTMLDivElement;
  src: string | null;
  pre?: HTMLPreElement | null;
  view?: DiagramViewHandle;
  tools?: HTMLDivElement;
  pct?: HTMLButtonElement;
  srcBox?: HTMLDivElement;
  copyBtn?: HTMLButtonElement;
  data?: unknown;
}

interface Size {
  w: number;
  h: number;
}

const PAD = 16;
const allItems: DiagramItem[] = [];
let activeFullscreen: { close: () => void; repaint: () => void } | null = null;
let stylesInjected = false;

const ICON = {
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M20 20l-4-4"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M11 8v6M20 20l-4-4"/></svg>',
  fit: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 12h6M12 9v6"/></svg>',
  screen: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  code: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg>',
  chart: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 15l3-4 3 3 4-6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
};

export function inlineCap(): number {
  return Math.max(240, Math.min(window.innerHeight * 0.7, 720));
}

export function getAllDiagramItems(): readonly DiagramItem[] {
  return allItems;
}

export function repaintActiveFullscreen(): void {
  activeFullscreen?.repaint();
}

export function ensureDiagramStyles(): void {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'melos-diagram-styles';
  style.textContent = [
    '.melos-diagram{position:relative;margin:1.1em 0;border:1px solid var(--melos-line,var(--border,#d8dee9));border-radius:var(--melos-radius,10px);background:var(--melos-surface,var(--surface,var(--bg,#fff)));padding:0!important;overflow:hidden}',
    '.melos-view{position:relative;overflow:hidden;touch-action:pan-y}',
    '.melos-view.pan{cursor:grab;touch-action:none}.melos-view.drag{cursor:grabbing}',
    '.melos-content{position:absolute;left:0;top:0;transform-origin:0 0}',
    '.melos-content>svg,.melos-content>img{display:block;max-width:none!important;margin:0!important}',
    '.melos-tools{position:absolute;top:8px;right:8px;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--melos-line,var(--border,#d8dee9));border-radius:8px;',
    '  background:var(--melos-surface,var(--bg,#fff));box-shadow:0 4px 14px rgba(0,0,0,.12);opacity:0;transform:translateY(-2px);transition:opacity .15s,transform .15s;z-index:2}',
    '.melos-diagram:hover .melos-tools,.melos-tools:focus-within,.melos-diagram.melos-srcmode .melos-tools{opacity:1;transform:none}',
    '@media (hover:none),(max-width:640px){',
    '  .melos-diagram{display:flex;flex-direction:column}',
    '  .melos-tools{order:-1;position:static;opacity:1;transform:none;justify-content:flex-end;flex-wrap:wrap;gap:2px;padding:6px 8px;border:0;border-bottom:1px solid var(--melos-line,var(--border,#d8dee9));border-radius:0;box-shadow:none;background:var(--melos-sub-bg,var(--surface,rgba(127,127,127,.06)))}',
    '  .melos-src pre{padding:14px 16px!important}',
    '}',
    '.melos-tools button,.melos-fs-bar button{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 7px;border:0;border-radius:6px;',
    '  background:none;color:var(--melos-title,var(--fg,#1f2328));font:13px/1 inherit;cursor:pointer;white-space:nowrap}',
    '.melos-tools button:hover,.melos-fs-bar button:hover{background:var(--melos-sub-bg,var(--surface,rgba(127,127,127,.12)))}',
    '.melos-tools button[aria-pressed=true]{background:var(--melos-sub-bg,rgba(127,127,127,.14));color:var(--melos-theme,var(--accent,#fb6c28))}',
    '.melos-tools svg,.melos-fs-bar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
    '.melos-tools .sep,.melos-fs-bar .sep{width:1px;height:18px;background:var(--melos-line,var(--border,#d8dee9));margin:0 3px}',
    '.melos-tools .pct,.melos-fs-bar .pct{min-width:46px;justify-content:center;font-variant-numeric:tabular-nums;color:var(--melos-minor,var(--muted,#6b7280))}',
    '.melos-src{display:none;position:relative}',
    '.melos-diagram.melos-srcmode .melos-src{display:block}.melos-diagram.melos-srcmode .melos-view{display:none}',
    '.melos-src pre{margin:0!important;max-height:70vh;padding:44px 16px 16px!important;border:0!important;border-radius:0!important;overflow:auto;text-align:left}',
    '.melos-fs{position:fixed;inset:0;z-index:2147483000;background:var(--melos-surface,var(--bg,#fff))}',
    '.melos-fs .melos-view{position:absolute;inset:0;cursor:grab;touch-action:none}',
    '.melos-fs-bar{position:absolute;top:12px;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--melos-line,var(--border,#d8dee9));',
    '  border-radius:10px;background:var(--melos-surface,var(--bg,#fff));box-shadow:0 4px 18px rgba(0,0,0,.14);z-index:1}',
    '.melos-fs-l{left:12px}.melos-fs-r{right:12px}',
    '.melos-fs-title{padding:0 8px;color:var(--melos-minor,var(--muted,#6b7280));font-size:13px;max-width:40vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.melos-fs-hint{position:absolute;bottom:14px;left:50%;transform:translateX(-50%);font-size:12px;color:var(--melos-minor,var(--muted,#6b7280));pointer-events:none;white-space:nowrap}',
    '.melos-paper .melos-content{background:#fff;border-radius:6px;padding:16px;box-shadow:0 1px 6px rgba(0,0,0,.18)}',
    '.melos-markmap .melos-view>svg{display:block;width:100%;height:100%}',
    '.melos-diagram-err{margin:-0.4em 0 1em;padding:8px 12px;border-radius:6px;border:1px solid #ef444466;background:#ef444412;color:#dc2626;font-size:13px;line-height:1.5}',
    '.melos-math-display{display:block;margin:1em 0;overflow-x:auto;overflow-y:hidden;text-align:center}',
  ].join('\n');
  document.head.appendChild(style);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function makeBtn(html: string, title: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const b = el('button', '', html);
  b.type = 'button';
  if (title) {
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

function naturalSize(node: SVGSVGElement | HTMLImageElement): Size {
  if (node instanceof HTMLImageElement) {
    return { w: node.naturalWidth || 720, h: node.naturalHeight || 360 };
  }
  const vb = node.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return { w: vb.width, h: vb.height };
  const rawW = node.getAttribute('width') ?? '';
  const rawH = node.getAttribute('height') ?? '';
  const aw = parseFloat(rawW);
  const ah = parseFloat(rawH);
  if (aw > 0 && ah > 0 && !rawW.includes('%')) return { w: aw, h: ah };
  const rect = node.getBoundingClientRect();
  return { w: rect.width || 800, h: rect.height || 600 };
}

function applySize<T extends SVGSVGElement | HTMLImageElement>(node: T, size: Size): T {
  if (!(node instanceof HTMLImageElement)) {
    node.setAttribute('width', String(size.w));
    node.setAttribute('height', String(size.h));
  }
  node.style.width = `${size.w}px`;
  node.style.height = `${size.h}px`;
  node.style.maxWidth = 'none';
  return node;
}

export interface PinchState {
  dist: number;
  midX: number;
  midY: number;
  scale: number;
  x: number;
  y: number;
}

export function computePinchTransform(
  start: PinchState,
  currentDist: number,
  currentMidX: number,
  currentMidY: number,
): { s: number; x: number; y: number } {
  if (!(start.dist > 0) || !(currentDist > 0)) {
    return { s: start.scale, x: start.x, y: start.y };
  }
  const ns = Math.max(0.05, Math.min(start.scale * (currentDist / start.dist), 16));
  const ratio = ns / start.scale;
  return {
    s: ns,
    x: currentMidX - (start.midX - start.x) * ratio,
    y: currentMidY - (start.midY - start.y) * ratio,
  };
}

function createView(
  vp: HTMLDivElement,
  content: HTMLDivElement,
  size: Size,
  opts: { full?: boolean; paper?: boolean; onScale?: (scale: number) => void },
): DiagramViewHandle {
  const st = { s: 1, x: 0, y: 0 };
  const paper = opts.paper ? 32 : 0;
  const w = size.w + paper;
  const h = size.h + paper;
  const handle: DiagramViewHandle = {
    zoomed: false,
    fit,
    zoomBy: (k) => zoomAt(k, vp.clientWidth / 2, vp.clientHeight / 2),
    scale: () => st.s,
  };

  function apply() {
    content.style.transform = `translate(${st.x}px,${st.y}px) scale(${st.s})`;
    const big = w * st.s > vp.clientWidth + 1 || h * st.s > vp.clientHeight + 1;
    vp.classList.toggle('pan', big || Boolean(opts.full));
    opts.onScale?.(st.s);
  }

  function clamp() {
    if (opts.full) return;
    const W = vp.clientWidth;
    const H = vp.clientHeight;
    const cw = w * st.s;
    const ch = h * st.s;
    st.x = cw <= W ? (W - cw) / 2 : Math.min(0, Math.max(W - cw, st.x));
    st.y = ch <= H ? (H - ch) / 2 : Math.min(0, Math.max(H - ch, st.y));
  }

  function updateHeight() {
    if (opts.full) return;
    vp.style.height = `${Math.round(Math.max(Math.min(h * st.s + 2 * PAD, inlineCap()), 80))}px`;
  }

  function fit() {
    handle.zoomed = false;
    const W = vp.clientWidth || 720;
    if (opts.full) {
      const H = vp.clientHeight || 600;
      st.s = Math.max(0.05, Math.min((W - 64) / w, (H - 128) / h, 4));
      st.x = (W - w * st.s) / 2;
      st.y = Math.max(64, (H - h * st.s) / 2);
    } else {
      st.s = Math.max(0.05, Math.min((W - 2 * PAD) / w, (inlineCap() - 2 * PAD) / h, 1));
      updateHeight();
      clamp();
    }
    apply();
  }

  function zoomAt(k: number, cx: number, cy: number) {
    const ns = Math.max(0.05, Math.min(st.s * k, 16));
    const ratio = ns / st.s;
    st.x = cx - (cx - st.x) * ratio;
    st.y = cy - (cy - st.y) * ratio;
    st.s = ns;
    handle.zoomed = true;
    updateHeight();
    clamp();
    apply();
  }

  let drag: { x: number; y: number; id: number } | null = null;
  let pinch: PinchState | null = null;

  const endDrag = () => {
    drag = null;
    vp.classList.remove('drag');
  };

  vp.addEventListener('pointerdown', (e) => {
    if (pinch || !e.isPrimary || e.button !== 0 || !vp.classList.contains('pan')) return;
    drag = { x: e.clientX - st.x, y: e.clientY - st.y, id: e.pointerId };
    vp.setPointerCapture(e.pointerId);
    vp.classList.add('drag');
  });
  vp.addEventListener('pointermove', (e) => {
    if (!drag || pinch || e.pointerId !== drag.id) return;
    st.x = e.clientX - drag.x;
    st.y = e.clientY - drag.y;
    clamp();
    apply();
  });
  vp.addEventListener('pointerup', endDrag);
  vp.addEventListener('pointercancel', endDrag);
  vp.addEventListener('dblclick', fit);

  function readPinch(touches: TouchList): { dist: number; midX: number; midY: number } | null {
    if (touches.length !== 2) return null;
    const t1 = touches[0];
    const t2 = touches[1];
    if (!t1 || !t2) return null;
    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    if (dist < 4) return null;
    const r = vp.getBoundingClientRect();
    return {
      dist,
      midX: (t1.clientX + t2.clientX) / 2 - r.left,
      midY: (t1.clientY + t2.clientY) / 2 - r.top,
    };
  }

  vp.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 2) return;
      const metrics = readPinch(e.touches);
      if (!metrics) return;
      e.preventDefault();
      endDrag();
      pinch = { ...metrics, scale: st.s, x: st.x, y: st.y };
    },
    { passive: false },
  );

  vp.addEventListener(
    'touchmove',
    (e) => {
      if (!pinch || e.touches.length !== 2) return;
      const metrics = readPinch(e.touches);
      if (!metrics) return;
      e.preventDefault();
      const next = computePinchTransform(pinch, metrics.dist, metrics.midX, metrics.midY);
      st.s = next.s;
      st.x = next.x;
      st.y = next.y;
      handle.zoomed = true;
      updateHeight();
      clamp();
      apply();
    },
    { passive: false },
  );

  const endPinch = (e: TouchEvent) => {
    if (e.touches.length < 2) pinch = null;
  };
  vp.addEventListener('touchend', endPinch);
  vp.addEventListener('touchcancel', endPinch);

  if (opts.full) {
    vp.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = vp.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
  }

  return handle;
}

export function registerDiagramItem(kind: RenderKind, box: HTMLDivElement, src: string | null): DiagramItem {
  const vp = el('div', 'melos-view');
  box.appendChild(vp);
  const it: DiagramItem = { kind, box, canvas: vp, src };
  allItems.push(it);
  return it;
}

export function takeDiagramBlocks(kind: 'mermaid' | 'flow' | 'plantuml'): DiagramItem[] {
  const out: DiagramItem[] = [];
  document.querySelectorAll<HTMLPreElement>(`pre[data-melos-diagram="${kind}"]`).forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code || !pre.parentNode) return;
    const box = el('div', `melos-diagram melos-${kind}`);
    pre.parentNode.insertBefore(box, pre);
    pre.hidden = true;
    const it = registerDiagramItem(kind, box, code.textContent ?? '');
    it.pre = pre;
    out.push(it);
  });
  return out;
}

export function failDiagram(it: DiagramItem, err: unknown): void {
  if (!it.pre || !it.pre.parentNode) return;
  it.box.remove();
  it.pre.hidden = false;
  const notice = el('div', 'melos-diagram-err');
  const message = err instanceof Error ? err.message : String(err);
  notice.textContent = `图表未能渲染：${message}`;
  it.pre.parentNode.insertBefore(notice, it.pre.nextSibling);
  it.pre = null;
}

export function failAllDiagrams(list: DiagramItem[], err: unknown): void {
  list.forEach((it) => failDiagram(it, err));
}

export function updateScaleLabel(it: DiagramItem, s: number): void {
  if (it.pct) it.pct.textContent = `${Math.round(s * 100)}%`;
}

function getGraphicNode(it: DiagramItem): SVGSVGElement | HTMLImageElement | null {
  return it.kind === 'img' ? it.canvas.querySelector('img') : it.canvas.querySelector('svg');
}

function buildFileName(it: DiagramItem, ext: string): string {
  const slug = decodeURIComponent(window.location.pathname.split('/').pop() || 'diagram').replace(/\.html$/iu, '');
  return `${slug || 'diagram'}-${allItems.indexOf(it) + 1}${ext}`;
}

export function downloadDiagram(it: DiagramItem): void {
  const node = getGraphicNode(it);
  if (!node) return;
  const a = el('a');
  if (node instanceof HTMLImageElement) {
    a.href = node.currentSrc || node.src;
    a.download = decodeURIComponent((a.href.split('/').pop() ?? '').split('?')[0] ?? '') || buildFileName(it, '.svg');
  } else {
    const clone = applySize(node.cloneNode(true) as SVGSVGElement, naturalSize(node));
    clone.style.transform = '';
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    a.href = URL.createObjectURL(blob);
    a.download = buildFileName(it, '.svg');
  }
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    if (a.href.startsWith('blob:')) URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

function toggleSourceMode(it: DiagramItem, tog: HTMLButtonElement): void {
  if (it.src === null || !it.tools) return;
  const on = !it.box.classList.contains('melos-srcmode');
  if (on && !it.srcBox) {
    it.srcBox = el('div', 'melos-src');
    const pre = el('pre');
    const code = el('code');
    code.textContent = it.src.replace(/\n+$/u, '');
    pre.appendChild(code);
    it.srcBox.appendChild(pre);
    it.box.insertBefore(it.srcBox, it.tools);
  }
  it.box.classList.toggle('melos-srcmode', on);
  tog.innerHTML = on ? `${ICON.chart}图表` : `${ICON.code}源码`;
  tog.title = on ? '切换到图表' : '切换到源码';
  tog.setAttribute('aria-pressed', on ? 'true' : 'false');
  it.tools.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    if (b !== tog) b.hidden = on;
  });
  it.tools.querySelectorAll<HTMLElement>('.sep').forEach((s) => {
    s.hidden = on;
  });
  if (on) {
    if (!it.copyBtn) {
      const sourceText = it.src.replace(/\n+$/u, '');
      it.copyBtn = makeBtn(`${ICON.copy}复制`, '复制源码', () => {
        copyText(sourceText).then(
          () => {
            if (!it.copyBtn) return;
            it.copyBtn.innerHTML = `${ICON.copy}已复制`;
            setTimeout(() => {
              if (it.copyBtn) it.copyBtn.innerHTML = `${ICON.copy}复制`;
            }, 1400);
          },
          () => {
            if (it.copyBtn) it.copyBtn.innerHTML = `${ICON.copy}复制失败`;
          },
        );
      });
    }
    it.tools.insertBefore(it.copyBtn, tog);
    it.copyBtn.hidden = false;
  } else if (it.copyBtn) {
    it.copyBtn.remove();
  }
}

export function attachTools(it: DiagramItem): void {
  if (it.tools) {
    if (it.view) updateScaleLabel(it, it.view.scale());
    return;
  }
  const bar = el('div', 'melos-tools');
  bar.appendChild(makeBtn(`${ICON.full}全屏`, '全屏查看（滚轮缩放、拖动、Esc 退出）', () => openFullscreen(it)));
  bar.appendChild(makeBtn(ICON.down, it.kind === 'img' ? '下载图片' : '下载 SVG', () => downloadDiagram(it)));
  bar.appendChild(el('span', 'sep'));
  bar.appendChild(makeBtn(ICON.minus, '缩小', () => it.view?.zoomBy(1 / 1.25)));
  it.pct = makeBtn('100%', '适应宽度（双击图也可重置）', () => it.view?.fit());
  it.pct.classList.add('pct');
  bar.appendChild(it.pct);
  bar.appendChild(makeBtn(ICON.plus, '放大', () => it.view?.zoomBy(1.25)));
  if (it.src !== null) {
    bar.appendChild(el('span', 'sep'));
    const tog = makeBtn(`${ICON.code}源码`, '切换到源码', () => toggleSourceMode(it, tog));
    tog.setAttribute('aria-pressed', 'false');
    bar.appendChild(tog);
  }
  it.box.appendChild(bar);
  it.tools = bar;
  if (it.view) updateScaleLabel(it, it.view.scale());
}

export function mountDiagram(it: DiagramItem): void {
  const old = it.canvas;
  const node = getGraphicNode(it);
  if (!node) return;
  const size = naturalSize(node);
  const content = el('div', 'melos-content');
  content.appendChild(applySize(node, size));
  const vp = el('div', 'melos-view');
  vp.appendChild(content);
  old.replaceWith(vp);
  it.canvas = vp;
  it.box.classList.toggle('melos-paper', it.kind === 'plantuml');
  it.view = createView(vp, content, size, {
    paper: it.kind === 'plantuml',
    onScale: (s) => updateScaleLabel(it, s),
  });
  it.view.fit();
  attachTools(it);
}

function nearestHeading(it: DiagramItem): string {
  for (let n = it.box.previousElementSibling; n; n = n.previousElementSibling) {
    if (/^H[1-6]$/u.test(n.tagName)) return n.textContent?.replace(/#$/u, '').trim() || document.title;
  }
  return document.title;
}

export function openFullscreen(it: DiagramItem): void {
  activeFullscreen?.close();
  const root = document.documentElement;
  const ov = el('div', `melos-fs${it.kind === 'plantuml' ? ' melos-paper' : ''}`);
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', '图表全屏查看');

  const vp = el('div', 'melos-view');
  const left = el('div', 'melos-fs-bar melos-fs-l');
  const right = el('div', 'melos-fs-bar melos-fs-r');
  const title = el('span', 'melos-fs-title');
  title.textContent = nearestHeading(it);

  let view: DiagramViewHandle | null = null;
  const pctBtn = makeBtn('100%', '适应窗口', () => view?.fit());
  pctBtn.classList.add('pct');

  const closeBtn = makeBtn(`${ICON.close}退出`, '退出全屏（Esc）', () => close());
  left.appendChild(closeBtn);
  left.appendChild(title);

  right.appendChild(makeBtn(ICON.minus, '缩小', () => view?.zoomBy(1 / 1.25)));
  right.appendChild(pctBtn);
  right.appendChild(makeBtn(ICON.plus, '放大', () => view?.zoomBy(1.25)));
  right.appendChild(makeBtn(ICON.fit, '适应窗口', () => view?.fit()));
  right.appendChild(el('span', 'sep'));
  right.appendChild(makeBtn(ICON.down, it.kind === 'img' ? '下载图片' : '下载 SVG', () => downloadDiagram(it)));
  if (document.fullscreenEnabled && ov.requestFullscreen) {
    right.appendChild(
      makeBtn(ICON.screen, '浏览器全屏', () => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else void ov.requestFullscreen().catch(() => undefined);
      }),
    );
  }

  ov.appendChild(vp);
  ov.appendChild(left);
  ov.appendChild(right);
  ov.appendChild(el('div', 'melos-fs-hint', '滚轮 / 双指缩放 · 拖动平移 · 双击适应窗口 · Esc 退出'));
  document.body.appendChild(ov);

  const oldOverflow = root.style.overflow;
  root.style.overflow = 'hidden';

  function show() {
    vp.innerHTML = '';
    const src = getGraphicNode(it);
    if (!src) return;
    const size: Size =
      it.kind === 'markmap'
        ? (() => {
            const r = src.getBoundingClientRect();
            return { w: r.width || 800, h: r.height || 500 };
          })()
        : {
            w: parseFloat(src.style.width) || naturalSize(src).w,
            h: parseFloat(src.style.height) || naturalSize(src).h,
          };
    const clone = applySize(src.cloneNode(true) as SVGSVGElement | HTMLImageElement, size);
    const content = el('div', 'melos-content');
    content.appendChild(clone);
    vp.appendChild(content);
    view = createView(vp, content, size, {
      full: true,
      paper: it.kind === 'plantuml',
      onScale: (s) => {
        pctBtn.textContent = `${Math.round(s * 100)}%`;
      },
    });
    view.fit();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !document.fullscreenElement) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === '+' || e.key === '=') {
      view?.zoomBy(1.25);
    } else if (e.key === '-') {
      view?.zoomBy(1 / 1.25);
    } else if (e.key === '0') {
      view?.fit();
    }
  }

  function onResize() {
    view?.fit();
  }

  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    if (document.fullscreenElement === ov) void document.exitFullscreen().catch(() => undefined);
    ov.remove();
    root.style.overflow = oldOverflow;
    activeFullscreen = null;
    it.tools?.querySelector<HTMLButtonElement>('button')?.focus();
  }

  activeFullscreen = {
    close,
    repaint: () => setTimeout(show, 400),
  };
  show();
  closeBtn.focus();
}
