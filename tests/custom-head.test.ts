import { expect, it } from 'vitest';
import { customHeadSources, parseHeadSnippet } from '../src/services/custom-head';
import { offlineMarkup } from '../src/services/static-export';

it('extracts separate resources for scripts, style sheets and Umami collection', () => {
  const entries = parseHeadSnippet(
    '<script defer src="https://stats.example.org/script.js?a=1&amp;b=2" data-website-id="fixture" '
    + 'data-host-url="https://collector.example.org"></script><link rel="stylesheet" href="https://assets.example.org/site.css">',
  );
  expect(entries[0]?.attributes.src).toBe('https://stats.example.org/script.js?a=1&b=2');
  expect(customHeadSources(entries)).toEqual({
    scripts: ['https://stats.example.org'], styles: ['https://assets.example.org'], connections: ['https://collector.example.org'],
  });
});

it.each(['//stats.example.org/script.js', 'https://example.org%3bscript-src/script.js', 'https://*.example.org/script.js'])(
  'rejects resource addresses that are unsafe in CSP directives (%s)', (src) => {
    expect(() => parseHeadSnippet(`<script src="${src}"></script>`)).toThrow();
  },
);

it('removes custom head entries from offline snapshots while keeping regular head tags', () => {
  const markup = '<head><title>Example</title><meta name="fixture" data-melos-custom-head>'
    + '<script data-melos-custom-head>window.track = true;</script><style data-melos-custom-head>.example{}</style>'
    + '<link rel="stylesheet" data-melos-custom-head href="/custom.css"><link rel="stylesheet" href="/theme.css"></head>';
  expect(offlineMarkup(markup)).toBe('<head><title>Example</title><link rel="stylesheet" href="/theme.css"></head>');
});
