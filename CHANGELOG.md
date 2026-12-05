# Changelog

All notable changes to `evalvcr` are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-06

### Changed
- **Local Web Inspector (`evalvcr serve`) & Playground UI**: Redesigned to a high-contrast Geist/Obsidian hairline layout with split-pane trace waterfall, syntax-highlighted JSON & `[REDACTED:...]` badge viewer, keyboard navigation, and zero external runtime dependencies.
- **Documentation & Examples**: Added offline runnable TypeScript (`pnpm demo`) and Python (`examples/python-pytest/`) examples and updated package READMEs with live Documentation and Playground links.
- **Supply Chain & Provenance**: Enabled npm OIDC Trusted Publishing with SLSA provenance attestation across `evalvcr`, `@evalvcr/scorers`, and `@evalvcr/storage-neon`; pinned GitHub Actions to commit SHAs and Docker base image to immutable SHA-256 digest; added CodeQL SAST and Dependabot; resolved all devDependency advisories (`0` open alerts).

## [0.1.0] - 2026-12-06

### Added
- **VCR Cassette Engine (`evalvcr.cassette.v1`)**: `record`, `replay`, `auto`, and `strict` modes with JCS-aligned canonical JSON and SHA-256 interaction fingerprinting across TypeScript (`evalvcr`) and Python (`python/evalvcr`).
- **Pre-Disk 7-Step Secret & PII Scrubber**: Deterministic ASCII redaction of auth headers, PEM keys, database URLs, API/Bearer tokens, SSNs, Luhn-validated payment cards, and email addresses prior to persistence and hashing.
- **Native Interceptors**: MCP Client & Server (`stdio` and Streamable HTTP JSON-RPC 2.0), Vercel AI SDK (`doGenerate` + chunked `doStream`), Anthropic / Claude Agent SDK, OpenAI, and generic `fetch()`.
- **14 Atomic Scorers (`@evalvcr/scorers`)**: Exact match, contains, JSON Schema, Levenshtein similarity, tool-call accuracy & order, latency & token cost budgets, cached `llmJudge`, and 5 deterministic security/integrity guards (`piiLeakGuard`, `promptInjectionGuard`, `sqlDestructiveGuard`, `secretLeakGuard`, `testIntegrityGuard`) emitting SARIF 2.1.0 findings with scrubbed evidence and actionable remediation.
- **Python Companion & `pytest11` Plugin**: Pure-Python (`>= 3.10`) stdlib package sharing byte-level Cassette v1 and Report v1 parity with TypeScript.
- **Local Storage, CLI & Web UI (`evalvcr serve`)**: Zero-dependency `node:sqlite` (Node 22.5+) with JSON fallback (Node 20), plus optional `@evalvcr/storage-neon` PR-branch adapter.
- **Evalite Migration Toolkit**: `evalvcr/evalite-compat` compatibility layer and `evalvcr migrate-evalite` (`--dry-run` / `--write`) codemod.
- **Interactive Browser Playground (`apps/playground`)**: Client-side (`connect-src 'none'`) split-pane trace waterfall, syntax-highlighted JSON & redaction inspector, wire-level drift diff viewer, security findings filter, Markdown PR summary generator, and SVG badge studio.
- **Composite GitHub Action (`action.yml`) & Multi-Arch Docker Image**: Job Summaries, SARIF 2.1.0 upload output, opt-in sticky PR comments, and `linux/amd64` + `linux/arm64` non-root CLI container image.
- **Supply-Chain Hardening**: SHA-pinned GitHub Actions, digest-pinned Docker base image, CodeQL SAST (`javascript-typescript` + `python`), Dependabot updates, OpenSSF Scorecard, and OIDC Trusted Publishing for npm and PyPI.
