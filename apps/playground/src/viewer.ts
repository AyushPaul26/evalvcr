// apps/playground/src/viewer.ts
// language: TypeScript | runtime: Browser SPA (ES2022) | interactive evalvcr Playground controller

import { buildBadgeSpecFromArtifact, generateSvgBadge } from "./badge";
import { generateMarkdownSummary } from "./markdown";
import { SAMPLE_PRESETS, type SampleId } from "./samples";
import {
  computeCassetteDrift,
  diffValues,
  parseEvalVcrJson,
  validateCassetteV1,
} from "./schema";
import { buildTimelineFromCassette, buildTimelineFromReport } from "./timeline";
import type {
  CassetteV1,
  FindingSeverity,
  LoadedArtifact,
  ReportV1,
  SecurityFindingV1,
  TimelineEntry,
} from "./types";

type ActiveTab = "timeline" | "diff" | "findings" | "export";

interface PlaygroundState {
  theme: "dark" | "light";
  activeSampleId: SampleId | "custom";
  activeTab: ActiveTab;
  artifact: LoadedArtifact;
  rawInput: string;
  actualCassetteInput: string;
  customActualCassette: CassetteV1 | null;
  validationErrors: string[];
  findingFilter: "all" | FindingSeverity;
  badgeLabel: string;
  copyStatus: string;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "undefined";
  } catch {
    return String(value);
  }
}

function artifactFromPreset(presetId: SampleId): {
  artifact: LoadedArtifact;
  rawInput: string;
} {
  const preset =
    SAMPLE_PRESETS.find((item) => item.id === presetId) ?? SAMPLE_PRESETS[0];
  const rawInput = JSON.stringify(preset.payload, null, 2);
  const parsed = parseEvalVcrJson(rawInput, preset.title);
  if (parsed.ok) {
    return { artifact: parsed.artifact, rawInput };
  }
  throw new Error(`Built-in sample "${presetId}" failed validation`);
}

function collectReportFindings(report: ReportV1): SecurityFindingV1[] {
  if (report.findings.length > 0) {
    return report.findings;
  }
  const collected: SecurityFindingV1[] = [];
  for (const suite of report.suites) {
    for (const c of suite.cases) {
      for (const trial of c.trials) {
        for (const score of trial.scores) {
          if (score.findings) {
            collected.push(...score.findings);
          }
        }
      }
    }
  }
  return collected;
}

function renderTimelineSection(artifact: LoadedArtifact): string {
  let summary: {
    entries: TimelineEntry[];
    totalDurationMs: number;
    totalTokens: number;
    totalCostUsd: number;
  };

  if (artifact.kind === "report") {
    summary = buildTimelineFromReport(artifact.report);
  } else if (artifact.kind === "cassette") {
    summary = buildTimelineFromCassette(artifact.cassette);
  } else {
    summary = buildTimelineFromCassette(artifact.actual);
  }

  if (summary.entries.length === 0) {
    return `<div class="empty-state">No trace spans or interactions recorded in this artifact.</div>`;
  }

  const rows = summary.entries
    .map((entry) => {
      const leftPct = Math.min(
        96,
        Math.max(0, (entry.startMs / summary.totalDurationMs) * 100)
      );
      const widthPct = Math.min(
        100 - leftPct,
        Math.max(2, (entry.durationMs / summary.totalDurationMs) * 100)
      );
      const barColor =
        entry.status === "error"
          ? "var(--err)"
          : entry.kind === "mcp"
            ? "var(--mcp)"
            : entry.kind === "llm"
              ? "var(--llm)"
              : entry.kind === "tool"
                ? "var(--tool)"
                : "var(--eval)";
      const indentPx = entry.depth * 14;
      const tokensLabel =
        typeof entry.tokens === "number" ? `${entry.tokens} tok` : "";
      const costLabel =
        typeof entry.costUsd === "number" ? `$${entry.costUsd.toFixed(4)}` : "";
      const scrubbedLabel =
        entry.scrubbedCount && entry.scrubbedCount > 0
          ? `<span class="status-badge status-info">${entry.scrubbedCount} scrubbed</span>`
          : "";

      return `
        <div class="timeline-row" style="margin-left:${indentPx}px">
          <div class="timeline-top">
            <div class="timeline-meta">
              <span class="kind-chip kind-${escapeHtml(entry.kind)}">${escapeHtml(entry.kind)}</span>
              <div>
                <div class="timeline-label">${escapeHtml(entry.label)}</div>
                <div class="timeline-sub">${escapeHtml(entry.sublabel)}</div>
              </div>
            </div>
            <div class="waterfall-track" title="start=${Math.round(entry.startMs)}ms, duration=${Math.round(entry.durationMs)}ms">
              <div class="waterfall-bar" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%;background:${barColor}"></div>
            </div>
            <div class="timeline-stats">
              ${scrubbedLabel}
              <span>${Math.round(entry.durationMs)} ms</span>
              ${tokensLabel ? `<span>${escapeHtml(tokensLabel)}</span>` : ""}
              ${costLabel ? `<span>${escapeHtml(costLabel)}</span>` : ""}
              <span class="status-badge ${entry.status === "ok" ? "status-ok" : "status-err"}">${escapeHtml(entry.status)}</span>
            </div>
          </div>
          <details class="detail-toggle">
            <summary>Inspect payload &amp; attributes</summary>
            <pre class="code-block"><code>${escapeHtml(formatJson(entry.detail))}</code></pre>
          </details>
        </div>
      `;
    })
    .join("");

  return `
    <div class="panel-header">
      <h3 class="panel-title">Tool-Call &amp; Span Waterfall</h3>
      <span class="panel-hint">${summary.entries.length} spans · ${Math.round(summary.totalDurationMs)} ms · ${summary.totalTokens.toLocaleString("en-US")} tokens · $${summary.totalCostUsd.toFixed(4)}</span>
    </div>
    <div class="timeline-list">${rows}</div>
  `;
}

