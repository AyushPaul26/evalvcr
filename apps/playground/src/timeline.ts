// apps/playground/src/timeline.ts
// language: TypeScript | runtime: Browser SPA (ES2022) | timeline builders for TraceSpanV1 & CassetteV1

import type {
  CassetteInteractionV1,
  CassetteV1,
  ReportV1,
  TimelineEntry,
  TraceSpanV1,
} from "./types";

function mapInteractionKind(
  kind: CassetteInteractionV1["kind"]
): TimelineEntry["kind"] {
  if (kind === "mcp.stdio" || kind === "mcp.http") {
    return "mcp";
  }
  if (kind === "llm.chat" || kind === "llm.responses") {
    return "llm";
  }
  if (kind === "agent.turn") {
    return "tool";
  }
  return "http";
}

function computeSpanDepths(spans: TraceSpanV1[]): Map<string, number> {
  const byId = new Map<string, TraceSpanV1>();
  for (const span of spans) {
    byId.set(span.spanId, span);
  }
  const depths = new Map<string, number>();

  const resolveDepth = (span: TraceSpanV1, visited: Set<string>): number => {
    const cached = depths.get(span.spanId);
    if (cached !== undefined) {
      return cached;
    }
    if (!span.parentSpanId || visited.has(span.spanId)) {
      depths.set(span.spanId, 0);
      return 0;
    }
    const parent = byId.get(span.parentSpanId);
    if (!parent) {
      depths.set(span.spanId, 0);
      return 0;
    }
    visited.add(span.spanId);
    const depth = Math.min(8, resolveDepth(parent, visited) + 1);
    depths.set(span.spanId, depth);
    return depth;
  };

  for (const span of spans) {
    resolveDepth(span, new Set());
  }
  return depths;
}

export function buildTimelineFromReport(report: ReportV1): {
  entries: TimelineEntry[];
  totalDurationMs: number;
  totalTokens: number;
  totalCostUsd: number;
} {
  const entries: TimelineEntry[] = [];
  let offsetCursor = 0;

  for (const suite of report.suites) {
    for (const c of suite.cases) {
      for (const trial of c.trials) {
        const spans = [...trial.traces].sort((a, b) => a.startMs - b.startMs);
        if (spans.length === 0) {
          entries.push({
            id: `${c.id}-t${trial.trialIndex}`,
            label: `${c.name} (trial #${trial.trialIndex + 1})`,
            sublabel: suite.name,
            kind: "eval",
            depth: 0,
            startMs: offsetCursor,
            durationMs: trial.durationMs,
            status: trial.passed && !trial.error ? "ok" : "error",
            tokens: trial.usage?.totalTokens,
            costUsd: trial.usage?.costUsd,
            detail: {
              suite: suite.name,
              caseName: c.name,
              score: trial.score,
              output: trial.output,
              error: trial.error,
              scores: trial.scores,
            },
          });
          offsetCursor += Math.max(1, trial.durationMs);
          continue;
        }

        const minStart = Math.min(...spans.map((s) => s.startMs));
        const maxEnd = Math.max(
          ...spans.map((s) => Math.max(0, s.startMs - minStart) + s.durationMs)
        );
        const depths = computeSpanDepths(spans);

        for (const span of spans) {
          const attrs = span.attributes ?? {};
          const tokens =
            typeof attrs.totalTokens === "number"
              ? attrs.totalTokens
              : typeof attrs.tokens === "number"
                ? attrs.tokens
                : undefined;
          const costUsd =
            typeof attrs.costUsd === "number" ? attrs.costUsd : undefined;
          entries.push({
            id: `${c.id}-t${trial.trialIndex}-${span.spanId}`,
            label: span.name,
            sublabel: `${suite.name} / ${c.name} (trial #${trial.trialIndex + 1})`,
            kind: span.kind,
            depth: depths.get(span.spanId) ?? 0,
            startMs: offsetCursor + Math.max(0, span.startMs - minStart),
            durationMs: span.durationMs,
            status: span.status,
            tokens,
            costUsd,
            detail: {
              spanId: span.spanId,
              parentSpanId: span.parentSpanId,
              attributes: span.attributes ?? {},
            },
          });
        }
        offsetCursor += Math.max(1, maxEnd, trial.durationMs);
      }
    }
  }

  return {
    entries,
    totalDurationMs: Math.max(offsetCursor, report.summary.totalDurationMs, 1),
    totalTokens: report.summary.totalTokens,
    totalCostUsd: report.summary.totalCostUsd,
  };
}

export function buildTimelineFromCassette(cassette: CassetteV1): {
  entries: TimelineEntry[];
  totalDurationMs: number;
  totalTokens: number;
  totalCostUsd: number;
} {
  const entries: TimelineEntry[] = [];
  let cursor = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;

  for (const interaction of cassette.interactions) {
    const tokens =
      interaction.usage?.totalTokens ??
      ((interaction.usage?.inputTokens ?? 0) +
        (interaction.usage?.outputTokens ?? 0) ||
        undefined);
    if (typeof tokens === "number") {
      totalTokens += tokens;
    }
    if (typeof interaction.usage?.costUsd === "number") {
      totalCostUsd += interaction.usage.costUsd;
    }

    const hasError = Boolean(
      interaction.response.error || interaction.response.mcp?.error
    );
    const labelParts = [
      `#${interaction.seq}`,
      interaction.request.mcp?.method ??
        interaction.request.sdk?.operation ??
        interaction.request.target,
    ];
    const toolCallNames = interaction.response.sdk?.toolCalls
      ?.map((tc) => tc.name)
      .filter(Boolean);
    const sublabel = toolCallNames?.length
      ? `${interaction.provider} · toolCalls: ${toolCallNames.join(", ")}`
      : `${interaction.provider} · ${interaction.kind}`;

    entries.push({
      id: `seq-${interaction.seq}-${interaction.fingerprint.slice(0, 8)}`,
      label: labelParts.join(" "),
      sublabel,
      kind: mapInteractionKind(interaction.kind),
      depth: interaction.kind === "mcp.stdio" || interaction.kind === "mcp.http" ? 1 : 0,
      startMs: cursor,
      durationMs: interaction.durationMs,
      status: hasError ? "error" : "ok",
      tokens,
      costUsd: interaction.usage?.costUsd,
      scrubbedCount: interaction.scrubbedFields?.length ?? 0,
      detail: interaction,
    });
    cursor += Math.max(1, interaction.durationMs);
  }

  return {
    entries,
    totalDurationMs: Math.max(cursor, 1),
    totalTokens,
    totalCostUsd: Math.round(totalCostUsd * 1_000_000) / 1_000_000,
  };
}
