<div align="center">

# evalvcr

**Local-first AI-agent & MCP evaluation and deterministic VCR cassette testing suite.**

Record LLM, Claude Agent SDK, OpenAI, Vercel AI SDK, and MCP (`stdio` + Streamable HTTP) interactions once, scrub secrets and PII automatically before disk writes, and replay deterministically in TypeScript, Python (`pytest`), Docker, or GitHub Actions — with **zero** third-party runtime dependencies and **zero** telemetry.

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)
[![Python >= 3.10](https://img.shields.io/badge/python-%3E%3D3.10-3776ab.svg)](python/evalvcr/pyproject.toml)

**[Documentation](https://evalvcr.mintlify.site)** · **[Interactive Playground](https://evalvcr.vercel.app)** · **[npm](https://www.npmjs.com/package/evalvcr)** · **[Good First Issues](https://github.com/evalvcr/evalvcr/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)**

</div>

---

![evalvcr architecture diagram](docs/assets/evalvcr-architecture.svg)

## Why `evalvcr`?

Testing AI agents and Model Context Protocol (MCP) servers in CI breaks down when tests hit live model APIs: runs become flaky, slow, expensive, and unsafe to run on pull requests.

`evalvcr` solves this with **open, deterministic VCR cassettes (`evalvcr.cassette.v1`)** and **structured evaluation reports (`evalvcr.report.v1`)** that work identically across TypeScript and Python:

- **Zero External Runtime Dependencies:** `evalvcr`, `@evalvcr/scorers`, `@evalvcr/storage-neon`, `@evalvcr/playground`, and Python `evalvcr` run on Node `>= 20` / Python `>= 3.10` standard libraries alone.
- **Pre-Disk Secret & PII Scrubbing:** A deterministic 7-step ASCII scrubber redacts sensitive headers, PEM keys, database passwords, API/Bearer tokens, SSNs, Luhn-validated payment cards, and email addresses *before* writing cassettes and *before* hashing fingerprints.
- **Strict Drift Detection:** `strict` mode enforces exact `seq` ordering and canonical JSON (JCS-aligned) SHA-256 fingerprints, emitting field-level diffs when prompts, tools, or MCP params drift.
- **MCP + Multi-SDK Native:** Intercepts MCP Client & Server (`stdio` and Streamable HTTP JSON-RPC 2.0), Vercel AI SDK (`wrapAISDKModel`), Anthropic / Claude Agent SDK (`wrapAnthropic`, `wrapClaudeAgent`), OpenAI (`wrapOpenAI`), and `fetch` (`createVCRFetch`).
- **14 Atomic Deterministic Scorers + Security Guards:** Exact match, contains, JSON schema, Levenshtein similarity, tool-call accuracy/order, latency/token budgets, 5 deterministic security/integrity guards, and cached `llmJudge`.
- **Smooth `evalite` Migration:** Includes `evalvcr/evalite-compat` and `evalvcr migrate-evalite` (`--dry-run` / `--write`).

---

## Feature Comparison

| Capability | `evalvcr` | `evalite` | `mcp-evals` | `vitest-evals` |
| :--- | :---: | :---: | :---: | :---: |
| Deterministic VCR Cassette Replay (`record`/`replay`/`auto`/`strict`) | Yes | No | No | No |
| Pre-disk Secret & PII Scrubbing | Yes (7-step) | No | No | No |
| MCP `stdio` + Streamable HTTP JSON-RPC 2.0 Replay | Yes | No | Partial (live LLM) | No |
| Claude Agent SDK + Anthropic + OpenAI + Vercel AI SDK | Yes | AI SDK focus | MCP only | Custom |
| Local Zero-Config SQLite / JSON UI (`evalvcr serve`) | Yes | Separate server | No | No |
| Built-in Security & Integrity Guard Scorers + SARIF 2.1.0 | Yes | No | No | No |
| Cross-Language Python + `pytest` Companion (Same Schemas) | Yes | No | No | No |
| `evalite` Compatibility Layer & CLI Migrator | Yes | Native | No | No |

---

## Quick Start (TypeScript)

```bash
npm install -D evalvcr @evalvcr/scorers
```

Or clone this repository and run the offline MCP + LLM demo right away (zero API keys needed):

```bash
git clone https://github.com/evalvcr/evalvcr.git
cd evalvcr && pnpm install && pnpm build && pnpm demo
```

```text
evalvcr PASSED (mode=strict, threshold=0.7, duration=10.4ms)
Suites: 1/1 passed | Cases: 2/2 passed | Avg Score: 100.0% | Pass Rate: 100.0%

  [PASS] support-agent-mcp (examples/ts-agent-eval/agent.eval.mjs, avg=100.0%)
    ✓ refund-lookup-and-reply — score 100.0%
    ✓ general-policy-reply — score 100.0%
```

See [`examples/`](examples/) for runnable TypeScript and Python (`pytest`) demos.

Create `evals/agent.eval.mjs` (or `.ts` on Node `>= 22.6`):

```js
import { defineEval, wrapAISDKModel } from "evalvcr";
import { toolCallAccuracy, secretLeakGuard } from "@evalvcr/scorers";

defineEval("weather-agent", {
  mode: "auto", // records on first run, replays deterministically after
  scoreThreshold: 0.8,
  data: [
    {
      name: "fetches forecast",
      input: "What is the weather in Hanoi?",
      expected: { toolCalls: [{ name: "get_weather" }] },
    },
  ],
  scorers: [toolCallAccuracy(), secretLeakGuard()],
  async task(input, ctx) {
    const model = wrapAISDKModel(myModel, ctx.vcr);
    const res = await model.doGenerate({ prompt: input });
    return {
      text: res.text,
      toolCalls: res.toolCalls ?? [],
    };
  },
});
```

Run evaluations locally or in CI:

```bash
# Run with default replay/auto behavior
npx evalvcr run ./evals --mode auto

# Enforce strict sequence + fingerprint matching in CI
npx evalvcr run ./evals --mode strict --threshold 0.8 --fail-on error

# Open the built-in local Web UI (SQLite on Node 22.5+, JSON fallback on Node 20)
npx evalvcr serve --host 127.0.0.1 --port 4310
```

---

## Quick Start (Python & `pytest`)

`python/evalvcr` requires only Python `>= 3.10` stdlib (`pytest` is optional):

```bash
pip install evalvcr
```

```python
import pytest
from evalvcr import CassetteVCR, exact_match

@pytest.mark.evalvcr(mode="auto", cassette="weather-agent")
def test_agent_replay(evalvcr_cassette: CassetteVCR):
    interaction = evalvcr_cassette.interact(
        kind="llm.chat",
        provider="anthropic",
        request={"method": "POST", "target": "/v1/messages", "body": {"prompt": "hi"}},
        execute=lambda: {"response": {"status": 200, "sdk": {"text": "hello"}}},
    )
    assert exact_match()({"output": interaction["response"]["sdk"]["text"], "expected": "hello"})["score"] == 1.0
```

Run via `pytest` or `unittest`:

```bash
pytest --evalvcr-mode=strict --evalvcr-cassette-dir=.evalvcr/cassettes
python -m evalvcr run ./evals --mode replay
```

Cassettes recorded in TypeScript replay in Python and vice versa with identical JCS canonical JSON + SHA-256 fingerprints.

---

## CLI Reference

```text
evalvcr run [paths...] [options]
  --format <pretty|json|sarif|markdown>   Output format (default: pretty)
  --json                                  Alias for --format json
  --mode <record|replay|auto|strict>      VCR mode (default: replay)
  --threshold <0..1>                      Pass threshold override (default: 0.7)
  --fail-on <error|warning|off>           Exit non-zero on findings (default: error)
  --cassette-dir <dir>                    Cassette directory (default: .evalvcr/cassettes)
  --storage-dir <dir>                     Local SQLite/JSON storage directory (default: .evalvcr)
  --watch                                 Watch files and re-run on changes
  --output <file>                         Write formatted output to a file

evalvcr migrate-evalite [dir] [--dry-run|--write] [--native] [--format json|--json]
evalvcr serve [--host 127.0.0.1] [--port 4310] [--dir .evalvcr] [--cassette-dir <dir>]
evalvcr inspect <file.json> [--format pretty|json] [--json]
evalvcr scrub <cassette.json> [--write]
evalvcr export <report.json> --format <sarif|markdown|json> [--json] [--output <file>]
```

Exit codes: `0` = passed, `1` = evaluation threshold / drift / `--fail-on` failure, `2` = invalid CLI usage, missing file, or malformed schema (concise error on `stderr`, no stack trace).

---

## Packages & Companion Surfaces

| Component | Package / Path | Purpose |
| :--- | :--- | :--- |
| Core Engine & CLI | `evalvcr` (`packages/core`) | VCR engine, 7-step scrubber, runner, interceptors, storage, local Web UI, CLI |
| Atomic Scorers | `@evalvcr/scorers` (`packages/scorers`) | 14 atomic scorers (`exactMatch`, `contains`, `jsonSchema`, `toolCallAccuracy`, `toolCallOrder`, `latencyBudget`, `tokenCostBudget`, `levenshteinSimilarity`, 5 security/integrity guards, cached `llmJudge`) |
| Neon Adapter | `@evalvcr/storage-neon` (`packages/storage-neon`) | Optional Neon Postgres PR-branch history storage (`NEON_SCHEMA_SQL`, `NeonStorageAdapter`, `createHttpSqlExecutor`, `resolveBranchContext`) |
| Python SDK | `evalvcr` (`python/evalvcr`) | Pure-Python stdlib VCR engine, scorers, CLI, and `pytest11` plugin |
| Playground | `@evalvcr/playground` (`apps/playground`) | Interactive client-side trace waterfall, drift diff, security findings, Markdown PR summary, and SVG badge inspector ([Live](https://evalvcr.vercel.app)) |
| GitHub Action | `action.yml` (`action/`) | Composite action writing Step Summary, SARIF 2.1.0, outputs, and opt-in sticky PR comments |
| Container | `Dockerfile` | Multi-stage `node:22-alpine` non-root CLI image |

---

## GitHub Action

```yaml
name: AI Evals
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  evalvcr:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: evalvcr/evalvcr@v0.1.1
        with:
          paths: ./evals
          mode: strict
          threshold: "0.8"
          fail-on: error
          comment: "true"
```

---

## Documentation

Full guides are live at **[evalvcr.mintlify.site](https://evalvcr.mintlify.site)** and mirrored under [`docs/`](docs/):

- [Introduction](docs/index.mdx)
- [Quickstart](docs/quickstart.mdx)
- [CLI Reference](docs/cli.mdx)
- [VCR Cassettes & Scrubbing](docs/vcr-cassettes.mdx)
- [MCP & SDK Interceptors](docs/mcp-and-sdks.mdx)
- [Scorers & Security Guards](docs/scorers.mdx)
- [Python & pytest Companion](docs/python.mdx)
- [GitHub Action & CI](docs/ci-and-action.mdx)
- [Migrating from Evalite](docs/migration-evalite.mdx)

---

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, the 40–80 line atomic scorer guide, and cross-language TS/Python schema parity rules. Security disclosures follow [SECURITY.md](SECURITY.md), and release history is tracked in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 `evalvcr` contributors
