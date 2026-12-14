import { initFlowchart, initMarkmap, initMath, initMermaid, initPlantUml, initStandaloneSvgImages } from './renderers';
import { ensureDiagramStyles, getAllDiagramItems, repaintActiveFullscreen } from './viewport';

declare global {
  interface Window {
    __melosDiagramsLoaded?: boolean;
  }
}

export function bootstrapDiagrams(): void {
  if (window.__melosDiagramsLoaded) return;
  window.__melosDiagramsLoaded = true;

  ensureDiagramStyles();
  initMath();
  const repaintMermaid = initMermaid();
  const repaintFlow = initFlowchart();
  initPlantUml();
  const repaintMarkmap = initMarkmap();
  initStandaloneSvgImages();

  let repaintTimer: number | undefined;
  const scheduleRepaint = () => {
    window.clearTimeout(repaintTimer);
    repaintTimer = window.setTimeout(() => {
      repaintMermaid();
      repaintFlow();
      repaintMarkmap();
      repaintActiveFullscreen();
    }, 60);
  };

  const observer = new MutationObserver((mutations) => {
    if (mutations.some((m) => m.attributeName === 'data-mode' || m.attributeName === 'data-color-mode')) {
      scheduleRepaint();
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
  if (document.body) {
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-color-mode'] });
  }

  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onMqChange = () => {
      if (!document.documentElement.getAttribute('data-mode')) scheduleRepaint();
    };
    if (mq.addEventListener) mq.addEventListener('change', onMqChange);
  }

  let resizeTimer: number | undefined;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      getAllDiagramItems().forEach((it) => {
        if (it.view && it.kind !== 'markmap' && !it.view.zoomed) it.view.fit();
      });
    }, 120);
  });
}

bootstrapDiagrams();
