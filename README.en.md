<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/melos-brand/offbeat-night.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./public/melos-brand/offbeat-day.svg" />
    <img alt="Melos" src="./public/melos-brand/offbeat-day.svg" width="220" />
  </picture>
</p>

<p align="center">
  <strong>Life as poetry, words as song.</strong><br />
  AI-native, Markdown-native, database-free, single-service self-hosted open-source blogging &amp; personal publishing system
</p>

<p align="center">
  <a href="./CHANGELOG.md"><img alt="Version v0.1.46" src="./docs/images/badges/version-en.svg" /></a>
  <img alt="Node.js >= 22.23.4" src="./docs/images/badges/node.svg" />
  <a href="./docs/ARCHITECTURE.md"><img alt="Stack Astro SSR · Zero-DB" src="./docs/images/badges/stack-en.svg" /></a>
  <a href="./docs/CLI.md"><img alt="AI-Native CLI · MCP · API" src="./docs/images/badges/ai-en.svg" /></a>
  <a href="https://github.com/daniellauyu/melos-theme-aria"><img alt="Theme Aria" src="./docs/images/badges/theme-en.svg" /></a>
  <a href="./LICENSE"><img alt="MIT License" src="./docs/images/badges/license.svg" /></a>
</p>

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> · 🇺🇸 <strong>English</strong>
</p>

<p align="center">
  <a href="#overview">Overview</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#preview">Preview</a> ·
  <a href="#configuration--scripts">Configuration &amp; Scripts</a> ·
  <a href="#contributing--license">License</a>
</p>

## Overview

Theme settings → Sidebar → Comment friend indicator controls the sidebar, comments and replies. Only the avatar corner icon distinguishes homepage links (gold) from inner-page links (green). Choose a text badge (default), avatar corner icon, inline link icon or green avatar outline. This version requires both the new core and rebuilt theme templates.

**Melos** is built with **Astro (SSR, Node adapter) + TypeScript**. Designed from the ground up for **human-AI co-writing and autonomous site operations**, Melos stores all content as plain UTF-8 Markdown and YAML with zero database required, while shipping built-in **zero-third-party full-site telemetry, multi-dimensional analytics, offline IP geolocation, SEO push & traffic policies, an open REST API, a standalone CLI, and a native MCP (Model Context Protocol) server**. Your AI Agent (Codex, Claude, Cursor, OpenCode, etc.) can read real site metrics, preview changes with `--dry-run` under scoped permissions, execute updates safely, and measure before/after impact using the exact same telemetry pipeline.

**Use Cases**

- **Personal Blogging & Digital Garden**: Markdown as the single source of truth with instant publishing, zero build queues, posts, moments, pages, photos, links, and offline diagrams/math.
- **Closed-Loop AI Site Operations**: Connect agents via native `melos mcp` or `melos` CLI to publish posts, tune SEO metadata, moderate comments, submit URLs to Baidu/IndexNow, analyze traffic, and enforce IP/crawler rules.
- **Minimalist Self-Hosting & Archival**: Runs as a single Node.js process or Docker container with paired backups, `melos sync pull` remote sync, and standalone offline HTML snapshot export.

**Repository Structure**

| Directory | Purpose | Documentation |
| --- | --- | --- |
| `src/` | Astro SSR storefront, minimalist `/admin` studio, `/api/v1` endpoints, and core services | [Architecture](./docs/ARCHITECTURE.md) · [Product Design](./docs/PRODUCT.md) |
| `cli/` | Zero-runtime-dependency `melos` CLI and native `melos mcp` (stdio) server | [CLI & MCP Guide](./docs/CLI.md) |
| `public/` | Brand assets, reader enhancement scripts, offline diagrams, and built-in iOS Shortcuts | [Admin Guide](./docs/ADMIN-REQUIREMENTS.md) |
| `deploy/` | Self-contained 503 upgrade page and reverse-proxy fallback templates | [Deployment Manual](./docs/DEPLOYMENT.md) |
| `examples/` | Ready-to-copy sample content directory (including offline diagram showcase) | [3-Minute Quickstart](./docs/QUICKSTART.md) |
| `docs/` | Deployment, REST API, CLI/MCP, theme contract, and production acceptance docs | [HTTP API](./docs/API.md) · [Theme Contract](./docs/THEME-REQUIREMENTS.md) |

## Capabilities

Administrators can inspect site and theme settings with `melos config get` and preview or apply partial updates with `melos config set`. See the [CLI guide](docs/CLI.md).

