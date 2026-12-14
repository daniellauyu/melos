# Melos

> Life as poetry, words as song.

Melos is a minimalist, Markdown-native, database-free, single-service self-hosted personal publishing system built with **Astro (SSR, Node adapter)** and **TypeScript**.

- **Single lightweight service**: The public site, admin console, and `/api/v1` run in one Node.js process.
- **Pure Markdown storage**: UTF-8 Markdown + YAML frontmatter in `CONTENT_DIR` (`posts/`, `moments/`, `pages/`, `comments/`, `site.yml`). No SQL/NoSQL database.
- **Memory index + atomic writes**: Instant publish and theme hot-switching with zero build queue.
- **Pluggable modules**: `posts`, `moments`, `pages`, `archives`, `taxonomy`, `search`, `rss`, `seo`, `comments`, `analytics`, `links`, `photos` can be toggled independently.
- **Decoupled themes**: Built-in `ink` and `minimal` themes, plus trusted source themes (such as [melos-theme-aria](https://github.com/daniellauyu/melos-theme-aria)) and declarative theme skins.

## Quick Start

```bash
npm ci
cp -R ./examples/content ./.local-content
CONTENT_DIR=./.local-content STATE_DIR=./.local-state npm run dev
```

Open `http://localhost:4321/admin/setup` for a new site. Choose your own username and a strong password. Save the admin URL and API token shown on the completion page for future use. After setup, the fixed `/admin` routes return 404. For an upgraded site or a lost bookmark, run `npm run admin:entry` on the host with the instance's existing `STATE_DIR`.

## Publish a post

Use **Publish** to review the post settings, then select **Confirm publish**. The dialog includes the title, slug and permalink preview, summary, categories, tags, cover, SEO, and advanced settings. To schedule a post, set a future publication time before confirming. Post settings live in Markdown frontmatter. Use `melos post update POST_ID --settings-file settings.yml` to update settings independently of the body. [CLI Guide](./docs/CLI.md)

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

Licensed under the [MIT License](./LICENSE). Please preserve the copyright and license notice in copies or substantial portions of the software. Attribution to Melos is appreciated.
