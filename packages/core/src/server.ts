// packages/core/src/server.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | local zero-dependency Web UI & JSON API server

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, join, resolve } from "node:path";
import { validateCassetteV1 } from "./schemas.js";
import { createLocalStorage } from "./storage/index.js";
import type { CassetteV1, EvalStorage } from "./types.js";

export interface StartServerOptions {
  host?: string;
  port?: number;
  storageDir?: string;
  cassetteDir?: string;
}

export interface EvalServerHandle {
  url: string;
  host: string;
  port: number;
  server: Server;
  close: () => Promise<void>;
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>evalvcr — Local Evaluation & Cassette Dashboard</title>
  <style>
    :root {
      --bg: #0b0f17;
      --panel: #121826;
      --border: #1f2937;
      --text: #e5e7eb;
      --muted: #9ca3af;
      --accent: #38bdf8;
      --pass: #22c55e;
      --fail: #ef4444;
      --warn: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    header {
      padding: 16px 24px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: var(--panel);
    }
    h1 { margin: 0; font-size: 18px; letter-spacing: 0.02em; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
    }
    .passed { background: rgba(34,197,94,0.18); color: var(--pass); }
    .failed { background: rgba(239,68,68,0.18); color: var(--fail); }
    .error { background: rgba(245,158,11,0.18); color: var(--warn); }
    main {
      display: grid;
      grid-template-columns: 320px 1fr;
      gap: 16px;
      padding: 16px 24px;
      max-width: 1400px;
      margin: 0 auto;
    }
    @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
    }
    .card h2 { margin: 0 0 12px; font-size: 14px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    ul { list-style: none; padding: 0; margin: 0; }
    li.item {
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 8px;
      cursor: pointer;
      transition: border-color 0.15s;
    }
    li.item:hover, li.item.active { border-color: var(--accent); }
    .meta { font-size: 12px; color: var(--muted); }
    pre {
      background: #070a10;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      overflow-x: auto;
      font-size: 12px;
      color: #cbd5e1;
    }
    .tabs { display: flex; gap: 8px; margin-bottom: 12px; }
    button.tab {
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--border);
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
    }
    button.tab.active { color: var(--text); border-color: var(--accent); background: rgba(56,189,248,0.1); }
  </style>
</head>
<body>
  <header>
    <h1>evalvcr <span class="meta">Local Evaluation &amp; Cassette Inspector</span></h1>
    <button class="tab active" id="refreshBtn">Refresh</button>
  </header>
  <main>
    <section>
      <div class="card" style="margin-bottom: 16px;">
        <h2>Eval Runs</h2>
        <ul id="runsList"><li class="meta">Loading...</li></ul>
      </div>
      <div class="card">
        <h2>Cassettes</h2>
        <ul id="cassettesList"><li class="meta">Loading...</li></ul>
      </div>
    </section>
    <section class="card">
      <div class="tabs">
        <button class="tab active" id="viewPrettyBtn">Summary</button>
        <button class="tab" id="viewRawBtn">Raw JSON</button>
      </div>
      <div id="detailPane"><p class="meta">Select a run or cassette to inspect.</p></div>
    </section>
  </main>
  <script>
    let currentData = null;
    let viewMode = "pretty";
    const runsList = document.getElementById("runsList");
    const cassettesList = document.getElementById("cassettesList");
    const detailPane = document.getElementById("detailPane");

