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
  <title>evalvcr — Local Evaluation & Cassette Inspector</title>
  <style>
    :root {
      --bg: #09090b;
      --surface-1: #0f0f12;
      --surface-2: #141418;
      --surface-3: #1b1b21;
      --border: #232329;
      --border-strong: #32323c;
      --text: #f4f4f5;
      --secondary: #a1a1aa;
      --muted: #71717a;
      --accent: #10b981;
      --accent-soft: rgba(16, 185, 129, 0.12);
      --pass: #10b981;
      --fail: #f43f5e;
      --warn: #f59e0b;
      --mono: "JetBrains Mono", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      --sans: "Inter", "Geist", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--sans);
      font-size: 13.5px;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    header {
      height: 52px;
      padding: 0 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: var(--surface-1);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo {
      width: 26px; height: 26px; border-radius: 7px;
      background: var(--surface-2); border: 1px solid var(--border-strong);
      display: grid; place-items: center; color: var(--accent);
    }
    h1 { margin: 0; font-size: 14.5px; font-weight: 700; letter-spacing: -0.02em; }
    .crumb { color: var(--muted); font-weight: 400; margin-left: 6px; font-size: 13px; }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 5px;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      font-variant-numeric: tabular-nums;
    }
    .passed { background: rgba(16, 185, 129, 0.14); color: var(--pass); }
    .failed { background: rgba(244, 63, 94, 0.14); color: var(--fail); }
    .error { background: rgba(245, 158, 11, 0.14); color: var(--warn); }
    main {
      display: grid;
      grid-template-columns: 320px minmax(0, 1fr);
      min-height: calc(100vh - 52px);
      max-width: 1480px;
      margin: 0 auto;
    }
    @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
    aside {
      border-right: 1px solid var(--border);
      background: var(--surface-1);
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .section-label {
      margin: 0 0 8px;
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
    li.item {
      padding: 9px 11px;
      border: 1px solid var(--border);
      border-left: 2px solid transparent;
      background: var(--surface-2);
      border-radius: 7px;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease;
    }
    li.item:hover { background: var(--surface-3); border-color: var(--border-strong); }
    li.item.active { background: var(--surface-3); border-color: var(--border-strong); border-left-color: var(--accent); }
    .meta { font-size: 11.5px; color: var(--muted); font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .workspace-pane { padding: 16px 20px; min-width: 0; }
    .tabs {
      display: flex; gap: 4px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }
    button.tab {
      background: transparent;
      color: var(--secondary);
      border: none;
      border-bottom: 2px solid transparent;
      padding: 8px 12px;
      cursor: pointer;
      font-size: 12.5px;
      font-weight: 500;
    }
    button.tab:hover { color: var(--text); }
    button.tab.active { color: var(--text); border-bottom-color: var(--accent); font-weight: 600; }
    button.btn {
      background: var(--surface-2);
      color: var(--text);
      border: 1px solid var(--border);
      padding: 6px 11px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12.5px;
      font-weight: 500;
    }
    button.btn:hover { background: var(--surface-3); border-color: var(--border-strong); }
    .kpi-row {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      border: 1px solid var(--border); border-radius: 8px; overflow: hidden;
      background: var(--surface-1); margin-bottom: 14px;
    }
    .kpi-cell { padding: 10px 12px; border-right: 1px solid var(--border); }
    .kpi-cell:last-child { border-right: none; }
    .kpi-val { font-family: var(--mono); font-size: 16px; font-weight: 600; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .card-row {
      margin: 8px 0; padding: 10px 12px;
      border: 1px solid var(--border); border-radius: 8px;
      background: var(--surface-1);
    }
    pre {
      background: var(--surface-1);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      overflow-x: auto;
      font-family: var(--mono);
      font-size: 12px;
      line-height: 1.55;
      color: #d4d4d8;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="logo">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="3"/><circle cx="8.5" cy="12" r="2.2"/><circle cx="15.5" cy="12" r="2.2"/><line x1="10.7" y1="12" x2="13.3" y2="12"/></svg>
      </div>
      <h1>evalvcr <span class="crumb">/ Local Inspector</span></h1>
    </div>
    <button class="btn" id="refreshBtn">Refresh</button>
  </header>
  <main>
    <aside>
      <div>
        <h2 class="section-label">Eval Runs</h2>
        <ul id="runsList"><li class="meta">Loading...</li></ul>
      </div>
      <div>
        <h2 class="section-label">Cassettes</h2>
        <ul id="cassettesList"><li class="meta">Loading...</li></ul>
      </div>
    </aside>
    <section class="workspace-pane">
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
    let activeKey = "";
    const runsList = document.getElementById("runsList");
    const cassettesList = document.getElementById("cassettesList");
    const detailPane = document.getElementById("detailPane");
    const viewPrettyBtn = document.getElementById("viewPrettyBtn");
    const viewRawBtn = document.getElementById("viewRawBtn");

    function esc(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    function syncTabs() {
      viewPrettyBtn.classList.toggle("active", viewMode === "pretty");
      viewRawBtn.classList.toggle("active", viewMode === "raw");
    }

    function renderDetail() {
      syncTabs();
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
        let html = '<h3 style="margin:0 0 10px">Run ' + esc(currentData.runId) + ' <span class="badge ' + esc(currentData.status) + '">' + esc(currentData.status) + '</span></h3>';
        html += '<div class="kpi-row">'
          + '<div class="kpi-cell"><div class="meta">MODE</div><div class="kpi-val">' + esc(currentData.mode) + '</div></div>'
          + '<div class="kpi-cell"><div class="meta">AVG SCORE</div><div class="kpi-val">' + ((s.averageScore || 0) * 100).toFixed(1) + '%</div></div>'
          + '<div class="kpi-cell"><div class="meta">CASES</div><div class="kpi-val">' + (s.casesPassed || 0) + '/' + (s.casesTotal || 0) + '</div></div>'
          + '<div class="kpi-cell"><div class="meta">FINDINGS</div><div class="kpi-val">' + (s.findingsCount || 0) + '</div></div>'
          + '</div>';
        for (const suite of currentData.suites || []) {
          html += '<div style="margin-top:12px"><strong>' + esc(suite.name) + '</strong> <span class="meta">(' + ((suite.averageScore || 0) * 100).toFixed(1) + '%)</span>';
          for (const tc of suite.cases || []) {
            html += '<div class="card-row" style="border-left:2px solid ' + (tc.passed ? 'var(--pass)' : 'var(--fail)') + '">';
            html += '<div>' + esc(tc.name) + ' — <span class="meta">' + ((tc.averageScore || 0) * 100).toFixed(1) + '%</span></div>';
            html += '<div class="meta">' + (tc.trials || []).length + ' trial(s) · ' + tc.durationMs + ' ms</div>';
            html += '</div>';
          }
          html += '</div>';
        }
        detailPane.innerHTML = html;
      } else {
        let html = '<h3 style="margin:0 0 8px">Cassette: ' + esc(currentData.name) + '</h3>';
        html += '<p class="meta">Interactions: ' + (currentData.interactions || []).length + ' · Redacted: ' + (currentData.scrubbing?.redactedCount || 0) + '</p>';
        for (const ix of currentData.interactions || []) {
          html += '<div class="card-row">';
          html += '<div><strong>#' + ix.seq + ' ' + esc(ix.kind) + '</strong> <span class="meta">(' + esc(ix.provider) + ') · ' + ix.durationMs + ' ms</span></div>';
          html += '<div class="meta">Target: ' + esc(ix.request?.target || '') + '</div>';
          html += '<div class="meta">SHA-256: ' + esc(ix.fingerprint) + '</div>';
          html += '</div>';
        }
        detailPane.innerHTML = html;
      }
    }

    function markActive(key) {
      activeKey = key;
      document.querySelectorAll("li.item").forEach((el) => {
        el.classList.toggle("active", el.dataset.key === activeKey);
      });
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
        li.dataset.key = "run:" + r.runId;
        li.innerHTML = '<div><span class="badge ' + esc(r.status) + '">' + esc(r.status) + '</span> <strong style="font-family:var(--mono)">' + ((r.averageScore || 0) * 100).toFixed(1) + '%</strong></div><div class="meta">' + esc(r.createdAt) + '</div>';
        li.onclick = async () => {
          markActive(li.dataset.key);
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
        li.dataset.key = "cas:" + c.file;
        li.innerHTML = '<div><strong>' + esc(c.name) + '</strong></div><div class="meta">' + c.interactionCount + ' interaction(s)</div>';
        li.onclick = async () => {
          markActive(li.dataset.key);
          const res = await fetch("/api/cassettes/" + encodeURIComponent(c.file));
          currentData = await res.json();
          renderDetail();
        };
        cassettesList.appendChild(li);
      }
      if (activeKey) markActive(activeKey);
    }

    document.getElementById("refreshBtn").onclick = loadAll;
    viewPrettyBtn.onclick = () => { viewMode = "pretty"; renderDetail(); };
    viewRawBtn.onclick = () => { viewMode = "raw"; renderDetail(); };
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
