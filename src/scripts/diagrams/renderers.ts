import { isDarkMode, loadModule, loadScript, loadStyle, runSerial, VENDOR_BASE } from './loaders';
import {
  attachTools,
  type DiagramItem,
  failAllDiagrams,
  failDiagram,
  inlineCap,
  mountDiagram,
  registerDiagramItem,
  takeDiagramBlocks,
  updateScaleLabel,
} from './viewport';

interface KatexGlobal {
  render: (tex: string, el: HTMLElement, opts: Record<string, unknown>) => void;
}

interface MermaidApi {
  initialize: (opts: Record<string, unknown>) => void;
  parse: (src: string) => Promise<unknown>;
  render: (id: string, src: string) => Promise<{ svg: string; bindFunctions?: (el: Element) => void }>;
}

interface FlowchartGlobal {
  parse: (src: string) => { drawSVG: (container: HTMLElement, opts: Record<string, unknown>) => void };
}

interface PlantUmlModule {
  renderToString: (lines: string[], onSuccess: (svg: string) => void, onError: (err: unknown) => void) => void;
}

interface D3Global {
  select: (el: Element) => { call: (behavior: unknown) => { on: (event: string, fn: null) => void } };
  zoomTransform: (el: Element) => { k: number };
}

interface MarkmapInstance {
  zoom: { filter: (fn: (event: MouseEvent) => boolean) => void };
  fit: () => Promise<void>;
  rescale: (factor: number) => Promise<void>;
  destroy?: () => void;
}

interface MarkmapGlobal {
  Markmap: { create: (svg: SVGSVGElement, opts: Record<string, unknown>, data: unknown) => MarkmapInstance };
}

interface MarkmapTreeData {
  content?: string;
  children?: MarkmapTreeData[];
}

declare global {
  interface Window {
    katex?: KatexGlobal;
    flowchart?: FlowchartGlobal;
    d3?: D3Global;
    markmap?: MarkmapGlobal;
    PLANTUML_STDLIB_BASE?: string;
  }
}

export function initMath(): void {
  document.querySelectorAll<HTMLPreElement>('pre[data-melos-diagram="math"]').forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code) return;
    const div = document.createElement('div');
    div.className = 'melos-math melos-math-display';
    div.textContent = code.textContent ?? '';
    pre.replaceWith(div);
  });

  const nodes = document.querySelectorAll<HTMLElement>('.melos-math');
  if (!nodes.length) return;

  loadStyle(`${VENDOR_BASE}katex/katex.min.css`);
  void loadScript(`${VENDOR_BASE}katex/katex.min.js`).then(() => {
    if (!window.katex) return;
    nodes.forEach((node) => {
      try {
        window.katex!.render(node.textContent ?? '', node, {
          displayMode: node.classList.contains('melos-math-display'),
          throwOnError: false,
          output: 'htmlAndMathml',
        });
      } catch (err) {
        node.title = String(err);
      }
    });
  });
}

export function initMermaid(): () => void {
  const items = takeDiagramBlocks('mermaid');
  let lib: MermaidApi | null = null;
  let seq = 0;

  const paint = () => {
    if (!lib || !items.length) return;
    lib.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDarkMode() ? 'dark' : 'default' });
    const active = items.filter((it) => it.box.isConnected);
    void runSerial(
      active,
      async (it) => {
        const id = `melos-mermaid-${seq++}`;
        try {
          await lib!.parse(it.src ?? '');
          const result = await lib!.render(id, it.src ?? '');
          it.canvas.innerHTML = result.svg;
          result.bindFunctions?.(it.canvas);
          mountDiagram(it);
        } catch (err) {
          for (const strayId of [`d${id}`, id]) {
            const stray = document.getElementById(strayId);
            if (stray && !it.canvas.contains(stray)) stray.remove();
          }
          throw err;
        }
      },
      failDiagram,
    );
  };

  if (items.length) {
    void loadModule<{ default: MermaidApi }>(`${VENDOR_BASE}mermaid/mermaid.esm.min.mjs`).then(
      (mod) => {
        lib = mod.default;
        paint();
      },
      (err) => failAllDiagrams(items, err),
    );
  }

  return paint;
}

export function initFlowchart(): () => void {
  const items = takeDiagramBlocks('flow');
  let ready = false;

  const paint = () => {
    if (!ready || !window.flowchart || !items.length) return;
    const dark = isDarkMode();
    const fg = dark ? '#c9d1d9' : '#1f2328';
    items.forEach((it) => {
      if (!it.box.isConnected) return;
      let tmp: HTMLDivElement | null = null;
      try {
        it.canvas.innerHTML = '';
        tmp = document.createElement('div');
        tmp.style.cssText = 'position:absolute;left:-99999px;top:0;width:4000px';
        document.body.appendChild(tmp);
        window.flowchart!.parse(it.src ?? '').drawSVG(tmp, {
          'line-color': fg,
          'element-color': fg,
          'font-color': fg,
          fill: dark ? '#161b22' : '#ffffff',
          'yes-text': '是',
          'no-text': '否',
          'font-family': 'inherit',
          'font-size': 14,
        });
        const svg = tmp.querySelector('svg');
        if (!svg) throw new Error('未能生成流程图 SVG');
        it.canvas.appendChild(svg);
        mountDiagram(it);
      } catch (err) {
        failDiagram(it, err);
      } finally {
        tmp?.remove();
      }
    });
  };

  if (items.length) {
    void loadScript(`${VENDOR_BASE}flowchart/raphael.min.js`)
      .then(() => loadScript(`${VENDOR_BASE}flowchart/flowchart.min.js`))
      .then(
        () => {
          ready = true;
          paint();
        },
        (err) => failAllDiagrams(items, err),
      );
  }

  return paint;
}

