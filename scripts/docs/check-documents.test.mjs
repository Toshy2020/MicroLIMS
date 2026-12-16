import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocuments, classifyRisk, parseRiskRows } from "./check-documents.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const fixture = (name) => path.join(here, "fixtures", name);
const run = (name) => checkDocuments(fixture(name), repoRoot).errors;

// Passes only when one error mentions every given fragment (ID and file).
function assertError(errors, ...fragments) {
  const hit = errors.find((e) => fragments.every((f) => e.includes(f)));
  assert.ok(hit, `no error contains ${JSON.stringify(fragments)}; got:\n${errors.join("\n")}`);
  assert.match(hit, /^[^\s:]+:\d+ \S/, "error must be '<file>:<line> <message>'");
}

test("valid_set_passes", () => {
  assert.deepEqual(run("valid"), []);
});

test("site_scores_are_unassessed_only_when_all_five_fields_are_pending_in_a_draft", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "draft-risk-"));
  const validation = path.join(root, "Validation");
  const folder = path.join(validation, "RiskAssessment");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "RA-EMA.md");
  const pending = "| URS-EMA-001 | Wrong grade | [SITE: severity] | [SITE: probability] | " +
    "[SITE: detectability] | [SITE: RPN] | [SITE: classification] | Current version required | Stale edit test |";
  const check = (header, row) => {
    fs.writeFileSync(file, `${header}\n${row}\n`);
    const errors = [];
    const rows = parseRiskRows(root, undefined, (_file, _line, message) => errors.push(message));
    return { rows, errors };
  };
  try {
    assert.deepEqual(check("| Status | Draft |", pending), { rows: new Map(), errors: [] });
    assert.match(check("| Status | Approved |", pending).errors[0], /severity|must be an integer/);
    assert.match(
      check("```md\n| Status | Draft |\n```\n| Status | Approved |", pending).errors[0],
      /severity|must be an integer/,
    );
    assert.match(
      check("| Status | Draft |\n| Status | Approved |", pending).errors[0],
      /severity|must be an integer/,
    );
    assert.match(check("| Title | Missing status |", pending).errors[0], /severity|must be an integer/);
    assert.match(
      check("## Risk assessment\n| Status | Draft |", pending).errors[0],
      /severity|must be an integer/,
    );
    assert.match(check("| Status | Draft |", pending.replace("[SITE: RPN]", "12")).errors[0], /must be an integer/);
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(folder);
    fs.rmdirSync(validation);
    fs.rmdirSync(root);
  }
});

test("duplicate_id_across_files_fails", () => {
  const errors = run("duplicate");
  assertError(errors, "URS-MIC-001", "duplicate/URS/copy/URS-MIC.md", "duplicate");
  assertError(errors, "URS-MIC-001", "duplicate/URS/URS-MIC.md");
});

test("urs_without_fs_or_conflict_fails", () => {
  const errors = run("orphan-urs");
  assertError(errors, "URS-MIC-002", "orphan-urs/URS/URS-MIC.md");
  assert.equal(errors.filter((e) => e.includes("URS-MIC-001")).length, 0);
});

test("fs_naming_unknown_urs_fails", () => {
  assertError(run("bad-ref"), "URS-MIC-099", "bad-ref/FunctionalSpecification/FS-MIC.md");
});

test("missing_header_field_fails", () => {
  const errors = run("bad-header");
  assertError(errors, "Approver", "bad-header/URS/URS-MIC.md");
  assert.equal(errors.filter((e) => e.includes("bad-header/FunctionalSpecification")).length, 0);
});

test("fs_code_location_must_exist", () => {
  assertError(
    run("bad-code-path"),
    "FS-MIC-001",
    "bad-code-path/FunctionalSpecification/FS-MIC.md",
    "DoesNotExist.cs",
  );
});

function checkLayer(t, layer, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layerdocs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(fixture("valid"), dir, { recursive: true });
  const file = path.join(dir, "FunctionalSpecification/FS-MIC.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^\*\*Code:\*\*.*$/m,
    `**Code:** ${code}\n**Layer:** ${layer}`));
  return checkDocuments(dir, repoRoot).errors;
}

