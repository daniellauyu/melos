# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Melos (such as authentication bypass, path traversal, XSS, CSRF, SSRF, or credential leakage), please **do not** open a public GitHub issue.

Instead, report it privately via GitHub Security Advisories (once the repository is public) or contact the maintainer directly with:

- A clear description of the vulnerability and impact
- Minimal reproduction steps or proof-of-concept
- Affected Melos version and deployment mode (Node / Docker / reverse proxy)

We will acknowledge receipt and work on a fix before public disclosure.

## Security Boundaries

- Content file I/O is strictly restricted to whitelisted subdirectories inside `CONTENT_DIR` with symlink and path-traversal checks.
- Secrets (admin password hashes, session signing secret, API token hashes, SMTP credentials) are stored only in `STATE_DIR` and never exported in content backups or logs.
- The generated admin entry is also stored in `STATE_DIR`. Save it from the installation completion page. The admin console continues to require an authenticated session and CSRF validation for mutations. [Recover the admin entry](./docs/DEPLOYMENT.md#恢复后台入口) from the server if the bookmark is lost.
- Markdown rendering sanitizes raw HTML/scripts by default.