    function esc(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    function renderDetail() {
      if (!currentData) {
        detailPane.innerHTML = '<p class="meta">Select a run or cassette to inspect.</p>';
        return;
      }
      if (viewMode === "raw") {
        detailPane.innerHTML = "<pre>" + esc(JSON.stringify(currentData, null, 2)) + "</pre>";
        return;
      }
      if (currentData.schemaVersion === "evalvcr.report.v1") {
        const s = currentData.summary || {};
        let html = '<h3>Run ' + esc(currentData.runId) + ' <span class="badge ' + esc(currentData.status) + '">' + esc(currentData.status) + '</span></h3>';
        html += '<p class="meta">Mode: ' + esc(currentData.mode) + ' | Avg Score: ' + ((s.averageScore || 0) * 100).toFixed(1) + '% | Cases: ' + s.casesPassed + '/' + s.casesTotal + ' | Findings: ' + s.findingsCount + '</p>';
        for (const suite of currentData.suites || []) {
          html += '<div style="margin-top:12px"><strong>' + esc(suite.name) + '</strong> <span class="meta">(' + ((suite.averageScore || 0) * 100).toFixed(1) + '%)</span>';
          for (const tc of suite.cases || []) {
            html += '<div style="margin:6px 0 6px 12px;padding:8px;border-left:2px solid ' + (tc.passed ? 'var(--pass)' : 'var(--fail)') + '">';
            html += '<div>' + esc(tc.name) + ' — ' + ((tc.averageScore || 0) * 100).toFixed(1) + '%</div>';
            html += '<div class="meta">' + (tc.trials || []).length + ' trial(s), ' + tc.durationMs + 'ms</div>';
            html += '</div>';
          }
          html += '</div>';
        }
        detailPane.innerHTML = html;
      } else {
        let html = '<h3>Cassette: ' + esc(currentData.name) + '</h3>';
        html += '<p class="meta">Interactions: ' + (currentData.interactions || []).length + ' | Redacted: ' + (currentData.scrubbing?.redactedCount || 0) + '</p>';
        for (const ix of currentData.interactions || []) {
          html += '<div style="margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:8px">';
          html += '<div><strong>#' + ix.seq + ' ' + esc(ix.kind) + '</strong> (' + esc(ix.provider) + ') — ' + ix.durationMs + 'ms</div>';
          html += '<div class="meta">Target: ' + esc(ix.request?.target || '') + '</div>';
          html += '<div class="meta">Fingerprint: ' + esc(ix.fingerprint) + '</div>';
          html += '</div>';
        }
        detailPane.innerHTML = html;
      }
    }

    async function loadAll() {
      const [runsRes, casRes] = await Promise.all([fetch("/api/runs"), fetch("/api/cassettes")]);
      const runsData = await runsRes.json();
      const casData = await casRes.json();
      const runs = runsData.runs || [];
      const cassettes = casData.cassettes || [];
      runsList.innerHTML = runs.length ? "" : '<li class="meta">No eval runs recorded yet.</li>';
      for (const r of runs) {
        const li = document.createElement("li");
        li.className = "item";
        li.innerHTML = '<div><span class="badge ' + esc(r.status) + '">' + esc(r.status) + '</span> <strong>' + ((r.averageScore || 0) * 100).toFixed(1) + '%</strong></div><div class="meta">' + esc(r.createdAt) + '</div>';
        li.onclick = async () => {
          const res = await fetch("/api/runs/" + encodeURIComponent(r.runId));
          currentData = await res.json();
          renderDetail();
        };
        runsList.appendChild(li);
      }
      cassettesList.innerHTML = cassettes.length ? "" : '<li class="meta">No cassettes found.</li>';
      for (const c of cassettes) {
        const li = document.createElement("li");
        li.className = "item";
        li.innerHTML = '<div><strong>' + esc(c.name) + '</strong></div><div class="meta">' + c.interactionCount + ' interaction(s)</div>';
        li.onclick = async () => {
          const res = await fetch("/api/cassettes/" + encodeURIComponent(c.file));
          currentData = await res.json();
          renderDetail();
        };
        cassettesList.appendChild(li);
      }
    }

    document.getElementById("refreshBtn").onclick = loadAll;
    document.getElementById("viewPrettyBtn").onclick = () => { viewMode = "pretty"; renderDetail(); };
    document.getElementById("viewRawBtn").onclick = () => { viewMode = "raw"; renderDetail(); };
    loadAll();
  </script>
</body>
</html>
`;

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

interface CassetteSummary {
  file: string;
  name: string;
  interactionCount: number;
  redactedCount: number;
  updatedAt: string;
}

function listCassettes(cassetteDir: string): CassetteSummary[] {
  if (!existsSync(cassetteDir)) {
    return [];
  }
  const entries = readdirSync(cassetteDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const out: CassetteSummary[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }
    try {
      const raw = JSON.parse(
        readFileSync(join(cassetteDir, entry.name), "utf8")
      ) as unknown;
      const validated = validateCassetteV1(raw);
      if (validated.valid) {
        const c = validated.data;
        out.push({
          file: entry.name,
          name: c.name,
          interactionCount: c.interactions.length,
          redactedCount: c.scrubbing.redactedCount,
          updatedAt: c.updatedAt,
        });
      }
    } catch {
      // Skip unreadable/invalid cassette files
    }
  }
  return out;
}

function readCassetteByName(
  cassetteDir: string,
  nameOrFile: string
): CassetteV1 | null {
  if (!existsSync(cassetteDir)) {
    return null;
  }
  const safeName = basename(decodeURIComponent(nameOrFile));
  const candidates = safeName.endsWith(".json")
    ? [safeName]
    : [`${safeName}.evalvcr.json`, `${safeName}.json`, safeName];

  const baseDir = resolve(cassetteDir);
  for (const cand of candidates) {
    const full = resolve(baseDir, cand);
    if (!full.startsWith(baseDir) || !existsSync(full)) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(full, "utf8")) as unknown;
      const validated = validateCassetteV1(parsed);
      if (validated.valid) {
        return validated.data;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function startServer(
  options: StartServerOptions = {}
): Promise<EvalServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4310;
  const storageDir = options.storageDir ?? ".evalvcr";
  const cassetteDir = options.cassetteDir ?? join(storageDir, "cassettes");

  const storage: EvalStorage = await createLocalStorage(storageDir);

  const server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const method = (req.method ?? "GET").toUpperCase();
        const urlObj = new URL(req.url ?? "/", `http://${host}`);
        const pathname = urlObj.pathname;

        if (method === "GET" && pathname === "/") {
          sendHtml(res, 200, DASHBOARD_HTML);
          return;
        }

        if (method === "GET" && pathname === "/api/health") {
          sendJson(res, 200, {
            ok: true,
            service: "evalvcr",
            timestamp: new Date().toISOString(),
          });
          return;
        }

        if (method === "GET" && pathname === "/api/runs") {
          const limitParam = urlObj.searchParams.get("limit");
          const branchParam = urlObj.searchParams.get("branch") ?? undefined;
          const limit = limitParam ? Number(limitParam) : undefined;
          const runs = await storage.listRuns({
            ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
            ...(branchParam ? { branch: branchParam } : {}),
          });
          sendJson(res, 200, { runs });
          return;
        }

        if (method === "GET" && pathname.startsWith("/api/runs/")) {
          const runId = decodeURIComponent(
            pathname.slice("/api/runs/".length)
          );
          const run = await storage.getRun(runId);
          if (!run) {
            sendJson(res, 404, { error: `Run not found: ${runId}` });
            return;
          }
          sendJson(res, 200, run);
          return;
        }

        if (method === "GET" && pathname === "/api/cassettes") {
          const cassettes = listCassettes(cassetteDir);
          sendJson(res, 200, { cassettes });
          return;
        }

        if (method === "GET" && pathname.startsWith("/api/cassettes/")) {
          const name = pathname.slice("/api/cassettes/".length);
          const cassette = readCassetteByName(cassetteDir, name);
          if (!cassette) {
            sendJson(res, 404, { error: `Cassette not found: ${name}` });
            return;
          }
          sendJson(res, 200, cassette);
          return;
        }

        sendJson(res, 404, { error: "Not found" });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  );

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolveListen();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });

  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr !== null ? addr.port : port;
  const actualHost =
    typeof addr === "object" && addr !== null && addr.address !== "::"
      ? addr.address
      : host;
  const url = `http://${actualHost}:${actualPort}`;

  const close = async (): Promise<void> => {
    server.closeAllConnections?.();
    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((err) => {
        if (err) {
          rejectClose(err);
        } else {
          resolveClose();
        }
      });
    });
    await storage.close();
  };

  return {
    url,
    host: actualHost,
    port: actualPort,
    server,
    close,
  };
}
