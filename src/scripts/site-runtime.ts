import { createSiteRuntimeClock } from '../utils/site-runtime';

const clocks = [...document.querySelectorAll<HTMLElement>('[data-site-runtime]')].flatMap((node) => {
  const clock = createSiteRuntimeClock(node.dataset.siteRuntime ?? '', node.dataset.timezone ?? 'UTC');
  return clock ? [{ node, clock }] : [];
});

if (clocks.length) {
  const tick = () => {
    const now = new Date();
    for (const { node, clock } of clocks) node.textContent = clock(now);
  };
  tick();
  window.setInterval(tick, 1000);
}
