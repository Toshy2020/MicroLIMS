import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { buildRtm } from "./build-rtm.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, "fixtures", name);
const tagged = [{ test: "Fixture.Tests.ProvesRequirement", kind: "postgres", ids: ["FS-MIC-001"] }];

function setup(t, { risk = "Medium", outcome = "Passed", tags = tagged, oq = false, frontend = false, browserOnly = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rtm-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const documents = path.join(dir, "documents");
  fs.cpSync(fixture("valid"), documents, { recursive: true });
  const write = (name, contents) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
    return file;
  };
  const riskRow = risk === "High" ? "3 | 2 | 2 | 12 | High" : "3 | 2 | 1 | 6 | Medium";
  write("documents/Validation/RiskAssessment/RA-MIC.md",
    `| URS-MIC-001 | Failure | ${riskRow} | Controls | Test |\n| URS-MIC-002 | Failure | 1 | 1 | 1 | 1 | Low | Controls | Test |\n`);
  if (oq) write("documents/Validation/OQ/OQ-MIC.md", "### OQ-MIC-01\n**Requirements:** URS-MIC-001\n");
  const frontendSrc = path.join(dir, "src");
  fs.mkdirSync(frontendSrc);
  if (frontend) {
    let fsDoc = fs.readFileSync(path.join(documents, "FunctionalSpecification/FS-MIC.md"), "utf8");
    if (browserOnly) {
      fsDoc = fsDoc.replace(/^\*\*Code:\*\*.*$/m, "**Code:** `frontend/package.json`\n**Layer:** Browser only");
    }
    const second = fsDoc.slice(fsDoc.indexOf("### FS-MIC-001")).replaceAll("-001", "-002");
    write("documents/FunctionalSpecification/FS-MIC.md", fsDoc + "\n" + second);
    write("src/fixture.test.ts",
      'it("renders <result> & status [FS-MIC-001]", () => {});\ntest("has skipped evidence [FS-MIC-002]", () => {});');
  }
  const trx = write("backend.trx", fs.readFileSync(fixture("rtm/backend.trx"), "utf8")
    .replace('outcome="Passed"', `outcome="${outcome}"`));
  const input = {
    documents, frontendSrc, tags: write("tags.json", JSON.stringify(tags)), trx: [trx], junit: fixture("rtm/frontend.xml"),
  };
  const baseline = write("baseline.json", JSON.stringify({ covered: [], highRiskGapsBlock: false }));
  const cli = (...flags) => spawnSync(process.execPath, [
    path.join(here, "build-rtm.mjs"), "--documents", documents, "--frontend-src", frontendSrc,
    "--tags", input.tags, "--trx", trx, "--junit", input.junit, "--baseline", baseline, ...flags,
  ], { encoding: "utf8" });
  return { dir, documents, input, write, cli, baseline };
}

function rows(input) {
  const result = buildRtm(input);
  assert.deepEqual(result.errors, []);
  return result.rows;
}

function run(cli, ...flags) {
  const result = cli(...flags);
  assert.equal(result.status, 0, result.stderr);
}

test("covered_when_medium_has_one_passed_test", (t) => {
  const [row] = rows(setup(t).input);
  assert.equal(row.status, "Covered");
  assert.deepEqual(row.tests, [{ name: tagged[0].test, kind: "postgres", outcome: "Passed" }]);
});

test("skipped_test_is_not_passed", (t) => {
  const [row] = rows(setup(t, { outcome: "NotExecuted" }).input);
  assert.equal(row.status, "Gap");
  assert.equal(row.tests[0].outcome, "Skipped");
});

test("failed_test_is_not_passed", (t) => {
  const [row] = rows(setup(t, { outcome: "Failed" }).input);
  assert.equal(row.status, "Gap");
  assert.equal(row.tests[0].outcome, "Failed");
});

test("failed_frontend_test_is_not_passed", (t) => {
  for (const element of ["failure", "error"]) {
    const { input, write } = setup(t, { tags: [], frontend: true });
    input.junit = write(`frontend-${element}.xml`, fs.readFileSync(input.junit, "utf8")
      .replace(' [FS-MIC-001]" />', ` [FS-MIC-001]"><${element} message="boom" /></testcase>`));
    const [row] = rows(input);
    assert.equal(row.tests[0].outcome, "Failed", element);
    assert.equal(row.status, "Gap", element);
  }
});

test("high_risk_needs_backend_test_and_oq", (t) => {
  const frontend = rows(setup(t, { risk: "High", tags: [], frontend: true, oq: true }).input);
  assert.equal(frontend[0].tests[0].outcome, "Passed");
  assert.equal(frontend[0].status, "Gap");
  assert.equal(frontend[1].tests[0].outcome, "Skipped");
  assert.equal(rows(setup(t, { risk: "High" }).input)[0].status, "Gap");
  const [covered] = rows(setup(t, { risk: "High", oq: true }).input);
  assert.equal(covered.status, "Covered");
  assert.deepEqual(covered.oqIds, ["OQ-MIC-01"]);
});

test("browser_only_high_with_oq_counts_passing_frontend", (t) => {
  const { input } = setup(t, { risk: "High", tags: [], frontend: true, browserOnly: true, oq: true });
  assert.equal(rows(input)[0].status, "Covered");
});

test("browser_only_high_with_oq_needs_passing_frontend_for_automated_coverage", (t) => {
  for (const [element, outcome] of [["skipped", "Skipped"], ["failure", "Failed"]]) {
    const { input, write } = setup(t, { risk: "High", tags: [], frontend: true, browserOnly: true, oq: true });
    input.junit = write("frontend.xml", fs.readFileSync(input.junit, "utf8")
      .replace(' [FS-MIC-001]" />', ` [FS-MIC-001]"><${element} /></testcase>`));
    const [row] = rows(input);
    assert.equal(row.tests[0].outcome, outcome);
    assert.equal(row.status, "Covered — manual only");
  }
});

