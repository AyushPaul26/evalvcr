// action/enforce-threshold.mjs
// language: JavaScript (ESM) | runtime: Node >= 20 | enforces fail-on threshold against evalvcr.report.v1

import { readReportFile, shouldFail } from "./lib.mjs";

function main() {
  const reportPath = process.env.REPORT_JSON || process.env.RESULTS_JSON;
  if (!reportPath) {
    console.error("evalvcr action: REPORT_JSON is required");
    process.exit(2);
  }

  const failOn = process.env.FAIL_ON || "off";
  const report = readReportFile(reportPath);
  const decision = shouldFail(report, failOn);

  if (decision.fail) {
    console.error(`evalvcr action failed: ${decision.reason}`);
    process.exit(1);
  }

  console.log(`evalvcr action passed: ${decision.reason}`);
}

main();
