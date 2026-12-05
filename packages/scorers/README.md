# @evalvcr/scorers

14 atomic, deterministic scorers and security/integrity guards for `evalvcr` with zero third-party runtime dependencies:

- Quality & Tooling: `exactMatch`, `contains`, `jsonSchema`, `toolCallAccuracy`, `toolCallOrder`, `latencyBudget`, `tokenCostBudget`, `levenshteinSimilarity`
- Security & Integrity (SARIF-ready): `piiLeakGuard`, `promptInjectionGuard`, `sqlDestructiveGuard`, `secretLeakGuard`, `testIntegrityGuard`
- Cached LLM Judge: `llmJudge`

```bash
npm install -D evalvcr @evalvcr/scorers
```

Full documentation: https://github.com/evalvcr/evalvcr
