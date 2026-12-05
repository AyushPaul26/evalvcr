# @evalvcr/storage-neon

Optional Neon Postgres PR-branch evaluation history storage adapter for `evalvcr` (zero third-party runtime dependencies; compatible with Neon's SQL-over-HTTP endpoint or any injected SQL executor).

Local `evalvcr` runs require **no** database server (they default to `node:sqlite` / JSON). Add `@evalvcr/storage-neon` only when you want branch-per-PR run history in Neon Postgres.

```bash
npm install -D evalvcr @evalvcr/storage-neon
```

Full documentation: https://github.com/evalvcr/evalvcr