| Domain | Included Capabilities | Docs |
| --- | --- | --- |
| **Writing & Content** | Plain Markdown + YAML source of truth; 12 pluggable modules (`posts`/`moments`/`pages`/`archives`/`taxonomy`/`search`/`rss`/`seo`/`comments`/`analytics`/`links`/`photos`); scheduled publishing, nested categories, offline Mermaid / Flowchart / PlantUML / Markmap / KaTeX interactive viewports | [PRODUCT.md](./docs/PRODUCT.md) |
| **Telemetry & Analytics** | Zero-PII automatic telemetry (post & moment likes, 15s active-dwell heartbeats, scroll depth, impressions/clicks/completions, code copy, outbound links, live online visitors); 7×24 activity heatmap, multi-dimensional reports, equal-window comparison (`analytics compare`), built-in offline `ip2region_v4.xdb` GeoIP, and incremental historical import | [ADMIN-REQUIREMENTS.md](./docs/ADMIN-REQUIREMENTS.md) |
| **SEO & Security** | Baidu active push + IndexNow + `/llms.txt` + automatic legacy slug & custom 301 redirects; randomized first-run admin URL (fixed `/admin` returns 404); TOTP 2FA; IP/CIDR allow/block lists, crawler categories, and custom User-Agent traffic policies | [DEPLOYMENT.md](./docs/DEPLOYMENT.md) |
| **AI-Native Control Plane** | Complete `/api/v1` REST API, standalone `melos` CLI, and native `melos mcp` (stdio); scoped permissions (`read` / `publish` / `manage`), `--dry-run` previews, `Idempotency-Key` idempotency, `ETag`/`If-Match` optimistic locking, and built-in iOS Shortcuts | [CLI.md](./docs/CLI.md) · [API.md](./docs/API.md) |
| **Themes & Operations** | Built-in `ink` (default) and `minimal` themes plus the flagship [Aria](https://github.com/daniellauyu/melos-theme-aria) magazine theme with **3-second zero-restart hot-updates** and instant rollback; `melos sync pull`, paired backup/restore, and static HTML export | [THEME-REQUIREMENTS.md](./docs/THEME-REQUIREMENTS.md) |

> **Scope & Boundaries**: Melos is purpose-built for **single-site personal publishing and auditable AI operations**. Content (`CONTENT_DIR`) and runtime state (`STATE_DIR`) are strictly separated, requiring no external database (MySQL/PostgreSQL/Redis) and zero third-party tracking scripts. It is not a heavy multi-tenant enterprise CMS.

## Quick Start

Choose the integration path that fits your workflow:

| Goal | Integration Method | Best For |
| --- | --- | --- |
| Launch a blog in 3 minutes (with Aria theme built in) | [Docker Compose](#1-docker-compose-3-minute-deploy-recommended) | Most self-hosters |
| Let Codex / Claude / Cursor operate & analyze your blog | [Native MCP Server](#2-ai-agent-integration-native-mcp) | AI coding & agent workflows |
| Publish, query analytics, or sync backups from terminal | [Standalone CLI](#3-standalone-cli) | Developers & automation |
| Post moments from iPhone or call endpoints from webhooks | [REST API & iOS Shortcuts](#4-rest-api--ios-shortcuts) | Mobile capture / integrations |
| Develop locally or install standalone source themes | [Run from Source](#5-run-from-source--install-themes) | Theme authors & contributors |

### 1. Docker Compose 3-Minute Deploy (Recommended)

The official `ghcr.io/daniellauyu/melos:latest` image ships with the flagship **Aria** theme pre-installed—no Node.js setup or local build needed (see [3-Minute Quickstart](./docs/QUICKSTART.md)):

```yaml
# docker-compose.yml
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
# 1. Start Melos
docker compose up -d

# 2. Open /admin/setup on port 3000 to complete the 30-second setup wizard

# 3. Upgrade Melos core anytime
docker compose pull && docker compose up -d
```

> Open **System → Updates (`/admin/updates`)** in the admin console to hot-update the **Aria** theme from GitHub Releases in **3 seconds without restarting the container**. Reverse proxy, 503 upgrade page, and host upgrade scripts are covered in [Deployment Manual](./docs/DEPLOYMENT.md).

<details>
<summary>Copy for Agent: Deploy Melos with Docker and verify health</summary>

```text
Create a docker-compose.yml for Melos in the current directory using ghcr.io/daniellauyu/melos:latest, mounting ./content:/app/content and ./state:/app/state, exposing port 3000:3000, and setting TRUST_PROXY=true. Start the container, verify /healthz on local port 3000 returns healthy, and share the /admin/setup path.
```

</details>

### 2. AI Agent Integration (Native MCP)

Install the standalone `melos` CLI from **System → CLI & MCP** in your admin console, sign in, and generate your agent config in one command:

```bash
# Authenticate (supports multiple site profiles)
melos login https://blog.example.com --admin-url "$MELOS_ADMIN_URL"

# Generate MCP configuration for Codex, Cursor, or Claude
melos mcp config codex
melos mcp config cursor
melos mcp config claude
```

<details>
<summary>Copy for Agent: Run a read-only site health & analytics audit via MCP</summary>

```text
Using the connected Melos MCP tools:
1. Call whoami and analytics_summary to inspect the last 7 days of PV/UV, top posts, and dwell time;
2. Check pending comments (comment_list) and SEO push coverage (seo_push_status);
3. Summarize a concise weekly digest with 3 actionable recommendations without making any write changes yet.
```

</details>

### 3. Standalone CLI

```bash
# Posts, moments, and partial SEO updates (with --dry-run preview)
melos post create ./article.md --json
melos post update POST_ID --settings-file settings.yml --dry-run
melos moment create "A quick note from today." --publish --json

# Moderation, SEO push, and traffic policy diagnostics
melos comment list --status pending --json
melos seo push --unpushed --limit 20 --json
melos security hits --range 7 --json

# Multi-dimensional reports, period comparison, and full remote backup (excludes prod secrets)
melos analytics report --group-by path --json
melos analytics compare --path /archives/hello.html --from 2026-12-08 --to 2026-12-14 --baseline-from 2026-12-01 --baseline-to 2026-12-07 --json
melos sync pull --to ./data/backup-prod --yes
```

See [CLI & MCP Guide](./docs/CLI.md) for the complete command reference, permission scopes, and MCP tool catalog.

### 4. REST API & iOS Shortcuts

The setup completion screen displays your `API_TOKEN` once (rotatable in Admin). All `/api/v1/*` endpoints support Bearer auth, rate limiting, `Idempotency-Key` creation, and `If-Match`/`ETag` optimistic locking:

```bash
curl -X POST https://blog.example.com/api/v1/moments \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Idempotency-Key: demo-moment-0001" \
  -H "Content-Type: application/json" \
  -d '{"content":"A quick note from today.","images":["https://img.example.com/photo.webp"],"tags":["life"],"draft":false}'
```

iPhone users can import the built-in [Text Moment](./public/shortcuts/melos-text.shortcut) or [Photo Moment](./public/shortcuts/melos-photo.shortcut) iOS Shortcuts (also served under `/shortcuts/`). See [HTTP API Docs](./docs/API.md) for all endpoints.

### 5. Run from Source & Install Themes

Requires Node.js `>= 22.23.4`:

```bash
git clone https://github.com/daniellauyu/melos.git
cd melos
npm ci
npm run dev
```

Default dev server listens on `http://localhost:4321/` (setup wizard at `/admin/setup`, health check at `/healthz`). To install the standalone [Aria theme](https://github.com/daniellauyu/melos-theme-aria) from source:

```bash
npm run theme:install -- ../melos-theme-aria
npm run check && npm run build && npm start
```

> Uninstall with `npm run theme:remove -- aria` and rebuild; Melos falls back to the built-in `ink` theme while preserving your Aria config.

## Preview

| Aria Flagship Theme Home | Melos Admin Workspace |
| :---: | :---: |
| ![Aria Flagship Theme Home](./docs/images/quickstart/08-blog-home.png) | ![Melos Admin Workspace](./docs/images/quickstart/03-admin-dashboard.png) |

| One-Click Theme Switching | Admin Updates & 3-Second Aria Hot-Update |
| :---: | :---: |
| ![One-Click Theme Switching](./docs/images/quickstart/05-theme-library.png) | ![Admin Updates & 3-Second Aria Hot-Update](./docs/images/quickstart/07-aria-hot-updated.png) |

## Configuration & Scripts

| Environment Variable | Purpose | Default |
| --- | --- | --- |
| `HOST` / `PORT` | Production Node server host and port | `0.0.0.0` / `3000` |
| `CONTENT_DIR` | Content directory (Markdown, comments, brand assets, `site.yml`) | `./content` |
| `STATE_DIR` | Runtime state directory (credentials, analytics, logs; separate from `CONTENT_DIR`) | `./state` |
| `TRUST_PROXY` | Trust reverse-proxy headers (`X-Forwarded-*`) | `false` |
| `MELOS_LOG_LEVEL` / `MELOS_LOG_FORMAT` | Structured HTTP access log level & format (`text` / `json`) | `info` / `text` |

<details>
<summary>View full npm scripts reference</summary>

| Script | Description |
| --- | --- |
| `npm run dev` | Start local development server (port `4321`) |
| `npm run check` | Run `astro check` and `tsc --noEmit` |
| `npm test` | Run Vitest unit test suite |
| `npm run build` | Build Astro SSR server and standalone CLI to `dist/` |
| `npm run test:integration` | Run production integration & static export tests |
| `npm start` | Start production server (`node dist/server/entry.mjs`) |
| `npm run admin:entry` | Print the randomized admin URL for `STATE_DIR` |
| `npm run admin:reset-password` | Reset admin password locally (optional `-- --reset-two-factor`) |
| `npm run export -- ./melos.json.gz` | Export content, config, comments, and brand assets |
| `npm run import -- ./melos.json.gz ./restored-content` | Validate and restore a content archive |
| `npm run export-static -- http://127.0.0.1:4321 ./static-output` | Export a standalone static HTML snapshot |

</details>

## Contributing & License

Issues and Pull Requests are welcome via [GitHub Issues](https://github.com/daniellauyu/melos/issues). See [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and [CHANGELOG.md](./CHANGELOG.md).

Licensed under the [MIT License](./LICENSE). Please retain the copyright and license notice in copies or substantial portions of the software; attribution to Melos is appreciated.
