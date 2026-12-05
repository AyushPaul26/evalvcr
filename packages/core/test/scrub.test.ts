// packages/core/test/scrub.test.ts
import { describe, expect, it } from "vitest";
import {
  passesLuhn,
  REDACTED_PII,
  REDACTED_SECRET,
  scrubCassette,
  scrubHeaders,
  scrubText,
  scrubTextDetailed,
  scrubValueDetailed,
} from "../src/scrub.js";
import type { CassetteV1 } from "../src/types.js";

describe("scrub", () => {
  it("redacts sensitive headers case-insensitively", () => {
    const out = scrubHeaders({
      Authorization: "Bearer super_secret_token_123456",
      "X-API-Key": "my-key",
      "Content-Type": "application/json",
    });
    expect(out).toEqual({
      Authorization: REDACTED_SECRET,
      "X-API-Key": REDACTED_SECRET,
      "Content-Type": "application/json",
    });
  });

  it("redacts PEM private keys, DB passwords, and provider API tokens", () => {
    // Construct synthetic test patterns dynamically to avoid static scanner false positives
    const pemHeader = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");
    const pemFooter = ["-----END", "RSA PRIVATE KEY-----"].join(" ");
    const pemBlock = [pemHeader, "MIIEowIBAAKCAQEA...", pemFooter].join("\n");
    const dbUrl = "postgres://alice:s3cr3tPass!@db.example.com:5432/app";
    const bearer = ["Bearer", "abcdefghijklmnopqrstuvwxyz"].join(" ");
    const antKey = ["sk-ant-", "api03-1234567890abcdef1234567890"].join("");
    const oaiKey = ["sk-proj-", "1234567890abcdef123456"].join("");
    const ghClassic = ["ghp_", "1234567890abcdefghij1234567890"].join("");
    const ghFine = ["github_pat_", "1234567890abcdefghij123456"].join("");
    const awsKey = ["AKIA", "1234567890ABCDEF"].join("");
    const googleKey = ["AIza", "SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGt123"].join("");

    const raw = [
      pemBlock,
      dbUrl,
      `Authorization: ${bearer}`,
      antKey,
      oaiKey,
      ghClassic,
      ghFine,
      awsKey,
      googleKey,
    ].join("\n");

    const res = scrubTextDetailed(raw);
    expect(res.text).not.toContain("MIIEowIBAAKCAQEA");
    expect(res.text).toContain(
      `postgres://alice:${REDACTED_SECRET}@db.example.com:5432/app`
    );
    expect(res.text).not.toContain("s3cr3tPass!");
    expect(res.text).not.toContain("sk-ant-");
    expect(res.text).not.toContain("ghp_");
    expect(res.text).not.toContain(awsKey);
    expect(res.text).not.toContain("AIza");
    expect(res.redactedCount).toBeGreaterThanOrEqual(9);
  });

  it("redacts US SSNs, Luhn-valid payment cards, and emails while preserving non-Luhn numbers", () => {
    expect(passesLuhn("4111111111111111")).toBe(true);
    expect(passesLuhn("4111111111111112")).toBe(false);

    const input =
      "ssn=123-45-6789 card=4111-1111-1111-1111 noncard=4111111111111112 email=user@example.com";
    const out = scrubText(input);
    expect(out).toContain(`ssn=${REDACTED_PII}`);
    expect(out).toContain(`card=${REDACTED_PII}`);
    expect(out).toContain("noncard=4111111111111112");
    expect(out).toContain(`email=${REDACTED_PII}`);
  });

  it("scrubs nested objects and entire CassetteV1 payloads", () => {
    const detailed = scrubValueDetailed({
      headers: { "x-auth-token": "raw-token" },
      nested: { note: "contact alice@example.com" },
    });
    expect(detailed.value.headers["x-auth-token"]).toBe(REDACTED_SECRET);
    expect(detailed.value.nested.note).toBe(`contact ${REDACTED_PII}`);
    expect(detailed.scrubbedFields).toEqual([
      "headers.x-auth-token",
      "nested.note",
    ]);

    const cassette: CassetteV1 = {
      schemaVersion: "evalvcr.cassette.v1",
      id: "c1",
      name: "demo",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      runtime: { language: "typescript", sdkVersion: "0.1.0" },
      scrubbing: { enabled: true, redactedCount: 0, rulesApplied: [] },
      interactions: [
        {
          seq: 0,
          kind: "http.fetch",
          provider: "example.com",
          fingerprint: "0".repeat(64),
          timestamp: "2026-01-01T00:00:00.000Z",
          durationMs: 1,
          request: {
            target: "https://example.com",
            headers: { authorization: "Bearer secret_token_1234567890" },
          },
          response: {
            status: 200,
            body: { email: "bob@example.org" },
          },
        },
      ],
    };

    const scrubbed = scrubCassette(cassette);
    expect(scrubbed.scrubbing.redactedCount).toBe(2);
    expect(scrubbed.interactions[0].request.headers?.authorization).toBe(
      REDACTED_SECRET
    );
    expect(
      (scrubbed.interactions[0].response.body as { email: string }).email
    ).toBe(REDACTED_PII);
  });
});
