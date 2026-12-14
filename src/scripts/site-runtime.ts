import { createSiteRuntimeClock } from '../utils/site-runtime';

const clocks = [...document.querySelectorAll<HTMLElement>('[data-site-runtime]')].flatMap((node) => {
  const precision = node.dataset.runtimePrecision === 'day' ? 'day' : 'second';
  const clock = createSiteRuntimeClock(node.dataset.siteRuntime ?? '', node.dataset.timezone ?? 'UTC', precision);
  return clock ? [{ node, clock }] : [];
});

if (clocks.length) {
  const tick = () => {
    const now = new Date();
    for (const { node, clock } of clocks) {
      const value = clock(now);
      if (node.textContent !== value) node.textContent = value;
    }
  };
  tick();
  window.setInterval(tick, 1000);
}