test("browser_only_high_without_oq_is_gap", (t) => {
  const { input } = setup(t, { risk: "High", tags: [], frontend: true, browserOnly: true });
  assert.equal(rows(input)[0].status, "Gap");
});

test("mixed_high_with_oq_and_passing_frontend_is_gap", (t) => {
  const { input, documents, write } = setup(t, { risk: "High", tags: [], frontend: true, browserOnly: true, oq: true });
  const file = "FunctionalSpecification/FS-MIC.md";
  const server = fs.readFileSync(path.join(fixture("valid"), file), "utf8").split("### FS-MIC-001")[1];
  write(`documents/${file}`, fs.readFileSync(path.join(documents, file), "utf8") + "\n### FS-MIC-003" + server);
  const [row] = rows(input);
  assert.deepEqual(row.fsIds, ["FS-MIC-001", "FS-MIC-003"]);
  assert.equal(row.status, "Gap");
});

test("oq_only_is_manual_only", (t) => {
  assert.equal(rows(setup(t, { risk: "High", tags: [], oq: true }).input)[0].status, "Covered — manual only");
});

test("non_gxp_status", (t) => {
  const { input, write, documents } = setup(t);
  const urs = fs.readFileSync(path.join(documents, "URS/URS-MIC.md"), "utf8");
  write("documents/URS/URS-MIC.md", urs.replace("**GxP:** Yes", "**GxP:** No"));
  write("documents/Validation/RiskAssessment/RA-MIC.md", "| URS-MIC-001 | Not GxP — not assessed | | | | | | | |\n| URS-MIC-002 | Failure | 1 | 1 | 1 | 1 | Low | Controls | Test |\n");
  assert.equal(rows(input)[0].status, "Not GxP");
});

test("unknown_frontend_tag_fails", (t) => {
  const { input, write } = setup(t);
  write("src/unknown.test.tsx", 'it("unknown [FS-ZZZ-999]", () => {});');
  assert.match(buildRtm(input).errors.join("\n"), /unknown.*FS-ZZZ-999/i);
});

test("urs_reached_through_any_of_its_fs_entries", (t) => {
  const { input, documents, write } = setup(t, { tags: [{ ...tagged[0], ids: ["FS-MIC-003"] }] });
  const fsDoc = fs.readFileSync(path.join(documents, "FunctionalSpecification/FS-MIC.md"), "utf8");
  const firstEntry = fsDoc.split("### FS-MIC-002")[0].slice(fsDoc.indexOf("### FS-MIC-001"));
  write("documents/FunctionalSpecification/FS-MIC.md", fsDoc + "\n" + firstEntry.replace("FS-MIC-001", "FS-MIC-003"));
  const [row] = rows(input);
  assert.deepEqual(row.fsIds, ["FS-MIC-001", "FS-MIC-003"]);
  assert.equal(row.status, "Covered");
});

test("output_is_stable_across_runs", (t) => {
  const { cli, documents, dir, write } = setup(t, { frontend: true, outcome: "Failed" });
  const files = ["RTM.md", "Gaps.md"].map((name) => path.join(documents, "Validation/Traceability", name));
  run(cli);
  const first = files.map((file) => fs.readFileSync(file, "utf8"));
  write("backend.trx", fs.readFileSync(fixture("rtm/backend.trx"), "utf8").replace('outcome="Passed"', 'outcome="NotExecuted"'));
  run(cli);
  assert.deepEqual(files.map((file) => fs.readFileSync(file, "utf8")), first);
  assert.doesNotMatch(first[0], /Last result|Passed/);
  run(cli, "--with-results", "--output-dir", path.join(dir, "evidence"));
  assert.match(fs.readFileSync(path.join(dir, "evidence/RTM.md"), "utf8"), /Last result.*\n[\s\S]*Skipped/);
});

test("check_fails_when_committed_file_differs", (t) => {
  const { cli, write } = setup(t);
  run(cli);
  run(cli, "--check");
  write("documents/Validation/Traceability/Gaps.md", "changed\n");
  const result = cli("--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Gaps\.md.*regenerate/i);
});

test("covered_requirement_becoming_gap_fails", (t) => {
  const { cli, write } = setup(t, { outcome: "Failed" });
  run(cli);
  write("baseline.json", JSON.stringify({ covered: ["URS-MIC-001"], highRiskGapsBlock: false }));
  const result = cli("--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /URS-MIC-001.*no longer Covered/);
});

test("update_baseline_never_removes", (t) => {
  const { cli, baseline, write } = setup(t);
  write("baseline.json", JSON.stringify({ covered: ["URS-MIC-002"], highRiskGapsBlock: false }));
  run(cli, "--update-baseline");
  assert.deepEqual(JSON.parse(fs.readFileSync(baseline, "utf8")),
    { covered: ["URS-MIC-001", "URS-MIC-002"], highRiskGapsBlock: false });
});

test("high_gap_blocks_only_when_switched_on", (t) => {
  const { cli, write } = setup(t, { risk: "High" });
  run(cli);
  run(cli, "--check");
  write("baseline.json", JSON.stringify({ covered: [], highRiskGapsBlock: true }));
  const result = cli("--check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /URS-MIC-001.*High.*Gap/);
});

test("tag_in_trx_but_test_missing_is_notrun", (t) => {
  const { input } = setup(t, { tags: [{ ...tagged[0], test: "Fixture.Tests.Missing" }] });
  const [row] = rows(input);
  assert.equal(row.tests[0].outcome, "NotRun");
  assert.equal(row.status, "Gap");
});