test("invalid_layer_fails", (t) => {
  assertError(checkLayer(t, "Browser", "`frontend/package.json`"),
    'FS-MIC-001 Layer must be "Browser only", found "Browser"');
});

test("browser_only_rejects_backend_path_in_any_position", (t) => {
  const backend = "backend/MicroLIMS.Application/Helpers/TitrationEngine.cs";
  for (const code of [`\`${backend}\`; \`frontend/package.json\``, `\`frontend/package.json\`; \`${backend}\``]) {
    assertError(checkLayer(t, "Browser only", code), `FS-MIC-001 is Browser only but Code path ${backend} is not under frontend/`);
  }
});

test("browser_only_accepts_frontend_paths", (t) => {
  assert.deepEqual(checkLayer(t, "Browser only", "`frontend/package.json`; `frontend/package-lock.json`"), []);
});

test("withdrawn_urs_needs_no_fs", () => {
  assert.deepEqual(run("withdrawn"), []);
});

test("empty_documents_folder_passes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "emptydocs-"));
  try {
    assert.deepEqual(checkDocuments(dir, repoRoot).errors, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("malformed_id_fails", () => {
  assertError(run("bad-id"), "URS-MIC-1", "bad-id/URS/URS-MIC.md", "pattern");
});

test("missing_root_folder_fails", () => {
  const missingRoot = path.join(here, "fixtures", "nope");
  assert.deepEqual(checkDocuments(missingRoot, repoRoot).errors, [
    `${missingRoot}:1 documents folder not found`,
  ]);
});

// Document Control IDs used in code must still resolve after the move.
// An ID resolves when a markdown file under documents/DocumentControl/ contains it,
// or when documents/DocumentControl/README.md lists it under "IDs defined in Word documents".
test("existing_dc_ids_still_resolve", () => {
  const idPattern = /(?<![\w-])(?:DC-URS-\d+|FS-1[a-d]-\d+)(?![\w-])/g;
  const skipDirs = new Set(["bin", "obj", "node_modules"]);

  const codeIds = new Map(); // id -> first file that uses it
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const file = path.join(dir, entry.name);
        for (const id of fs.readFileSync(file, "utf8").match(idPattern) ?? []) {
          if (!codeIds.has(id)) codeIds.set(id, path.relative(repoRoot, file));
        }
      }
    }
  };
  walk(path.join(repoRoot, "backend"));
  walk(path.join(repoRoot, "frontend", "src"));

  const dcDir = path.join(repoRoot, "documents", "DocumentControl");
  const mdIds = new Set();
  const readMarkdown = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) readMarkdown(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        for (const id of fs.readFileSync(full, "utf8").match(idPattern) ?? []) mdIds.add(id);
      }
    }
  };
  if (fs.existsSync(dcDir)) readMarkdown(dcDir);

  const wordIds = new Set();
  const readmePath = path.join(dcDir, "README.md");
  if (fs.existsSync(readmePath)) {
    let inSection = false;
    for (const line of fs.readFileSync(readmePath, "utf8").split(/\r?\n/)) {
      if (/^#{1,6}\s/.test(line)) {
        inSection = /^#{1,6}\s+IDs defined in Word documents\s*$/.test(line);
        continue;
      }
      if (inSection) for (const id of line.match(idPattern) ?? []) wordIds.add(id);
    }
  }

  const unresolved = [...codeIds.keys()]
    .filter((id) => !mdIds.has(id) && !wordIds.has(id))
    .map((id) => `${id} (used in ${codeIds.get(id)})`);
  assert.deepEqual(unresolved, [], `Document Control IDs with no home under documents/DocumentControl/:\n${unresolved.join("\n")}`);
});

// --- Calculation register (Task 9) ---
const registerPath = path.join(repoRoot, "documents", "DesignSpecification", "CalculationRegister.md");
const applicationDir = path.join(repoRoot, "backend", "MicroLIMS.Application");

