// packages/core/test/cassette.test.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CassetteDriftError,
  CassetteMissError,
  VCREngine,
  withVCR,
} from "../src/cassette.js";
import { canonicalJson, computeFingerprint } from "../src/schemas.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "evalvcr-cassette-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("schemas & VCREngine", () => {
  it("computes deterministic JCS canonical JSON and fingerprints ignoring mcp.id and preserving falsy values", () => {
    expect(canonicalJson({ b: 1, a: -0, c: undefined, arr: [undefined, false, 0, ""] })).toBe(
      '{"a":0,"arr":[null,false,0,""],"b":1}'
    );

    const fp1 = computeFingerprint("mcp.stdio", "mcp", {
      target: "mcp://tools",
      mcp: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { count: 0, ok: false, text: "" }, transport: "stdio" },
    });
    const fp2 = computeFingerprint("mcp.stdio", "mcp", {
      target: "mcp://tools",
      mcp: { jsonrpc: "2.0", id: 999, method: "tools/call", params: { text: "", ok: false, count: 0 }, transport: "stdio" },
    });
    expect(fp1).toBe(fp2);
  });

  it("supports auto mode (record first, replay next) and FIFO consumption", async () => {
    const dir = makeTempDir();
    let liveCalls = 0;

    await withVCR({ name: "fifo-case", cassetteDir: dir, mode: "auto" }, async (vcr) => {
      const r1 = await vcr.interact({
        kind: "http.fetch",
        provider: "api",
        request: { method: "POST", target: "https://api.test/step", body: { n: 1 } },
        execute: () => {
          liveCalls += 1;
          return { response: { status: 200, body: { reply: "first" } } };
        },
      });
      const r2 = await vcr.interact({
        kind: "http.fetch",
        provider: "api",
        request: { method: "POST", target: "https://api.test/step", body: { n: 1 } },
        execute: () => {
          liveCalls += 1;
          return { response: { status: 200, body: { reply: "second" } } };
        },
      });
      expect(r1.response.body).toEqual({ reply: "first" });
      expect(r2.response.body).toEqual({ reply: "second" });
    });

    expect(liveCalls).toBe(2);

    // Replay in auto mode should consume FIFO without calling execute()
    await withVCR({ name: "fifo-case", cassetteDir: dir, mode: "auto" }, async (vcr) => {
      const r1 = await vcr.interact({
        kind: "http.fetch",
        provider: "api",
        request: { method: "POST", target: "https://api.test/step", body: { n: 1 } },
        execute: () => {
          throw new Error("should not call live execute in replay");
        },
      });
      const r2 = await vcr.interact({
        kind: "http.fetch",
        provider: "api",
        request: { method: "POST", target: "https://api.test/step", body: { n: 1 } },
        execute: () => {
          throw new Error("should not call live execute in replay");
        },
      });
      expect(r1.response.body).toEqual({ reply: "first" });
      expect(r2.response.body).toEqual({ reply: "second" });

      await expect(
        vcr.interact({
          kind: "http.fetch",
          provider: "api",
          request: { method: "POST", target: "https://api.test/step", body: { n: 1 } },
          execute: () => ({ response: { status: 200 } }),
        })
      ).rejects.toBeInstanceOf(CassetteMissError);
    });
  });

  it("enforces strict mode sequence, structured drift diff, and verifyComplete()", async () => {
    const dir = makeTempDir();

    await withVCR({ name: "strict-case", cassetteDir: dir, mode: "record" }, async (vcr) => {
      await vcr.interact({
        kind: "llm.chat",
        provider: "openai",
        request: { method: "POST", target: "https://api.openai.com/v1/chat/completions", body: { prompt: "hi" } },
        execute: () => ({ response: { sdk: { text: "hello" } } }),
      });
      await vcr.interact({
        kind: "llm.chat",
        provider: "openai",
        request: { method: "POST", target: "https://api.openai.com/v1/chat/completions", body: { prompt: "bye" } },
        execute: () => ({ response: { sdk: { text: "goodbye" } } }),
      });
    });

    // Drift on body prompt mismatch
    const vcrDrift = new VCREngine({ name: "strict-case", cassetteDir: dir, mode: "strict" });
    await expect(
      vcrDrift.interact({
        kind: "llm.chat",
        provider: "openai",
        request: { method: "POST", target: "https://api.openai.com/v1/chat/completions", body: { prompt: "changed" } },
        execute: () => ({ response: {} }),
      })
    ).rejects.toBeInstanceOf(CassetteDriftError);

    // Unconsumed trailing interaction detected by verifyComplete()
    const vcrIncomplete = new VCREngine({ name: "strict-case", cassetteDir: dir, mode: "strict" });
    await vcrIncomplete.interact({
      kind: "llm.chat",
      provider: "openai",
      request: { method: "POST", target: "https://api.openai.com/v1/chat/completions", body: { prompt: "hi" } },
      execute: () => ({ response: {} }),
    });
    expect(() => vcrIncomplete.verifyComplete()).toThrow(CassetteDriftError);
  });
});
