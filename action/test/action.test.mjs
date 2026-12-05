// action/test/action.test.mjs
// language: JavaScript (ESM) | runtime: Node >= 20 | unit & subprocess tests for GitHub Action helpers

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  PR_COMMENT_MARKER,
  computeOutputs,
  parseReport,
  renderMarkdownSummary,
  reportToSarif,
  shouldFail,
  upsertStickyPrComment,
} from "../lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ACTION_DIR = resolve(__dirname, "..");

function makeSampleReport(overrides = {}) {
  return {
    schemaVersion: "evalvcr.report.v1",
    runId: "run_123",
    createdAt: "2026-12-06T00:00:00.000Z",
    durationMs: 42,
    mode: "replay",
    runtime: {
      language: "typescript",
      version: "0.1.0",
    },
    threshold: 0.7,
    status: "passed",
    exitCode: 0,
    summary: {
      suitesTotal: 1,
      suitesPassed: 1,
      casesTotal: 2,
      casesPassed: 2,
      casesFailed: 0,
      trialsTotal: 2,
      averageScore: 0.925,
      passRate: 1,
      totalDurationMs: 42,
      totalTokens: 120,
      totalCostUsd: 0.0012,
      findingsCount: 0,
      findingsBySeverity: {
        error: 0,
        warning: 0,
        info: 0,
      },
    },
    suites: [
      {
        id: "suite_1",
        name: "mcp-weather-eval",
        file: "evals/weather.eval.ts",
        threshold: 0.7,
        averageScore: 0.925,
        passed: true,
        durationMs: 42,
        cases: [],
      },
    ],
    findings: [],
    ...overrides,
  };
}

test("parseReport validates evalvcr.report.v1 and rejects invalid schema", () => {
  const valid = makeSampleReport();
  const parsed = parseReport(JSON.stringify(valid));
  assert.equal(parsed.runId, "run_123");

  assert.throws(
    () => parseReport(JSON.stringify({ schemaVersion: "wrong" })),
    /Unsupported report schemaVersion/
  );
  assert.throws(() => parseReport("not-json"), /Invalid evalvcr report JSON/);
});

test("reportToSarif emits valid SARIF 2.1.0 with severity mapping", () => {
  const report = makeSampleReport({
    status: "failed",
    exitCode: 1,
    summary: {
      ...makeSampleReport().summary,
      findingsCount: 2,
      findingsBySeverity: { error: 1, warning: 1, info: 0 },
    },
    findings: [
      {
        ruleId: "evalvcr/pii-leak",
        severity: "error",
        message: "PII detected in output",
        file: "evals/weather.eval.ts",
        remediation: "Scrub PII before returning response.",
      },
      {
        ruleId: "evalvcr/prompt-injection",
        severity: "warning",
        message: "Prompt injection phrase observed",
        remediation: "Sanitize untrusted tool output.",
      },
    ],
  });

  const sarif = reportToSarif(report);
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, "evalvcr");
  assert.equal(sarif.runs[0].results.length, 2);
  assert.equal(sarif.runs[0].results[0].level, "error");
  assert.equal(
    sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
    "evals/weather.eval.ts"
  );
  assert.equal(sarif.runs[0].results[1].level, "warning");
  assert.equal(
    sarif.runs[0].results[1].locations[0].physicalLocation.artifactLocation.uri,
    "evalvcr.report.json"
  );
});

test("computeOutputs and renderMarkdownSummary produce expected metadata", () => {
  const report = makeSampleReport();
  const outputs = computeOutputs(report, "/tmp/evalvcr.sarif");
  assert.deepEqual(outputs, {
    passed: "true",
    score: "0.925",
    "findings-count": "0",
    "sarif-file": "/tmp/evalvcr.sarif",
  });

  const md = renderMarkdownSummary(report);
  assert.ok(md.includes(PR_COMMENT_MARKER));
  assert.ok(md.includes("mcp-weather-eval"));
  assert.ok(md.includes("92.5%"));
});

test("shouldFail enforces fail-on=off|error|warning accurately", () => {
  const cleanPass = makeSampleReport();
  assert.equal(shouldFail(cleanPass, "off").fail, false);
  assert.equal(shouldFail(cleanPass, "error").fail, false);
  assert.equal(shouldFail(cleanPass, "warning").fail, false);

  const failedRun = makeSampleReport({ status: "failed", exitCode: 1 });
  assert.equal(shouldFail(failedRun, "off").fail, false);
  assert.equal(shouldFail(failedRun, "error").fail, true);
  assert.equal(shouldFail(failedRun, "warning").fail, true);

  const warningFinding = makeSampleReport({
    findings: [
      {
        ruleId: "evalvcr/prompt-injection",
        severity: "warning",
        message: "Suspicious instruction",
        remediation: "Validate tool output.",
      },
    ],
  });
  assert.equal(shouldFail(warningFinding, "error").fail, false);
  assert.equal(shouldFail(warningFinding, "warning").fail, true);

  assert.throws(() => shouldFail(cleanPass, "bogus"), /Invalid fail-on value/);
});