// Paths are relative to backend/MicroLIMS.Application/.
const CALCULATION_SITES = [
  "Workflows/TestWorkflow/IncubationStepRecorder.cs",
  "Workflows/WaterWorkflowEngine.cs",
  "Services/SpecLimitParser.cs",
  "Services/SpecificationEvaluator.cs",
  "Workflows/TestWorkflow/TitrationRecorder.cs",
  "Helpers/TitrationEngine.cs",
  "Workflows/TestWorkflow/OutsourcedRecorder.cs",
  "Workflows/TestWorkflow/UvRecorder.cs",
  "Helpers/HplcAssayCalculator.cs",
  "Helpers/HplcSampleAssayEvaluator.cs",
  "Helpers/HplcSstEvaluator.cs",
  "Helpers/RelatedSubstancesEvaluator.cs",
  "Helpers/CleaningResidueCalculator.cs",
  "Helpers/StandardComparisonCalculator.cs",
  "Helpers/DissolutionCalculator.cs",
  "Helpers/DisintegrationStageEvaluator.cs",
  "Helpers/MeasurementCalculator.cs",
  "Helpers/WorkingStandardCalculator.cs",
  "Services/Spc/ControlChartCalculator.cs",
  "Services/Monitoring/OccurrenceStatus.cs",
  "Workflows/MediaEvaluationEngine.cs",
  "Services/ReportDocumentMapper.cs",
];

// Sites that are not yet in the register. Must stay empty when Task 9 is complete.
const NOT_YET_REGISTERED = [];

const splitCells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

function readRegister() {
  const lines = fs.readFileSync(registerPath, "utf8").split(/\r?\n/);
  const whereCells = [];
  const notCalc = [];
  let inNotCalc = false;
  for (const line of lines) {
    if (/^#{1,6}\s/.test(line)) {
      inNotCalc = /^#{1,6}\s+Not a laboratory calculation\s*$/.test(line);
      continue;
    }
    if (/^\|\s*CALC-\d{3}\s*\|/.test(line)) whereCells.push(splitCells(line)[4] ?? "");
    else if (inNotCalc && line.startsWith("|")) {
      const cells = splitCells(line);
      if (/\.cs$/.test(cells[0])) notCalc.push({ file: cells[0], reason: cells[1] ?? "" });
    }
  }
  return { whereCells, notCalc };
}

test("every_calculation_site_is_registered", () => {
  const { whereCells } = readRegister();
  const missing = CALCULATION_SITES.filter(
    (site) => !NOT_YET_REGISTERED.includes(site) && !whereCells.some((w) => w.includes(site)),
  );
  assert.deepEqual(missing, [], `Calculation sites with no CALC row:\n${missing.join("\n")}`);
});

test("no_unlisted_rounding_site", () => {
  const { whereCells, notCalc } = readRegister();
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["bin", "obj"].includes(entry.name)) walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".cs")) {
        const text = fs.readFileSync(full, "utf8");
        if (text.includes("Math.Round(") || text.includes("MidpointRounding")) {
          found.push(path.relative(applicationDir, full).split(path.sep).join("/"));
        }
      }
    }
  };
  walk(applicationDir);
  assert.ok(found.length > 0, "expected to find rounding sites under backend/MicroLIMS.Application");

  const unlisted = found.filter(
    (f) => !whereCells.some((w) => w.includes(f)) && !notCalc.some((n) => n.file === f && n.reason.length > 0),
  );
  assert.deepEqual(unlisted, [], `Rounding sites neither registered nor listed as not a laboratory calculation:\n${unlisted.join("\n")}`);
});

function checkRisk(t, rows, { nonGxp = false, oq } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "riskdocs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(fixture("valid"), dir, { recursive: true });
  if (nonGxp) {
    const urs = path.join(dir, "URS", "URS-MIC.md");
    fs.writeFileSync(urs, fs.readFileSync(urs, "utf8").replace("**GxP:** Yes", "**GxP:** No"));
  }
  const riskDir = path.join(dir, "Validation", "RiskAssessment");
  fs.mkdirSync(riskDir, { recursive: true });
  fs.writeFileSync(path.join(riskDir, "RA-MIC.md"), rows.join("\n"));
  if (oq) {
    const oqDir = path.join(dir, "Validation", "OQ");
    fs.mkdirSync(oqDir);
    fs.writeFileSync(path.join(oqDir, "OQ-MIC.md"), oq);
  }
  return checkDocuments(dir, repoRoot).errors;
}