function renderDriftRows(
  expected: CassetteV1,
  actual: CassetteV1,
  title: string
): string {
  const drift = computeCassetteDrift(expected, actual);
  const statusPill = drift.hasDrift
    ? `<span class="status-badge status-err">DRIFT DETECTED (${drift.driftedCount} drifted · ${drift.missingCount} missing · ${drift.extraCount} extra)</span>`
    : `<span class="status-badge status-ok">STRICT MATCH (${drift.matchedCount} interactions)</span>`;

  const cards = drift.entries
    .map((entry) => {
      const badgeClass =
        entry.status === "match"
          ? "status-ok"
          : entry.status === "drifted"
            ? "status-err"
            : "status-warn";
      const diffTable =
        entry.diffs.length > 0
          ? `
            <table class="diff-table">
              <thead>
                <tr>
                  <th>Field Path</th>
                  <th>Expected</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                ${entry.diffs
                  .map(
                    (d) => `
                  <tr>
                    <td><code>${escapeHtml(d.path)}</code></td>
                    <td class="cell-expected"><code>${escapeHtml(formatJson(d.expected))}</code></td>
                    <td class="cell-actual"><code>${escapeHtml(formatJson(d.actual))}</code></td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          `
          : `<div class="panel-hint">Exact SHA-256 fingerprint match: <code>${escapeHtml(entry.expectedFingerprint ?? "")}</code></div>`;

      return `
        <div class="diff-card">
          <div class="diff-header">
            <div>
              <strong>seq #${entry.seq}</strong>
              <span class="panel-hint"> · ${escapeHtml(entry.actualKind ?? entry.expectedKind ?? "")} · <code>${escapeHtml(entry.actualTarget ?? entry.expectedTarget ?? "")}</code></span>
            </div>
            <span class="status-badge ${badgeClass}">${escapeHtml(entry.status)}</span>
          </div>
          ${diffTable}
        </div>
      `;
    })
    .join("");

  return `
    <div class="panel-header">
      <div>
        <h3 class="panel-title">${escapeHtml(title)}</h3>
        <div class="panel-hint">Comparing expected (${escapeHtml(expected.runtime.language)}) vs actual (${escapeHtml(actual.runtime.language)})</div>
      </div>
      ${statusPill}
    </div>
    ${cards}
  `;
}

function renderDiffSection(state: PlaygroundState): string {
  const { artifact } = state;
  if (artifact.kind === "drift-pair") {
    return renderDriftRows(
      artifact.expected,
      artifact.actual,
      `Strict Replay Drift: ${artifact.name}`
    );
  }

  if (artifact.kind === "cassette") {
    const compareBlock = `
      <div class="diff-card">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Compare Against Actual Cassette v1 JSON</h3>
            <div class="panel-hint">Paste another Cassette v1 JSON below to compute strict sequence, fingerprint, and field-level drift against <code>${escapeHtml(artifact.cassette.name)}</code>.</div>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-primary" data-action="compare-cassette">Compute Drift</button>
            <button type="button" class="btn" data-action="clear-compare">Reset</button>
          </div>
        </div>
        <textarea id="actual-cassette-input" class="mono-input" placeholder="Paste actual evalvcr.cassette.v1 JSON here..."></textarea>
      </div>
    `;
    const actual = state.customActualCassette ?? artifact.cassette;
    const label = state.customActualCassette
      ? `Cassette Drift (${artifact.cassette.name} vs ${actual.name})`
      : `Self-Check (${artifact.cassette.name} vs Self)`;
    return `${compareBlock}${renderDriftRows(artifact.cassette, actual, label)}`;
  }

  // Report: show Expected vs Actual diffs per case
  const caseCards: string[] = [];
  for (const suite of artifact.report.suites) {
    for (const c of suite.cases) {
      const diffs =
        c.expected !== undefined
          ? diffValues(c.expected, c.output, "output")
          : [];
      const diffMarkup =
        c.expected === undefined
          ? `<div class="panel-hint">No <code>expected</code> baseline attached to this case.</div>`
          : diffs.length === 0
            ? `<div class="status-badge status-ok">Exact structural match with expected</div>`
            : `
              <table class="diff-table">
                <thead>
                  <tr><th>Path</th><th>Expected</th><th>Actual</th></tr>
                </thead>
                <tbody>
                  ${diffs
                    .map(
                      (d) => `
                    <tr>
                      <td><code>${escapeHtml(d.path)}</code></td>
                      <td class="cell-expected"><code>${escapeHtml(formatJson(d.expected))}</code></td>
                      <td class="cell-actual"><code>${escapeHtml(formatJson(d.actual))}</code></td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            `;

      caseCards.push(`
        <div class="diff-card">
          <div class="diff-header">
            <div>
              <strong>${escapeHtml(suite.name)} / ${escapeHtml(c.name)}</strong>
              ${c.cassettePath ? `<div class="panel-hint">Cassette: <code>${escapeHtml(c.cassettePath)}</code></div>` : ""}
            </div>
            <span class="status-badge ${c.passed ? "status-ok" : "status-err"}">${c.passed ? "PASS" : "FAIL"} (${(c.averageScore * 100).toFixed(1)}%)</span>
          </div>
          ${diffMarkup}
        </div>
      `);
    }
  }

  return `
    <div class="panel-header">
      <h3 class="panel-title">Case Expected vs Actual Diffs</h3>
      <span class="panel-hint">Inspecting structural diffs across ${artifact.report.summary.casesTotal} case(s). Load the Strict Replay Drift Pair sample for wire-level cassette drift.</span>
    </div>
    ${caseCards.join("") || '<div class="empty-state">No cases in report.</div>'}
  `;
}

function renderFindingsSection(state: PlaygroundState): string {
  const { artifact, findingFilter } = state;

  if (artifact.kind === "report") {
    const allFindings = collectReportFindings(artifact.report);
    const filtered =
      findingFilter === "all"
        ? allFindings
        : allFindings.filter((f) => f.severity === findingFilter);

    const filterBtns = (["all", "error", "warning", "info"] as const)
      .map((sev) => {
        const count =
          sev === "all"
            ? allFindings.length
            : allFindings.filter((f) => f.severity === sev).length;
        const activeClass = findingFilter === sev ? "btn-primary" : "";
        return `<button type="button" class="btn ${activeClass}" data-finding-filter="${sev}">${escapeHtml(sev.toUpperCase())} (${count})</button>`;
      })
      .join("");

    const cards =
      filtered.length === 0
        ? `<div class="empty-state">No ${findingFilter === "all" ? "" : escapeHtml(findingFilter) + " "}security or integrity findings in this report.</div>`
        : filtered
            .map((f) => {
              const loc = [f.file, f.suite, f.caseName]
                .filter(Boolean)
                .join(" · ");
              return `
                <div class="finding-card">
                  <div class="finding-top">
                    <span class="status-badge sev-${escapeHtml(f.severity)}">${escapeHtml(f.severity)}</span>
                    <span class="finding-rule">${escapeHtml(f.ruleId)}</span>
                    ${loc ? `<span class="finding-loc">${escapeHtml(loc)}</span>` : ""}
                  </div>
                  <p class="finding-msg">${escapeHtml(f.message)}</p>
                  ${
                    f.evidence
                      ? `<pre class="code-block"><code>Evidence (scrubbed): ${escapeHtml(f.evidence)}</code></pre>`
                      : ""
                  }
                  <div class="remediation-box"><strong>Remediation:</strong> ${escapeHtml(f.remediation)}</div>
                </div>
              `;
            })
            .join("");

    return `
      <div class="panel-header">
        <h3 class="panel-title">Security &amp; Integrity Findings</h3>
        <span class="panel-hint">All evidence values are scrubbed before storage/rendering.</span>
      </div>
      <div class="filter-row">${filterBtns}</div>
      ${cards}
    `;
  }

  // Cassette or Drift Pair: summarize scrubbing rules & redacted fields
  const cassettes =
    artifact.kind === "cassette"
      ? [artifact.cassette]
      : [artifact.expected, artifact.actual];

  const scrubbedCards = cassettes
    .map((c) => {
      const scrubbedInteractions = c.interactions.filter(
        (item) => (item.scrubbedFields?.length ?? 0) > 0
      );
      return `
        <div class="finding-card">
          <div class="finding-top">
            <span class="status-badge status-info">SCRUBBING ${c.scrubbing.enabled ? "ENABLED" : "DISABLED"}</span>
            <span class="finding-rule">${escapeHtml(c.name)}</span>
            <span class="finding-loc">${c.scrubbing.redactedCount} secret/PII redaction(s)</span>
          </div>
          <p class="finding-msg">Rules applied: <code>${escapeHtml(c.scrubbing.rulesApplied.join(", ") || "none")}</code></p>
          ${
            scrubbedInteractions.length > 0
              ? `<pre class="code-block"><code>${escapeHtml(
                  scrubbedInteractions
                    .map(
                      (item) =>
                        `seq #${item.seq} (${item.provider}): ${item.scrubbedFields?.join(", ")}`
                    )
                    .join("\n")
                )}</code></pre>`
              : `<div class="panel-hint">No fields required redaction in this cassette.</div>`
          }
        </div>
      `;
    })
    .join("");

  return `
    <div class="panel-header">
      <h3 class="panel-title">Cassette Secret &amp; PII Scrubbing Audit</h3>
      <span class="panel-hint">Load a Report v1 payload to inspect scorer security findings (<code>evalvcr/secret-leak</code>, <code>evalvcr/prompt-injection</code>, etc.).</span>
    </div>
    ${scrubbedCards}
  `;
}

function renderExportSection(state: PlaygroundState): string {
  const badgeSpec = buildBadgeSpecFromArtifact(
    state.artifact,
    state.badgeLabel
  );
  const svg = generateSvgBadge(badgeSpec);
  const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  return `
    <div class="export-grid">
      <div>
        <div class="panel-header">
          <h3 class="panel-title">Markdown PR Summary</h3>
          <button type="button" class="btn btn-primary" data-action="copy-markdown">Copy Markdown</button>
        </div>
        <textarea id="pr-markdown-output" class="mono-input" readonly rows="14"></textarea>
      </div>
      <div>
        <div class="panel-header">
          <h3 class="panel-title">Dynamic SVG Status Badge</h3>
          <div class="btn-group">
            <button type="button" class="btn" data-action="copy-svg">Copy SVG</button>
            <button type="button" class="btn btn-primary" data-action="download-svg">Download .svg</button>
          </div>
        </div>
        <label class="panel-hint" for="badge-label-input">Badge Label</label>
        <input id="badge-label-input" class="label-input" type="text" value="${escapeHtml(state.badgeLabel)}" maxlength="36" />
        <div class="badge-preview-box">
          <img src="${svgDataUri}" alt="${escapeHtml(badgeSpec.label)}: ${escapeHtml(badgeSpec.message)}" />
        </div>
        <pre class="code-block"><code id="svg-raw-output">${escapeHtml(svg)}</code></pre>
      </div>
    </div>
  `;
}

function renderKpis(artifact: LoadedArtifact): string {
  if (artifact.kind === "report") {
    const r = artifact.report;
    const statusClass =
      r.status === "passed" ? "status-ok" : "status-err";
    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Run Status</div>
          <div class="kpi-value"><span class="status-badge ${statusClass}">${escapeHtml(r.status)}</span></div>
          <div class="kpi-sub">exitCode=${r.exitCode} · mode=${escapeHtml(r.mode)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Avg Score</div>
          <div class="kpi-value">${(r.summary.averageScore * 100).toFixed(1)}%</div>
          <div class="kpi-sub">Threshold ${(r.threshold * 100).toFixed(0)}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Cases Passed</div>
          <div class="kpi-value">${r.summary.casesPassed}/${r.summary.casesTotal}</div>
          <div class="kpi-sub">${(r.summary.passRate * 100).toFixed(1)}% pass rate</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Duration</div>
          <div class="kpi-value">${Math.round(r.summary.totalDurationMs)} ms</div>
          <div class="kpi-sub">${escapeHtml(r.runtime.language)} ${escapeHtml(r.runtime.version)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Tokens &amp; Cost</div>
          <div class="kpi-value">${r.summary.totalTokens.toLocaleString("en-US")}</div>
          <div class="kpi-sub">$${r.summary.totalCostUsd.toFixed(4)} USD</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Findings</div>
          <div class="kpi-value">${r.summary.findingsCount}</div>
          <div class="kpi-sub">${r.summary.findingsBySeverity.error} err · ${r.summary.findingsBySeverity.warning} warn</div>
        </div>
      </div>
    `;
  }

  if (artifact.kind === "cassette") {
    const c = artifact.cassette;
    const stats = buildTimelineFromCassette(c);
    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Artifact</div>
          <div class="kpi-value"><span class="status-badge status-info">CASSETTE v1</span></div>
          <div class="kpi-sub">${escapeHtml(c.name)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Interactions</div>
          <div class="kpi-value">${c.interactions.length}</div>
          <div class="kpi-sub">${escapeHtml(c.runtime.language)} ${escapeHtml(c.runtime.sdkVersion)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Scrubbed</div>
          <div class="kpi-value">${c.scrubbing.redactedCount}</div>
          <div class="kpi-sub">${escapeHtml(c.scrubbing.rulesApplied.join(", ") || "none")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Duration</div>
          <div class="kpi-value">${Math.round(stats.totalDurationMs)} ms</div>
          <div class="kpi-sub">Total recorded latency</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Tokens</div>
          <div class="kpi-value">${stats.totalTokens.toLocaleString("en-US")}</div>
          <div class="kpi-sub">Across LLM turns</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Est. Cost</div>
          <div class="kpi-value">$${stats.totalCostUsd.toFixed(4)}</div>
          <div class="kpi-sub">USD recorded</div>
        </div>
      </div>
    `;
  }

  const drift = computeCassetteDrift(artifact.expected, artifact.actual);
  return `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Strict Replay</div>
        <div class="kpi-value"><span class="status-badge ${drift.hasDrift ? "status-err" : "status-ok"}">${drift.hasDrift ? "DRIFT" : "MATCH"}</span></div>
        <div class="kpi-sub">${escapeHtml(artifact.name)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Matched</div>
        <div class="kpi-value">${drift.matchedCount}</div>
        <div class="kpi-sub">Exact fingerprint</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Drifted</div>
        <div class="kpi-value">${drift.driftedCount}</div>
        <div class="kpi-sub">Field / hash mismatch</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Missing</div>
        <div class="kpi-value">${drift.missingCount}</div>
        <div class="kpi-sub">Unconsumed expected</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Extra</div>
        <div class="kpi-value">${drift.extraCount}</div>
        <div class="kpi-sub">Unexpected live calls</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Runtimes</div>
        <div class="kpi-value">${escapeHtml(artifact.expected.runtime.language)} → ${escapeHtml(artifact.actual.runtime.language)}</div>
        <div class="kpi-sub">Cross-language diff</div>
      </div>
    </div>
  `;
}

export function mountPlayground(root: HTMLElement): void {
  const initial = artifactFromPreset("report-findings");
  const prefersLight =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: light)").matches;
  let storedTheme: "dark" | "light" = prefersLight ? "light" : "dark";
  try {
    const saved = window.localStorage.getItem("evalvcr-playground-theme");
    if (saved === "light" || saved === "dark") {
      storedTheme = saved;
    }
  } catch {
    // ignore storage access issues
  }

  const state: PlaygroundState = {
    theme: storedTheme,
    activeSampleId: "report-findings",
    activeTab: "timeline",
    artifact: initial.artifact,
    rawInput: initial.rawInput,
    actualCassetteInput: "",
    customActualCassette: null,
    validationErrors: [],
    findingFilter: "all",
    badgeLabel: "evalvcr",
    copyStatus: "",
  };

  const applyTheme = () => {
    document.documentElement.setAttribute("data-theme", state.theme);
    try {
      window.localStorage.setItem("evalvcr-playground-theme", state.theme);
    } catch {
      // ignore
    }
  };

  const loadJsonText = (rawText: string, sourceLabel: string) => {
    state.rawInput = rawText;
    const res = parseEvalVcrJson(rawText, sourceLabel);
    if (!res.ok) {
      state.validationErrors = res.errors;
      render();
      return;
    }
    state.validationErrors = [];
    state.activeSampleId = "custom";
    state.artifact = res.artifact;
    state.customActualCassette = null;
    if (res.artifact.kind === "drift-pair") {
      state.activeTab = "diff";
    }
    render();
  };

  const copyText = async (text: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      state.copyStatus = `${label} copied to clipboard`;
    } catch {
      state.copyStatus = `Copy failed — select and copy ${label} manually`;
    }
    render();
  };

  const render = () => {
    applyTheme();

    const timelineCount =
      state.artifact.kind === "report"
        ? buildTimelineFromReport(state.artifact.report).entries.length
        : state.artifact.kind === "cassette"
          ? state.artifact.cassette.interactions.length
          : state.artifact.actual.interactions.length;

    const findingsCount =
      state.artifact.kind === "report"
        ? collectReportFindings(state.artifact.report).length
        : state.artifact.kind === "cassette"
          ? state.artifact.cassette.scrubbing.redactedCount
          : state.artifact.expected.scrubbing.redactedCount +
            state.artifact.actual.scrubbing.redactedCount;

    const diffCount =
      state.artifact.kind === "drift-pair"
        ? computeCassetteDrift(state.artifact.expected, state.artifact.actual)
            .entries.filter((e) => e.status !== "match").length
        : state.artifact.kind === "cassette" && state.customActualCassette
          ? computeCassetteDrift(
              state.artifact.cassette,
              state.customActualCassette
            ).entries.filter((e) => e.status !== "match").length
          : state.artifact.kind === "report"
            ? state.artifact.report.summary.casesFailed
            : 0;

    const sampleButtons = SAMPLE_PRESETS.map(
      (preset) => `
      <button
        type="button"
        class="sample-btn ${state.activeSampleId === preset.id ? "active" : ""}"
        data-sample-id="${escapeHtml(preset.id)}"
      >
        <span class="sample-btn-title">${escapeHtml(preset.title)}</span>
        <span class="sample-btn-sub">${escapeHtml(preset.subtitle)}</span>
      </button>
    `
    ).join("");

    const errorBanner =
      state.validationErrors.length > 0
        ? `
        <div class="error-banner" role="alert">
          <div>
            <strong>Schema / JSON Validation Failed</strong>
            <ul>
              ${state.validationErrors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}
            </ul>
          </div>
          <button type="button" class="btn" data-action="dismiss-error">Dismiss</button>
        </div>
      `
        : "";

    let tabBody = "";
    if (state.activeTab === "timeline") {
      tabBody = renderTimelineSection(state.artifact);
    } else if (state.activeTab === "diff") {
      tabBody = renderDiffSection(state);
    } else if (state.activeTab === "findings") {
      tabBody = renderFindingsSection(state);
    } else {
      tabBody = renderExportSection(state);
    }

    root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark">VCR</div>
            <div>
              <h1 class="brand-title">evalvcr Playground</h1>
              <p class="brand-subtitle">Zero-backend Cassette v1, Strict Replay Drift, Trace Timeline &amp; Security Report Inspector</p>
            </div>
          </div>
          <div class="topbar-actions">
            <span class="pill-badge accent">100% Client-Side · $0 Static</span>
            ${state.copyStatus ? `<span class="pill-badge">${escapeHtml(state.copyStatus)}</span>` : ""}
            <button type="button" class="btn" data-action="toggle-theme">
              ${state.theme === "dark" ? "☀ Light Theme" : "🌙 Dark Theme"}
            </button>
          </div>
        </header>

        ${errorBanner}

        <section class="input-grid" aria-label="Artifact Loader">
          <div class="panel">
            <div class="panel-header">
              <h2 class="panel-title">Built-in Samples &amp; File Upload</h2>
              <span class="panel-hint">v1 schemas</span>
            </div>
            <div class="sample-list">${sampleButtons}</div>
            <div class="dropzone" id="file-dropzone" tabindex="0" role="button" aria-label="Drop or select evalvcr JSON file">
              <p class="dropzone-title">Drop <code>.evalvcr.json</code> or <code>report.json</code> here</p>
              <p class="dropzone-sub">Or click to browse local files — nothing is ever uploaded off your machine</p>
              <input id="file-picker" class="file-input-hidden" type="file" accept=".json,application/json" />
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h2 class="panel-title">Paste Cassette v1 / Report v1 / Drift Pair JSON</h2>
              <span class="panel-hint">Active: ${escapeHtml(state.artifact.label)}</span>
            </div>
            <textarea id="json-paste-input" class="mono-input" spellcheck="false" aria-label="Paste evalvcr JSON payload"></textarea>
            <div class="input-actions">
              <div class="btn-group">
                <button type="button" class="btn btn-primary" data-action="load-pasted">Inspect JSON</button>
                <button type="button" class="btn" data-action="format-pasted">Format</button>
                <button type="button" class="btn" data-action="clear-pasted">Clear</button>
              </div>
              <span class="panel-hint">Supports <code>evalvcr.report.v1</code>, <code>evalvcr.cassette.v1</code>, <code>evalvcr.drift-pair.v1</code></span>
            </div>
          </div>
        </section>

        ${renderKpis(state.artifact)}

        <main class="panel">
          <nav class="tabs-bar" aria-label="Inspector Views">
            <button type="button" class="tab-btn ${state.activeTab === "timeline" ? "active" : ""}" data-tab="timeline">
              Tool-Call Timeline <span class="tab-count">${timelineCount}</span>
            </button>
            <button type="button" class="tab-btn ${state.activeTab === "diff" ? "active" : ""}" data-tab="diff">
              Trace Diffs &amp; Drift <span class="tab-count">${diffCount}</span>
            </button>
            <button type="button" class="tab-btn ${state.activeTab === "findings" ? "active" : ""}" data-tab="findings">
              Security Findings <span class="tab-count">${findingsCount}</span>
            </button>
            <button type="button" class="tab-btn ${state.activeTab === "export" ? "active" : ""}" data-tab="export">
              PR Summary &amp; SVG Badge
            </button>
          </nav>
          ${tabBody}
        </main>

        <footer class="footer-note">
          evalvcr MIT Open Source · Browser-only execution (<code>connect-src 'none'</code>) · Compatible with TypeScript &amp; Python v1 schemas
        </footer>
      </div>
    `;

    // Hydrate textarea values safely via .value (never HTML interpolation)
    const pasteBox = root.querySelector<HTMLTextAreaElement>("#json-paste-input");
    if (pasteBox) {
      pasteBox.value = state.rawInput;
      pasteBox.addEventListener("input", () => {
        state.rawInput = pasteBox.value;
      });
    }

    const actualCassetteBox = root.querySelector<HTMLTextAreaElement>(
      "#actual-cassette-input"
    );
    if (actualCassetteBox) {
      actualCassetteBox.value = state.actualCassetteInput;
      actualCassetteBox.addEventListener("input", () => {
        state.actualCassetteInput = actualCassetteBox.value;
      });
    }

    const mdOutput = root.querySelector<HTMLTextAreaElement>("#pr-markdown-output");
    if (mdOutput) {
      mdOutput.value = generateMarkdownSummary(state.artifact);
    }

    const badgeInput = root.querySelector<HTMLInputElement>("#badge-label-input");
    if (badgeInput) {
      badgeInput.addEventListener("input", () => {
        state.badgeLabel = badgeInput.value;
        const spec = buildBadgeSpecFromArtifact(
          state.artifact,
          state.badgeLabel
        );
        const svg = generateSvgBadge(spec);
        const img = root.querySelector<HTMLImageElement>(".badge-preview-box img");
        if (img) {
          img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
          img.alt = `${spec.label}: ${spec.message}`;
        }
        const rawCode = root.querySelector<HTMLElement>("#svg-raw-output");
        if (rawCode) {
          rawCode.textContent = svg;
        }
      });
    }

    // Wire sample buttons
    root.querySelectorAll<HTMLButtonElement>("[data-sample-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.sampleId as SampleId;
        const loaded = artifactFromPreset(id);
        state.activeSampleId = id;
        state.artifact = loaded.artifact;
        state.rawInput = loaded.rawInput;
        state.validationErrors = [];
        state.customActualCassette = null;
        state.copyStatus = "";
        if (id === "drift-pair") {
          state.activeTab = "diff";
        } else if (id === "cassette-mcp") {
          state.activeTab = "timeline";
        }
        render();
      });
    });

    // Wire tab buttons
    root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab as ActiveTab;
        state.copyStatus = "";
        render();
      });
    });

    // Wire finding filters
    root
      .querySelectorAll<HTMLButtonElement>("[data-finding-filter]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          state.findingFilter = btn.dataset.findingFilter as
            | "all"
            | FindingSeverity;
          render();
        });
      });

    // Wire dropzone & file picker
    const dropzone = root.querySelector<HTMLElement>("#file-dropzone");
    const filePicker = root.querySelector<HTMLInputElement>("#file-picker");
    if (dropzone && filePicker) {
      const handleFile = (file: File) => {
        const reader = new FileReader();
        reader.onload = () => {
          const text = typeof reader.result === "string" ? reader.result : "";
          loadJsonText(text, file.name);
        };
        reader.readAsText(file);
      };

      dropzone.addEventListener("click", () => filePicker.click());
      dropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          filePicker.click();
        }
      });
      dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
      });
      dropzone.addEventListener("dragleave", () => {
        dropzone.classList.remove("dragover");
      });
      dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
        const file = e.dataTransfer?.files?.[0];
        if (file) {
          handleFile(file);
        }
      });
      filePicker.addEventListener("change", () => {
        const file = filePicker.files?.[0];
        if (file) {
          handleFile(file);
        }
      });
    }

    // Wire actions
    root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.action;
        if (action === "toggle-theme") {
          state.theme = state.theme === "dark" ? "light" : "dark";
          render();
        } else if (action === "load-pasted") {
          loadJsonText(state.rawInput, "Pasted JSON");
        } else if (action === "format-pasted") {
          try {
            const parsed = JSON.parse(state.rawInput);
            state.rawInput = JSON.stringify(parsed, null, 2);
            state.validationErrors = [];
          } catch (err) {
            state.validationErrors = [
              `Cannot format invalid JSON: ${err instanceof Error ? err.message : "Syntax error"}`,
            ];
          }
          render();
        } else if (action === "clear-pasted") {
          state.rawInput = "";
          state.validationErrors = [];
          render();
        } else if (action === "dismiss-error") {
          state.validationErrors = [];
          render();
        } else if (action === "compare-cassette") {
          try {
            const parsed = JSON.parse(state.actualCassetteInput);
            const validated = validateCassetteV1(parsed);
            if (!validated.valid) {
              state.validationErrors = validated.errors.map(
                (err) => `Actual Cassette: ${err}`
              );
            } else {
              state.validationErrors = [];
              state.customActualCassette = validated.data;
            }
          } catch (err) {
            state.validationErrors = [
              `Actual Cassette JSON error: ${err instanceof Error ? err.message : "Syntax error"}`,
            ];
          }
          render();
        } else if (action === "clear-compare") {
          state.actualCassetteInput = "";
          state.customActualCassette = null;
          state.validationErrors = [];
          render();
        } else if (action === "copy-markdown") {
          void copyText(generateMarkdownSummary(state.artifact), "Markdown");
        } else if (action === "copy-svg") {
          const svg = generateSvgBadge(
            buildBadgeSpecFromArtifact(state.artifact, state.badgeLabel)
          );
          void copyText(svg, "SVG");
        } else if (action === "download-svg") {
          const svg = generateSvgBadge(
            buildBadgeSpecFromArtifact(state.artifact, state.badgeLabel)
          );
          const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "evalvcr-badge.svg";
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          state.copyStatus = "Downloaded evalvcr-badge.svg";
          render();
        }
      });
    });
  };

  render();
}
