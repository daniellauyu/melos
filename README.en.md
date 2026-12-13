# Melos

> Life as poetry, words as song.

Melos is a minimalist, Markdown-native, database-free, single-service self-hosted personal publishing system built with **Astro (SSR, Node adapter)** and **TypeScript**.

- **Single lightweight service**: Frontend, minimalist `/admin`, and `/api/v1` run in one Node.js process.
- **Pure Markdown storage**: UTF-8 Markdown + YAML frontmatter in `CONTENT_DIR` (`posts/`, `moments/`, `pages/`, `comments/`, `site.yml`). No SQL/NoSQL database.
- **Memory index + atomic writes**: Instant publish and theme hot-switching with zero build queue.
- **Pluggable modules**: `posts`, `moments`, `pages`, `archives`, `taxonomy`, `search`, `rss`, `seo`, `comments`, `analytics`, `links`, `photos` can be toggled independently.
- **Decoupled themes**: Built-in `ink` and `minimal` themes, plus trusted source themes (such as [melos-theme-aria](../melos-theme-aria/README.en.md)) and declarative theme skins.

## Quick Start

```bash
npm ci
CONTENT_DIR=./examples/content STATE_DIR=./.local-state npm run dev
```

For production builds, Docker Compose, and Baota (BT Panel) deployment, see:
- [Deployment Guide](./docs/DEPLOYMENT.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [Product Specification](./docs/PRODUCT.md)
- [HTTP API](./docs/API.md) & [CLI Guide](./docs/CLI.md)
- [Theme Development & Contract](./docs/THEME-REQUIREMENTS.md)

## Scripts

```bash
npm run check            # astro check + tsc --noEmit
npm test                 # Vitest suite
npm run build            # Astro SSR + standalone CLI bundle
npm run test:integration # Production server integration & static snapshot checks
npm start                # Start production server
```

## Chinese Documentation

See [README.md](./README.md) for the full Chinese guide.

## License

License selection is pending final confirmation by the maintainer prior to public release.