export function initPlantUml(): void {
  const items = takeDiagramBlocks('plantuml');
  if (!items.length) return;

  window.PLANTUML_STDLIB_BASE = `${VENDOR_BASE}plantuml/`;
  void loadScript(`${VENDOR_BASE}plantuml/viz-global.js`)
    .then(() => loadModule<PlantUmlModule>(`${VENDOR_BASE}plantuml/plantuml.js`))
    .then(
      (p) =>
        runSerial(
          items,
          (it) => {
            let src = (it.src ?? '').replace(/\s+$/u, '');
            if (!/^\s*@start/u.test(src)) src = `@startuml\n${src}\n@enduml`;
            return new Promise<void>((resolve, reject) => {
              p.renderToString(
                src.split(/\r\n|\r|\n/u),
                (svg) => {
                  it.canvas.innerHTML = svg;
                  mountDiagram(it);
                  resolve();
                },
                (err) => reject(new Error(String(err))),
              );
            });
          },
          failDiagram,
        ),
      (err) => failAllDiagrams(items, err),
    );
}

function countLeaves(node: MarkmapTreeData): number {
  if (!node.children?.length) return 1;
  return node.children.reduce((sum, child) => sum + countLeaves(child), 0);
}

function cloneTree(node: MarkmapTreeData): { content: string; children: ReturnType<typeof cloneTree>[] } {
  return {
    content: node.content ?? '',
    children: (node.children ?? []).map(cloneTree),
  };
}

function applyMarkmapColors(host: SVGSVGElement): void {
  const dark = isDarkMode();
  host.style.setProperty('--markmap-font', `400 15px/20px ${getComputedStyle(document.body).fontFamily}`);
  host.style.setProperty('--markmap-text-color', dark ? '#e6edf3' : '#1f2328');
  host.style.setProperty('--markmap-code-bg', dark ? '#151b23' : '#f6f8fa');
  host.style.setProperty('--markmap-code-color', dark ? '#e6edf3' : '#1f2328');
  host.style.setProperty('--markmap-a-color', dark ? '#4493f8' : '#0969da');
  host.style.setProperty('--markmap-circle-open-bg', dark ? '#0d1117' : '#ffffff');
}

export function initMarkmap(): () => void {
  const items: DiagramItem[] = [];
  document.querySelectorAll<HTMLDivElement>('.melos-markmap[data-markmap]').forEach((box) => {
    try {
      const data = JSON.parse(box.getAttribute('data-markmap') ?? '') as MarkmapTreeData;
      box.classList.add('melos-diagram');
      const it = registerDiagramItem('markmap', box, box.getAttribute('data-src'));
      it.data = data;
      items.push(it);
    } catch {
      // ignore invalid JSON
    }
  });

  const instances = new WeakMap<DiagramItem, MarkmapInstance>();
  const paint = () => {
    if (!window.markmap || !window.d3 || !items.length) return;
    items.forEach((it) => {
      instances.get(it)?.destroy?.();
      const vp = it.canvas;
      vp.innerHTML = '';
      const data = it.data as MarkmapTreeData;
      vp.style.height = `${Math.max(240, Math.min(inlineCap(), countLeaves(data) * 30 + 60))}px`;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      applyMarkmapColors(svg);
      vp.appendChild(svg);

      const mm = window.markmap!.Markmap.create(
        svg,
        { autoFit: true, duration: 300, zoom: false, pan: false, scrollForPan: false, maxInitialScale: 1 },
        cloneTree(data),
      );
      instances.set(it, mm);
      mm.zoom.filter((e) => e.type !== 'wheel' && e.type !== 'dblclick' && !e.button && !e.ctrlKey);
      window.d3!.select(svg).call(mm.zoom).on('dblclick.zoom', null);

      const getScale = () => (window.d3 ? window.d3.zoomTransform(svg).k : 1);
      it.view = {
        zoomed: false,
        fit: () => {
          void mm.fit().then(() => updateScaleLabel(it, getScale()));
        },
        zoomBy: (f) => {
          void mm.rescale(f).then(() => updateScaleLabel(it, getScale()));
        },
        scale: getScale,
      };
      attachTools(it);
      setTimeout(() => updateScaleLabel(it, getScale()), 400);
    });
  };

  if (items.length) {
    void loadScript(`${VENDOR_BASE}markmap/d3.min.js`)
      .then(() => loadScript(`${VENDOR_BASE}markmap/markmap-view.js`))
      .then(paint, (err) => {
        items.forEach((it) => {
          it.canvas.textContent = `思维导图未能渲染：${err instanceof Error ? err.message : String(err)}`;
        });
      });
  }

  return paint;
}

export function initStandaloneSvgImages(): void {
  document.querySelectorAll<HTMLImageElement>('.prose p > img:only-child').forEach((img) => {
    const p = img.parentElement;
    if (!p || p.textContent?.trim()) return;
    const src = img.getAttribute('src') ?? '';
    if (!/\.svg(?:[?#]|$)/iu.test(src)) return;

    const mount = () => {
      if (img.naturalWidth > 0 && img.naturalWidth < 120 && img.naturalHeight < 120) return;
      img.setAttribute('data-no-lightbox', '1');
      const box = document.createElement('div');
      box.className = 'melos-diagram melos-img';
      p.replaceWith(box);
      const it = registerDiagramItem('img', box, null);
      it.canvas.appendChild(img);
      mountDiagram(it);
    };

    if (img.complete) mount();
    else img.addEventListener('load', mount, { once: true });
  });
}