const highRisk = "| URS-MIC-002 | Failure | 3 | 2 | 2 | 12 | High | Control | Test |";

test("risk_class_must_match_rpn", (t) => {
  assert.deepEqual([5, 6, 11, 12].map(classifyRisk), ["Low", "Medium", "Medium", "High"]);
  assertError(checkRisk(t, [
    "| URS-MIC-001 | Failure | 2 | 2 | 1 | 4 | Medium | Control | Test |", highRisk,
  ]), "URS-MIC-001", "expected Low");
  assert.deepEqual(checkRisk(t, [
    "| URS-MIC-001 | Failure | 2 | 2 | 1 | 4 | Low | Control | Test |", highRisk,
  ]), []);
});

test("rpn_must_equal_product", (t) => {
  assertError(checkRisk(t, [highRisk.replace("| 12 |", "| 18 |")]), "URS-MIC-002", "S × P × D");
});

test("score_out_of_range_fails", (t) => {
  for (const [score, row] of [
    ["S", highRisk.replace("| 3 |", "| 4 |")],
    ["P", highRisk.replace("| 2 |", "| 0 |")],
    ["D", highRisk.replace("| 2 | 12 |", "| 1.5 | 12 |")],
  ]) {
    assertError(checkRisk(t, [row]), "URS-MIC-002", `${score} must be an integer from 1 to 3`);
  }
});

test("gxp_urs_without_risk_row_fails", (t) => {
  assertError(checkRisk(t, [highRisk]), "URS-MIC-001", "has no risk row");
});

test("non_gxp_row_needs_no_scores", (t) => {
  assert.deepEqual(checkRisk(t, [
    "| URS-MIC-001 | Not GxP — not assessed | | | | | | | |", highRisk,
  ], { nonGxp: true }), []);
});

test("risk_row_for_unknown_urs_fails", (t) => {
  assertError(checkRisk(t, [highRisk.replace("URS-MIC-002", "URS-MIC-099")]), "unknown URS-MIC-099");
});

test("duplicate_risk_row_fails", (t) => {
  assertError(checkRisk(t, [highRisk, highRisk]), "URS-MIC-002", "duplicate risk row");
});

test("invalid_or_duplicate_oq_id_and_unknown_requirement_fail", (t) => {
  const errors = checkRisk(t, [
    "| URS-MIC-001 | Failure | 2 | 2 | 1 | 4 | Low | Control | Test |", highRisk,
  ], { oq: [
    "### OQ-MIC-1",
    "### OQ-MIC-01",
    "**Requirements:** URS-MIC-001, URS-MIC-999",
    "### OQ-MIC-01",
    "**Requirements:** URS-MIC-002",
  ].join("\n") });
  assert.equal(errors.length, 3);
  assertError(errors, "invalid OQ ID OQ-MIC-1");
  assertError(errors, "duplicate OQ ID OQ-MIC-01");
  assertError(errors, "unknown URS-MIC-999");
});

test("scoped draft accepts explicit Unassessed placeholders", (t) => {
  const draft = "| Status | Draft |";
  const scope = "| Requirement scope | URS-MIC-002 |";
  const pending = "| URS-MIC-002 | Failure | [SITE: severity] | [SITE: probability] | [SITE: detection] | [SITE: RPN] | Unassessed | Control | Test |";
  assert.deepEqual(checkRisk(t, [draft, scope, pending]), []);
  assertError(checkRisk(t, [draft, scope]), "URS-MIC-002", "has no risk row");
  assertError(checkRisk(t, [draft, scope, pending.replace("URS-MIC-002", "URS-MIC-001")]), "outside the declared requirement scope");
  assertError(checkRisk(t, ["| Status | Approved |", scope, pending]), "Requirement scope", "Draft");
});
