# Contributing to `evalvcr`

Thank you for contributing to `evalvcr`! We welcome bug fixes, deterministic
scorers, SDK/MCP interceptors, Python parity improvements, Playground UI
enhancements, and documentation updates.

## Development Setup

```bash
git clone https://github.com/evalvcr/evalvcr.git
cd evalvcr
pnpm install
pnpm run ci
pnpm demo
```

For Python (`>= 3.10`, zero required runtime dependencies):

```bash
PYTHONPATH=python/evalvcr/src python -m unittest discover -s python/evalvcr/tests -t python/evalvcr/tests -v
PYTHONPATH=python/evalvcr/src pytest -p evalvcr.pytest_plugin python/evalvcr/tests examples/python-pytest/test_support_agent.py -v
```

For the GitHub Action helper scripts:

```bash
node --test action/test/action.test.mjs
```

---

## Guide: Contribute a New Atomic Scorer

Scorers in `@evalvcr/scorers` are small, focused, single-file modules with zero
external runtime dependencies.

### Step 1: Create `packages/scorers/src/scorers/<your-scorer>.ts`

Import only from `"evalvcr/scorer"`, `"evalvcr/types"`, and `"evalvcr/scrub"`:

```ts
// packages/scorers/src/scorers/regex-match.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | deterministic regex scorer

import { createScorer } from "evalvcr/scorer";
import type { Scorer } from "evalvcr/types";

export interface RegexMatchOptions {
  pattern: RegExp;
  name?: string;
}

export function regexMatch(options: RegexMatchOptions): Scorer {
  const safePattern = new RegExp(
    options.pattern.source,
    options.pattern.flags.replace(/[gy]/g, "")
  );
  return createScorer({
    name: options.name ?? "regexMatch",
    description: "Checks whether the output matches a deterministic regular expression.",
    scorer({ output }) {
      const text = typeof output === "string" ? output : JSON.stringify(output ?? "");
      const matched = safePattern.test(text);
      return {
        score: matched ? 1 : 0,
        passed: matched,
        metadata: { pattern: safePattern.source },
      };
    },
  });
}
```

If your scorer detects a security or integrity issue, include a `findings`
array (`SecurityFindingV1`) with `ruleId`, `severity` (`"error" | "warning" | "info"`),
`message`, `remediation`, and scrub `evidence` via `scrubText()`.

### Step 2: Export it in `packages/scorers/src/index.ts`

```ts
export { regexMatch, type RegexMatchOptions } from "./scorers/regex-match.js";
```

### Step 3: Add unit tests in `packages/scorers/test/`

Test passing, failing, and edge-case inputs (`null`, empty string, options)
using Vitest.

### Step 4: Verify & Open a PR

```bash
pnpm --filter @evalvcr/scorers test
pnpm run ci
```

Check out [`.github/ISSUE_TEMPLATE/good_first_issue_scorer.yml`](.github/ISSUE_TEMPLATE/good_first_issue_scorer.yml)
or browse open `good first issue` issues for ideas.

---

## Ground Rules

- Keep all `packages/*`, `apps/playground`, and `python/evalvcr` runtime
  dependencies at **zero** third-party packages.
- Preserve strict TypeScript + Python Cassette v1 and Report v1 schema parity.
- Never commit real API keys, tokens, or unscrubbed PII in cassettes or tests.
- Keep `README.md` and `docs/` strictly accurate to implemented behavior.

## Code of Conduct

All contributors agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).
