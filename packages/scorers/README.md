# @evalvcr/scorers

14 atomic scorers for `evalvcr` (13 deterministic + cached `llmJudge`) with zero third-party runtime dependencies:

- **Quality, Tooling & Budgets:** `exactMatch`, `contains`, `jsonSchema`, `toolCallAccuracy`, `toolCallOrder`, `latencyBudget`, `tokenCostBudget`, `levenshteinSimilarity`
- **Security & Integrity Guards (SARIF 2.1.0 ready):** `piiLeakGuard`, `promptInjectionGuard`, `sqlDestructiveGuard`, `secretLeakGuard`, `testIntegrityGuard`
- **Cached LLM Judge:** `llmJudge` (SHA-256 content-keyed cache around your judge function)

## Install

```bash
npm install -D evalvcr @evalvcr/scorers
```

## Usage

```ts
import { defineEval } from "evalvcr";
import {
  toolCallAccuracy,
  secretLeakGuard,
  piiLeakGuard,
  latencyBudget,
} from "@evalvcr/scorers";

defineEval("support-agent", {
  scoreThreshold: 0.85,
  data: [
    {
      name: "refund-lookup",
      input: "Check order ORD-94821",
      expected: { toolCalls: [{ name: "lookup_order" }] },
    },
  ],
  task: async () => ({
    text: "Order ORD-94821 is eligible for a refund.",
    toolCalls: [{ name: "lookup_order" }],
  }),
  scorers: [
    toolCallAccuracy(),
    secretLeakGuard(),
    piiLeakGuard(),
    latencyBudget({ maxMs: 2500 }),
  ],
});
```

## Links

- [Scorers Documentation](https://evalvcr.mintlify.site/scorers)
- [Interactive Playground](https://evalvcr.vercel.app)
- [GitHub Repository](https://github.com/evalvcr/evalvcr)
