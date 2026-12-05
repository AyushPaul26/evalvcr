// packages/scorers/src/scorers/exact-match.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | deterministic exact-match scorer

import { createScorer } from "evalvcr/scorer";
import type { Scorer } from "evalvcr/types";

export interface ExactMatchOptions {
  name?: string;
  trim?: boolean;
  caseSensitive?: boolean;
}

function toCanonicalString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => toCanonicalString(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${toCanonicalString(v)}`);
  return `{${entries.join(",")}}`;
}

export function exactMatch(options: ExactMatchOptions = {}): Scorer {
  const name = options.name ?? "exactMatch";
  const trim = options.trim ?? false;
  const caseSensitive = options.caseSensitive ?? true;

  return createScorer({
    name,
    description: "Checks deterministic exact equality between output and expected",
    scorer(ctx) {
      if (ctx.expected === undefined) {
        return { score: 0, passed: false, metadata: { reason: "expected is undefined" } };
      }
      let actual = toCanonicalString(ctx.output);
      let expected = toCanonicalString(ctx.expected);
      if (trim) {
        actual = actual.trim();
        expected = expected.trim();
      }
      if (!caseSensitive) {
        actual = actual.toLowerCase();
        expected = expected.toLowerCase();
      }
      const matched = actual === expected;
      return {
        score: matched ? 1 : 0,
        passed: matched,
        metadata: { matched },
      };
    },
  });
}