test("upsertStickyPrComment creates when absent and patches when marker exists", async () => {
  const calls = [];
  const createFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body });
    if (!init.method || init.method === "GET") {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => ({ id: 99 }) };
  };

  const created = await upsertStickyPrComment({
    repository: "evalvcr/evalvcr",
    prNumber: 12,
    token: "tok",
    body: `${PR_COMMENT_MARKER}\nHello`,
    fetchImpl: createFetch,
  });
  assert.equal(created.action, "created");
  assert.equal(calls[1].method, "POST");

  calls.length = 0;
  const updateFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body });
    if (!init.method || init.method === "GET") {
      return {
        ok: true,
        json: async () => [{ id: 55, body: `old\n${PR_COMMENT_MARKER}` }],
      };
    }
    return { ok: true, json: async () => ({ id: 55 }) };
  };

  const updated = await upsertStickyPrComment({
    repository: "evalvcr/evalvcr",
    prNumber: 12,
    token: "tok",
    body: `${PR_COMMENT_MARKER}\nUpdated`,
    fetchImpl: updateFetch,
  });
  assert.equal(updated.action, "updated");
  assert.equal(updated.commentId, 55);
  assert.equal(calls[1].method, "PATCH");
  assert.ok(calls[1].url.endsWith("/issues/comments/55"));
});

test("Action entry scripts execute cleanly via Node subprocesses", () => {
  const dir = mkdtempSync(join(tmpdir(), "evalvcr-action-"));
  try {
    const reportPath = join(dir, "report.json");
    const outPath = join(dir, "github_output.txt");
    const summaryPath = join(dir, "step_summary.md");
    const sarifPath = join(dir, "evalvcr.sarif");

    writeFileSync(
      reportPath,
      JSON.stringify(
        makeSampleReport({
          status: "failed",
          exitCode: 1,
          summary: {
            ...makeSampleReport().summary,
            findingsCount: 1,
            findingsBySeverity: { error: 1, warning: 0, info: 0 },
          },
          findings: [
            {
              ruleId: "evalvcr/secret-leak",
              severity: "error",
              message: "Secret detected",
              remediation: "Scrub cassette.",
            },
          ],
        })
      )
    );

    const setRes = spawnSync(
      process.execPath,
      [join(ACTION_DIR, "set-outputs.mjs")],
      {
        env: {
          ...process.env,
          REPORT_JSON: reportPath,
          SARIF_FILE: sarifPath,
          GITHUB_OUTPUT: outPath,
        },
        encoding: "utf8",
      }
    );
    assert.equal(setRes.status, 0, setRes.stderr);

    const outputsText = readFileSync(outPath, "utf8");
    assert.ok(outputsText.includes("passed=false"));
    assert.ok(outputsText.includes("score=0.925"));
    assert.ok(outputsText.includes("findings-count=1"));

    const sarifJson = JSON.parse(readFileSync(sarifPath, "utf8"));
    assert.equal(sarifJson.version, "2.1.0");
    assert.equal(sarifJson.runs[0].results.length, 1);

    const sumRes = spawnSync(
      process.execPath,
      [join(ACTION_DIR, "write-summary.mjs")],
      {
        env: {
          ...process.env,
          REPORT_JSON: reportPath,
          GITHUB_STEP_SUMMARY: summaryPath,
        },
        encoding: "utf8",
      }
    );
    assert.equal(sumRes.status, 0, sumRes.stderr);
    const summaryText = readFileSync(summaryPath, "utf8");
    assert.ok(summaryText.includes("evalvcr Evaluation Report"));

    const offRes = spawnSync(
      process.execPath,
      [join(ACTION_DIR, "enforce-threshold.mjs")],
      {
        env: { ...process.env, REPORT_JSON: reportPath, FAIL_ON: "off" },
        encoding: "utf8",
      }
    );
    assert.equal(offRes.status, 0);

    const errRes = spawnSync(
      process.execPath,
      [join(ACTION_DIR, "enforce-threshold.mjs")],
      {
        env: { ...process.env, REPORT_JSON: reportPath, FAIL_ON: "error" },
        encoding: "utf8",
      }
    );
    assert.equal(errRes.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
