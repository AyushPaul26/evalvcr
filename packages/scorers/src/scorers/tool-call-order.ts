// packages/scorers/src/scorers/tool-call-order.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | tool-call ordering scorer

import { createScorer } from "evalvcr/scorer";
import type { Scorer, ScorerInput } from "evalvcr/types";

export interface ToolCallOrderOptions {
  name?: string;
  strict?: boolean;
}

function extractToolNames(source: unknown, ctx?: ScorerInput): string[] {
  const list = Array.isArray(source)
    ? source
    : source && typeof source === "object" && Array.isArray((source as { toolCalls?: unknown[] }).toolCalls)
      ? (source as { toolCalls: unknown[] }).toolCalls
      : [];
  const names = list
    .map((item) => {
      if (typeof item === "string") return item;
      const rec = item as Record<string, unknown>;
      return typeof rec?.name === "string" ? rec.name : typeof rec?.toolName === "string" ? rec.toolName : "";
    })
    .filter((s) => s.length > 0);
  if (names.length > 0 || !ctx?.traces) return names;
  return ctx.traces.filter((t) => t.kind === "tool" || t.kind === "mcp").map((t) => t.name);
}

export function toolCallOrder(options: ToolCallOrderOptions = {}): Scorer {
  const name = options.name ?? "toolCallOrder";
  const strict = options.strict ?? false;

  return createScorer({
    name,
    description: "Evaluates whether tool calls occurred in the expected order",
    scorer(ctx) {
      const expected = extractToolNames(ctx.expected);
      const actual = extractToolNames(ctx.output, ctx);
      if (expected.length === 0 && actual.length === 0) return { score: 1, passed: true, metadata: { expected, actual } };
      if (expected.length === 0) return { score: 0, passed: false, metadata: { expected, actual } };

      if (strict) {
        const sameLen = expected.length === actual.length;
        const exactMatches = expected.filter((tool, idx) => actual[idx] === tool).length;
        const score = exactMatches / Math.max(expected.length, actual.length);
        const passed = sameLen && exactMatches === expected.length;
        return { score, passed, metadata: { strict: true, expected, actual } };
      }

      let cursor = 0;
      for (const tool of actual) {
        if (cursor < expected.length && tool === expected[cursor]) {
          cursor += 1;
        }
      }
      const score = cursor / expected.length;
      return { score, passed: cursor === expected.length, metadata: { strict: false, matchedInOrder: cursor, expected, actual } };
    },
  });
}
