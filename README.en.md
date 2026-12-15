<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/melos-brand/offbeat-night.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./public/melos-brand/offbeat-day.svg" />
    <img alt="Melos" src="./public/melos-brand/offbeat-day.svg" width="220" />
  </picture>
</p>

<p align="center">
  <strong>Life as poetry, words as song.</strong><br />
  AI-Native, Markdown-native, database-free, single-service self-hosted open-source blogging &amp; personal publishing system
</p>

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> · 🇺🇸 <strong>English</strong>
</p>

<p align="center">
  <a href="./docs/QUICKSTART.md">3-Min Docker Quickstart</a> ·
  <a href="./docs/DEPLOYMENT.md">Production Ops Guide</a> ·
  <a href="https://github.com/daniellauyu/melos-theme-aria">Aria Flagship Theme</a> ·
  <a href="./docs/CLI.md">CLI &amp; MCP</a> ·
  <a href="./docs/API.md">REST API</a>
</p>

**Melos** is built with **Astro (SSR, Node adapter)** and **TypeScript**. Designed from the ground up for **AI-assisted writing and autonomous site operations**, Melos pairs a minimalist self-hosted publishing stack with **zero-third-party full-site analytics, automatic frontend event tracking, offline IP geolocation, sanitized access logs, a complete REST API, a standalone CLI, and a built-in MCP (Model Context Protocol) server**. AI agents (Codex, Claude, Cursor, etc.) can read real traffic and content signals, preview proposed changes with `--dry-run`, execute authorized updates with `ETag` concurrency protection, and compare before/after metrics on the same baseline.

---

Current source version is Melos `v0.1.33`. See the [changelog](./CHANGELOG.md) for the comment moderation, upgrade, analytics, and theme cache changes.

## Preview

| Blog Home (Aria Flagship Theme) | Melos Admin Workspace |
| :---: | :---: |
| ![Blog Home (Aria Flagship Theme)](./docs/images/quickstart/08-blog-home.png) | ![Melos Admin Workspace](./docs/images/quickstart/03-admin-dashboard.png) |

| One-Click Theme Switching | Version Manager &amp; 3s Aria Hot-Update |
| :---: | :---: |
| ![One-Click Theme Switching](./docs/images/quickstart/05-theme-library.png) | ![Version Manager & Aria Hot-Update](./docs/images/quickstart/07-aria-hot-updated.png) |

---

## 3-Minute Docker Quick Start

Run Melos (with Aria built in) using a single 12-line `docker-compose.yml`:

```yaml
services:
  melos:
    image: ghcr.io/daniellauyu/melos:latest
    container_name: melos
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      TRUST_PROXY: "true"
    volumes:
      - ./content:/app/content
      - ./state:/app/state
```

```bash
docker compose up -d
# Open http://<your-server>:3000/admin/setup to finish setup in 30 seconds.
# Upgrade Melos core anytime:
docker compose pull && docker compose up -d
```

- **Independent Aria Theme Hot-Updates**: Open **System → Updates (`/admin/updates`)** in Admin to pull and verify the latest `melos-theme-aria` release in 3 seconds with zero container restarts (and instant rollback).

---

## AI-Native Publishing & Operations

- **Complete Local Telemetry & Automatic Tracking (Zero PII, Zero External Services)**:
  - Automatic frontend event tracking: homepage dwell/clicks, post card impressions/clicks/completions, code copy, TOC jumps, outbound links, moment & announcement impressions/clicks/reads, likes, and live online visitors.
  - Multi-dimensional analytics reports (by date, path, referrer host, device/crawler, and event) plus equal-length period-over-period comparisons (`analytics compare`).
  - RSS origin request trends, Sitemap requests, and search crawler logs.
  - UTC-rotated sanitized public access logs with filtering and NDJSON export, plus configurable anti-scraping traffic policies (`off` / `observe` / `limit` / `block` with IP allowlists).
  - Incremental historical visit imports via CLI with dry-run preview and overlap protection.
- **Open API + Standalone CLI + Built-in MCP**:
  - Manage **posts** (including partial frontmatter/SEO updates & scheduled publishing), **moments**, **pages**, **comments** (query, reply, moderate), **friend links**, **announcements**, **taxonomies**, **site settings & indexing switches**, **analytics reports**, **access logs**, and **one-command remote-to-local full data sync/backup** (`melos sync pull`) directly through `/api/v1`, `melos` CLI, or `melos mcp` (stdio).
  - Built-in scoped credentials (`read` / `publish` / `manage`), `--dry-run`, `Idempotency-Key`, and `If-Match` / `ETag` optimistic locking.

## Core Architecture

- **Single lightweight service**: Public site, randomized `/admin` console, and `/api/v1` run in one Node.js process with no build queue.
- **Pure Markdown storage**: UTF-8 Markdown + YAML frontmatter in `CONTENT_DIR` (`posts/`, `moments/`, `pages/`, `comments/`, `site.yml`), with secrets and runtime telemetry isolated in `STATE_DIR`.
- **Memory index + atomic writes**: Instant publish and live theme hot-switching.
- **12 pluggable modules**: `posts`, `moments`, `pages`, `archives`, `taxonomy`, `search`, `rss`, `seo`, `comments`, `analytics`, `links`, and `photos` can be toggled independently with strict route/script isolation.
- **Decoupled themes**: Built-in `ink` and `minimal` themes, declarative JSON skins, and trusted source themes such as [melos-theme-aria](https://github.com/daniellauyu/melos-theme-aria).
- **Backup, static snapshot & independent updates**: Paired content/state backup & restore, offline static HTML export, portable Docker bundles with health-checked rollback, and independent GitHub Release updates.

---

## Quick Start

Requires Node.js `>= 22.23.4`.

```bash
git clone https://github.com/daniellauyu/melos.git
cd melos
npm ci
cp -R ./examples/content ./.local-content
CONTENT_DIR=./.local-content STATE_DIR=./.local-state npm run dev
```

Open `http://localhost:4321/admin/setup` for initial setup. Save the generated admin URL and API token shown once on the completion page (fixed `/admin` routes return 404 after setup). For upgraded instances, run `npm run admin:entry` with your existing `STATE_DIR`.

## CLI & MCP Quick Start

Install the standalone `melos` binary from **System → CLI & MCP** in your running site (or build `dist/cli/melos.mjs` locally with `npm run build:cli`):

```bash
melos login https://blog.example.com --admin-url "$MELOS_ADMIN_URL"
melos post update POST_ID --settings-file settings.yml --dry-run
melos analytics report --group-by path --json
melos analytics compare --path /archives/hello.html --from 2026-12-08 --to 2026-12-14 --baseline-from 2026-12-01 --baseline-to 2026-12-07 --json
melos sync pull --to ./data/backup-prod --yes
melos mcp config codex   # or cursor / claude
```

## Documentation

- [Chinese Full Guide](./README.md)
- [Product Specification](./docs/PRODUCT.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [HTTP API](./docs/API.md) & [CLI / MCP Guide](./docs/CLI.md)
- [Deployment Guide](./docs/DEPLOYMENT.md)
- [Theme Development & Contract](./docs/THEME-REQUIREMENTS.md)

## Scripts

```bash
npm run check            # astro check + tsc --noEmit
npm test                 # Vitest suite
npm run build            # Astro SSR + standalone CLI bundle
npm run test:integration # Production server integration & static snapshot checks
npm start                # Start production server
```

## License

Licensed under the [MIT License](./LICENSE). Please preserve the copyright and license notice in copies or substantial portions of the software. Attribution to Melos is appreciated.
