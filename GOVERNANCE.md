# Governance

`evalvcr` is an independent, community-maintained open-source project licensed
under the MIT License.

## Roles

- **Contributors:** Anyone who opens an issue, submits a pull request, writes a
  scorer, improves documentation, or helps triage bugs.
- **Reviewers / Triagers:** Active contributors granted triage permissions for
  a specific area (TypeScript core, `@evalvcr/scorers`, Python companion, or
  `@evalvcr/playground`).
- **Maintainers:** Stewards responsible for architectural consistency, schema
  compatibility across TypeScript and Python, security disclosures, and
  releases.

## Decision Making

- **Routine changes** (bug fixes, new atomic scorers, docs improvements, test
  coverage) are merged via pull request review after all CI checks pass.
- **Schema or cross-language contract changes** (Cassette v1, Report v1,
  JCS canonical JSON fingerprinting, or 7-step scrubbing rules) require
  updating both TypeScript and Python implementations and passing bidirectional
  interop tests before merge.
- **Scope changes** (new runtime dependencies or protocol additions) are
  discussed in a GitHub Issue before implementation.

## Core Principles

1. **Local-First & Zero Telemetry:** `evalvcr` works completely offline during
   replay and never collects telemetry.
2. **Zero Runtime Bloat:** Core packages (`evalvcr`, `@evalvcr/scorers`,
   `python/evalvcr`) avoid third-party runtime dependencies.
3. **Truthfulness:** Documentation and examples only claim implemented and
   tested capabilities.
4. **Vendor Neutrality:** No vendor lock-in; cassettes and reports use open,
   documented JSON schemas.

## Succession & Maintainer Changes

New maintainers are nominated by existing maintainers based on sustained,
high-quality contributions and alignment with the project's Code of Conduct and
technical principles.
