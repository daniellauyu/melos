# Changelog

All notable changes to Melos will be documented in this file.

## Unreleased

### Added

- Portable Docker deployment bundles with paired content and state backups, health-checked rollback, and independent GitHub Release updates for Melos and Aria.
- Incremental historical analytics imports that preserve existing visits and prevent a backup from being counted twice.
- RSS and Sitemap request statistics, crawler and public access logs, analytics dimensions, and configurable access policies.
- Site SEO, announcement, analytics, and content operations through the CLI and MCP. See the [production acceptance test plan](docs/PRODUCTION-ACCEPTANCE.md).

- Post settings confirmation before publishing in the admin console, including scheduled publication.
- Category multiselect, tag suggestions, cover preview, and editable post metadata with Chinese descriptions and Joe2.0 presets.
- CLI `--settings-file` for post settings updates, including partial SEO updates that preserve the body and other SEO fields.

### Changed

- New installations require a chosen administrator username and show a generated admin URL once, along with the API token. Fixed `/admin` URLs return 404 after setup.
- Existing installations get a generated path in their existing state directory. Read it locally with `npm run admin:entry`. CLI browser authorization uses the saved admin URL.

## [0.1.19] - 2026-12-13

### Added
- Decoupled source theme architecture with versioned `theme.json` manifest, `scripts/install-theme.mjs`, host compatibility checks, and automatic fallback to built-in themes when a source theme is absent.
- Generic `--melos-*` CSS custom property contract for shared layouts and components, removing theme-specific CSS couplings from Melos core.
- Full content backup/restore (`exportContent` / `restoreContent`) with brand asset preservation and disaster-recovery tests.
- Revision-based `ContentRepo` query cache (with automatic scheduled-publish invalidation) and event-driven `fs.watch` + debounced low-frequency reconciliation in `watchContent`.
- Manual deployment guide (`docs/DEPLOYMENT.md`) covering Docker Compose, Node.js, Baota Panel, HTTPS, backup migration, and rollback.
- Standalone CLI, `/api/v1` scheduled publishing status alignment, 12-module isolation, and static HTML snapshot export.

### Fixed
- Static export pagination links, theme asset collection, and offline markup sanitization.
- Content API module-disabled 404 consistency and scheduled post visibility across admin, API, RSS, Sitemap, and search.

## [0.1.18] - 2026-12-11

- Configurable permalinks and pseudo-static routes.
