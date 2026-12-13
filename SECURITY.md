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
- Markdown rendering sanitizes raw HTML/scripts by default.
