// Fails when a Vitest JSON report has fewer test files / passed tests than the committed floor
// (tests/floor.json), or contains any skipped/todo/pending test. Guards against tests silently
// ceasing to run (deleted file, zero-test run, skips).
// Usage: node scripts/check-test-floor.mjs <unit|db> <report.json>
// Raising the floor is a deliberate edit to tests/floor.json in the same commit that adds tests.
import { readFileSync } from "node:fs";

const [suite, reportPath] = process.argv.slice(2);

function fail(message) {
  console.error(`check-test-floor [${suite ?? "?"}] — ${message}`);
  process.exit(1);
}

const floors = JSON.parse(readFileSync(new URL("../tests/floor.json", import.meta.url), "utf8"));
if (!suite || !reportPath || !(suite in floors)) {
  fail(`usage: node scripts/check-test-floor.mjs <${Object.keys(floors).join("|")}> <report.json>`);
}
const floor = floors[suite];

let report;
try {
  report = JSON.parse(readFileSync(reportPath, "utf8"));
} catch (error) {
  fail(`cannot read report ${reportPath}: ${error instanceof Error ? error.message : String(error)}`);
}

const files = Array.isArray(report.testResults) ? report.testResults.length : 0;
const passed = Number(report.numPassedTests ?? 0);
const notRun = Number(report.numPendingTests ?? 0) + Number(report.numTodoTests ?? 0);
const skipped = (report.testResults ?? [])
  .flatMap((file) => file.assertionResults ?? [])
  .filter((test) => test.status === "skipped" || test.status === "pending" || test.status === "todo").length;

const problems = [];
if (files < floor.files) problems.push(`test files: ${files} < floor ${floor.files}`);
if (passed < floor.tests) problems.push(`passed tests: ${passed} < floor ${floor.tests}`);
if (notRun > 0 || skipped > 0) problems.push(`${Math.max(notRun, skipped)} skipped/todo/pending test(s) in report`);

if (problems.length > 0) fail(problems.join("; "));
console.log(`check-test-floor [${suite}] — OK (${files} files, ${passed} tests; floor ${floor.files}/${floor.tests})`);
