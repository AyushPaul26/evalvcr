// packages/core/src/reporters/sarif.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | SARIF 2.1.0 report formatter

import type { FindingSeverity, ReportV1 } from "../types.js";

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: Array<{
          id: string;
          shortDescription: { text: string };
          help: { text: string };
          defaultConfiguration: { level: "error" | "warning" | "note" };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: "error" | "warning" | "note";
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: {
            uri: string;
          };
        };
      }>;
      properties?: Record<string, unknown>;
    }>;
  }>;
}

function mapSeverityToSarifLevel(
  severity: FindingSeverity
): "error" | "warning" | "note" {
  if (severity === "error") {
    return "error";
  }
  if (severity === "warning") {
    return "warning";
  }
  return "note";
}

export function toSarif(report: ReportV1, version = "0.1.0"): SarifLog {
  const rulesMap = new Map<
    string,
    {
      id: string;
      shortDescription: { text: string };
      help: { text: string };
      defaultConfiguration: { level: "error" | "warning" | "note" };
    }
  >();

  for (const finding of report.findings) {
    if (!rulesMap.has(finding.ruleId)) {
      rulesMap.set(finding.ruleId, {
        id: finding.ruleId,
        shortDescription: { text: finding.message },
        help: { text: finding.remediation },
        defaultConfiguration: {
          level: mapSeverityToSarifLevel(finding.severity),
        },
      });
    }
  }

  const results = report.findings.map((finding) => {
    const level = mapSeverityToSarifLevel(finding.severity);
    const textParts = [finding.message];
    if (finding.evidence) {
      textParts.push(`Evidence: ${finding.evidence}`);
    }
    textParts.push(`Remediation: ${finding.remediation}`);

    return {
      ruleId: finding.ruleId,
      level,
      message: { text: textParts.join(" | ") },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: finding.file || "evalvcr.report.json",
            },
          },
        },
      ],
      ...(finding.suite || finding.caseName
        ? {
            properties: {
              ...(finding.suite ? { suite: finding.suite } : {}),
              ...(finding.caseName ? { caseName: finding.caseName } : {}),
            },
          }
        : {}),
    };
  });

  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "evalvcr",
            version,
            informationUri: "https://github.com/evalvcr/evalvcr",
            rules: Array.from(rulesMap.values()),
          },
        },
        results,
      },
    ],
  };
}
