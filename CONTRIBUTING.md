# Contributing to Melos

Thank you for your interest in contributing to Melos!

## Architecture Guardrails

Before submitting a PR, please keep these core principles in mind:

1. **Single lightweight service**: Astro SSR (Node adapter) + TypeScript, no external database.
2. **Markdown-native storage**: `CONTENT_DIR` is the single source of truth; secrets and runtime state belong exclusively in `STATE_DIR`.
3. **Theme & module decoupling**: Core layouts/components must not hardcode specific external theme IDs or `--aria-*` CSS variables; disabled modules must disable their routes, navigation, scripts, and APIs cleanly.
4. **Private data hygiene**: Never commit personal content, real `site.yml`, credentials, `.env` files, or `state/` data. Tests must always use isolated temporary directories.

## Local Verification

```bash
npm run check
npm test
npm run build
```

## Pull Requests

- Keep PRs focused and well-scoped.
- Add or update automated tests in `tests/` for behavioral changes.
- Update relevant files in `docs/` when changing public APIs, CLI flags, or theme contracts.
