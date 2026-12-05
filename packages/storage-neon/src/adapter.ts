// packages/storage-neon/src/adapter.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | Neon Postgres EvalStorage adapter

import type { EvalStorage, ReportStatus, ReportV1, RunSummaryRecord, VCRMode } from "evalvcr/types";
import { resolveBranchContext, type BranchContext } from "./branch.js";
import { NEON_SCHEMA_SQL } from "./schema.js";

export interface SqlQueryResult<TRow = Record<string, unknown>> {
  rows: TRow[];
  rowCount?: number;
}

export interface SqlExecutor {
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<SqlQueryResult<TRow>>;
  close?(): Promise<void>;
}

export interface NeonHttpExecutorOptions {
  connectionString: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

export interface NeonStorageAdapterOptions {
  executor?: SqlExecutor;
  connectionString?: string;
  branch?: string;
  gitSha?: string;
  scopeToBranch?: boolean;
  autoInit?: boolean;
  env?: Record<string, string | undefined>;
}

interface RunSummaryRow {
  run_id: string;
  created_at: string | Date;
  status: ReportStatus;
  mode: VCRMode;
  average_score: number | string;
  pass_rate: number | string;
  duration_ms: number | string;
  cases_total: number | string;
  cases_passed: number | string;
  findings_count: number | string;
  branch: string;
  git_sha: string | null;
}

function resolveHttpEndpoint(connectionString: string, explicitEndpoint?: string): string {
  if (explicitEndpoint) {
    const parsed = new URL(explicitEndpoint);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !isLocal) {
      throw new Error("Neon HTTP SQL endpoint must use HTTPS.");
    }
    return parsed.toString();
  }
  let parsedConn: URL;
  try {
    parsedConn = new URL(connectionString);
  } catch {
    throw new Error("Invalid Neon connectionString URL.");
  }
  if (!parsedConn.hostname || !/^postgres(?:ql)?:$/.test(parsedConn.protocol)) {
    throw new Error("Neon connectionString must use postgres:// or postgresql://.");
  }
  return `https://${parsedConn.hostname}/sql`;
}

export function createHttpSqlExecutor(options: NeonHttpExecutorOptions): SqlExecutor {
  const endpoint = resolveHttpEndpoint(options.connectionString, options.endpoint);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Global fetch is unavailable; provide fetchImpl.");
  }

  return {
    async query<TRow = Record<string, unknown>>(
      sql: string,
      params: unknown[] = []
    ): Promise<SqlQueryResult<TRow>> {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Neon-Connection-String": options.connectionString,
        },
        body: JSON.stringify({ query: sql, params }),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(`Neon HTTP SQL error (${response.status}): ${text || response.statusText}`);
      }
      const payload = (await response.json()) as {
        rows?: TRow[];
        rowCount?: number;
      };
      return {
        rows: Array.isArray(payload.rows) ? payload.rows : [],
        rowCount: payload.rowCount,
      };
    },
  };
}

export class NeonStorageAdapter implements EvalStorage {
  private readonly executor: SqlExecutor;
  private readonly autoInit: boolean;
  private readonly scopeToBranch: boolean;
  private initialized = false;
  readonly branchContext: BranchContext;

  constructor(options: NeonStorageAdapterOptions) {
    if (options.executor) {
      this.executor = options.executor;
    } else if (options.connectionString) {
      this.executor = createHttpSqlExecutor({ connectionString: options.connectionString });
    } else {
      throw new Error("NeonStorageAdapter requires either an executor or connectionString.");
    }
    this.autoInit = options.autoInit ?? false;
    this.scopeToBranch = options.scopeToBranch ?? false;
    this.branchContext = resolveBranchContext(
      { branch: options.branch, gitSha: options.gitSha },
      options.env
    );
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const statements = NEON_SCHEMA_SQL.split(/;\s*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const stmt of statements) {
      await this.executor.query(stmt);
    }
    this.initialized = true;
  }

  async saveRun(report: ReportV1): Promise<void> {
    if (this.autoInit && !this.initialized) {
      await this.init();
    }
    const branch = report.runtime.branch ?? this.branchContext.branch;
    const gitSha = report.runtime.gitSha ?? this.branchContext.gitSha ?? null;
    const sql = `
INSERT INTO evalvcr_runs (
  run_id, branch, git_sha, status, mode,
  average_score, pass_rate, duration_ms,
  cases_total, cases_passed, findings_count,
  created_at, report_json
) VALUES (
  $1, $2, $3, $4, $5,
  $6, $7, $8,
  $9, $10, $11,
  $12, $13::jsonb
)
ON CONFLICT (run_id) DO UPDATE SET
  branch = EXCLUDED.branch,
  git_sha = EXCLUDED.git_sha,
  status = EXCLUDED.status,
  mode = EXCLUDED.mode,
  average_score = EXCLUDED.average_score,
  pass_rate = EXCLUDED.pass_rate,
  duration_ms = EXCLUDED.duration_ms,
  cases_total = EXCLUDED.cases_total,
  cases_passed = EXCLUDED.cases_passed,
  findings_count = EXCLUDED.findings_count,
  created_at = EXCLUDED.created_at,
  report_json = EXCLUDED.report_json`.trim();

    await this.executor.query(sql, [
      report.runId,
      branch,
      gitSha,
      report.status,
      report.mode,
      report.summary.averageScore,
      report.summary.passRate,
      Math.round(report.durationMs),
      report.summary.casesTotal,
      report.summary.casesPassed,
      report.summary.findingsCount,
      report.createdAt,
      JSON.stringify(report),
    ]);
  }

  async getRun(runId: string): Promise<ReportV1 | null> {
    const res = await this.executor.query<{ report_json: ReportV1 | string }>(
      "SELECT report_json FROM evalvcr_runs WHERE run_id = $1 LIMIT 1",
      [runId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return typeof row.report_json === "string"
      ? (JSON.parse(row.report_json) as ReportV1)
      : row.report_json;
  }

  async listRuns(opts?: { limit?: number; branch?: string }): Promise<RunSummaryRecord[]> {
    const limit = Math.max(1, Math.min(500, Math.floor(opts?.limit ?? 50)));
    const branchFilter = opts?.branch ?? (this.scopeToBranch ? this.branchContext.branch : undefined);

    const sql = branchFilter !== undefined
      ? `SELECT run_id, created_at, status, mode, average_score, pass_rate, duration_ms, cases_total, cases_passed, findings_count, branch, git_sha
FROM evalvcr_runs
WHERE branch = $1
ORDER BY created_at DESC
LIMIT $2`
      : `SELECT run_id, created_at, status, mode, average_score, pass_rate, duration_ms, cases_total, cases_passed, findings_count, branch, git_sha
FROM evalvcr_runs
ORDER BY created_at DESC
LIMIT $1`;

    const params = branchFilter !== undefined ? [branchFilter, limit] : [limit];
    const res = await this.executor.query<RunSummaryRow>(sql, params);

    return res.rows.map((row) => ({
      runId: row.run_id,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      status: row.status,
      mode: row.mode,
      averageScore: Number(row.average_score),
      passRate: Number(row.pass_rate),
      durationMs: Number(row.duration_ms),
      casesTotal: Number(row.cases_total),
      casesPassed: Number(row.cases_passed),
      findingsCount: Number(row.findings_count),
      branch: row.branch,
      ...(row.git_sha ? { gitSha: row.git_sha } : {}),
    }));
  }

  async close(): Promise<void> {
    await this.executor.close?.();
  }
}
