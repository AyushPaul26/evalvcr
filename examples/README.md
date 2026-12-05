# Runnable `evalvcr` Examples

Self-contained examples that run 100% offline with zero API keys.

## 1. TypeScript MCP + LLM Strict Replay Demo

From the repository root:

```bash
pnpm install
pnpm build
pnpm demo
```

This runs `examples/ts-agent-eval/agent.eval.mjs` in `--mode strict` against the checked-in `.evalvcr.json` cassettes under `examples/ts-agent-eval/cassettes/`, verifying exact JCS SHA-256 fingerprints, `toolCallAccuracy`, `toolCallOrder`, `secretLeakGuard`, `piiLeakGuard`, and `latencyBudget`.

To re-record the demo cassettes locally:

```bash
node packages/core/dist/cli.js run examples/ts-agent-eval --mode record --cassette-dir examples/ts-agent-eval/cassettes
```

## 2. Python Offline Replay Demo

```bash
PYTHONPATH=python/evalvcr/src python examples/python-pytest/test_support_agent.py
```

Or with `pytest`:

```bash
PYTHONPATH=python/evalvcr/src pytest examples/python-pytest/test_support_agent.py -v
```
