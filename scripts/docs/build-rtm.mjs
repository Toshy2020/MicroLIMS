#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isBrowserOnly, isNonGxp, isWithdrawn, readDocuments } from "./check-documents.mjs";

// Ordinal comparison: localeCompare depends on the host locale, so output would differ between Windows and Linux CI.
const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const script = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(script), "../..");
const statuses = ["Covered", "Covered — manual only", "Gap", "Not GxP"];
const classes = ["High", "Medium", "Low", "Unassessed", "NotGxP"];
const statusRank = { Passed: 0, NotRun: 1, Skipped: 2, Failed: 3 };

function* filesUnder(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => ordinal(a.name, b.name))) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesUnder(file);
    else if (entry.isFile()) yield file;
  }
}

const xmlEntities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (value) => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
  if (!entity.startsWith("#")) return xmlEntities[entity];
  return String.fromCodePoint(entity.startsWith("#x")
    ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
});

function xmlElements(xml, name) {
  // Attribute values are quoted. Match them whole so a literal '>' cannot end the tag.
  const opening = String.raw`<(?:[\w.-]+:)?${name}(?=\s|/?>)((?:"[^"]*"|'[^']*'|[^'"<>])*)>`;
  const closing = String.raw`<\/(?:[\w.-]+:)?${name}\s*>`;
  const matches = [];
  const tokens = new RegExp(`${opening}|${closing}`, "g");
  for (const match of xml.matchAll(tokens)) {
    if (match[1] === undefined) continue;
    const attributes = Object.fromEntries([...match[1].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(([, key, double, single]) => [key, decodeXml(double ?? single)]));
    let body = "";
    if (!match[1].endsWith("/")) {
      const end = new RegExp(closing, "g");
      end.lastIndex = match.index + match[0].length;
      const close = end.exec(xml);
      if (close) body = xml.slice(match.index + match[0].length, close.index);
    }
    matches.push({ attributes, body });
  }
  return matches;
}

function readXml(file, root) {
  const xml = fs.readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  if (!root.test(xml)) throw new Error(`${file} has no expected XML root`);
  return xml;
}

// Aggregate theory cases and repeated runs conservatively. A partial or failed
// execution of a tagged method cannot supply passing evidence for that method.
function recordOutcome(results, name, outcome) {
  const current = results.get(name);
  if (!current || statusRank[outcome] > statusRank[current]) results.set(name, outcome);
}

function readTrx(files) {
  const outcomes = new Map();
  for (const file of files) {
    const xml = readXml(file, /<(?:[\w.-]+:)?TestRun(?=\s|\/?>)/);
    const definitions = new Map();
    for (const { attributes, body } of xmlElements(xml, "UnitTest")) {
      const method = xmlElements(body, "TestMethod")[0]?.attributes;
      if (method?.className && method.name) definitions.set(attributes.id, `${method.className.split(",")[0]}.${method.name}`);
    }
    for (const { attributes: result } of xmlElements(xml, "UnitTestResult")) {
      const name = definitions.get(result.testId) ?? result.testName;
      if (!name) continue;
      const outcome = ({
        Passed: "Passed", Failed: "Failed", Error: "Failed", Timeout: "Failed", Aborted: "Failed",
        NotExecuted: "Skipped", Skipped: "Skipped",
      })[result.outcome] ?? "NotRun";
      recordOutcome(outcomes, name, outcome);
    }
  }
  return outcomes;
}

function frontendTags(frontendSrc, junit) {
  const xml = readXml(junit, /<(?:[\w.-]+:)?testsuites?(?=\s|\/?>)/);
  const cases = xmlElements(xml, "testcase").map(({ attributes, body }) => ({
    title: attributes.name,
    file: (attributes.file ?? attributes.classname ?? "").replaceAll("\\", "/"),
    outcome: /<(?:[\w.-]+:)?(?:failure|error)(?=\s|\/?>)/.test(body) ? "Failed"
      : /<(?:[\w.-]+:)?skipped(?=\s|\/?>)/.test(body) ? "Skipped" : "Passed",
  }));
  const declarations = [];
  for (const file of filesUnder(frontendSrc)) {
    if (!/\.test\.tsx?$/.test(file)) continue;
    const relative = path.relative(frontendSrc, file).split(path.sep).join("/");
    const source = fs.readFileSync(file, "utf8");
    const calls = /(?<![\w$.])(?:it|test)\s*\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)\s*,/g;
    for (const [, double, single, template] of source.matchAll(calls)) {
      const title = (double ?? single ?? template).replace(/\\(["'`\\])/g, "$1");
      declarations.push({ relative, title });
    }
  }
  return declarations.flatMap(({ relative, title }) => {
    const ids = [...new Set([...title.matchAll(/\[(FS-[A-Z]{3}-\d{3}|FS-1[a-d]-\d{3})\]/g)]
      .map(([, id]) => id))];
    if (ids.length === 0) return [];
    const outcomes = new Map();
    for (const result of cases) {
      if (result.title !== title && !result.title?.endsWith(` > ${title}`)) continue;
      if (result.file !== relative && !result.file.endsWith(`/${relative}`)) {
        // Fall back to title only when the report has no source file and the
        // title identifies a single declaration.
        if (/\.tsx?$/.test(result.file) || declarations.filter((entry) => entry.title === title).length !== 1) continue;
      }
      recordOutcome(outcomes, title, result.outcome);
    }
    return [{ name: `${relative}: ${title}`, kind: "frontend", ids, outcome: outcomes.get(title) ?? "NotRun" }];
  });
}

function legacyIds(documents) {
  const dir = path.join(documents, "DocumentControl");
  const ids = new Set();
  if (fs.existsSync(dir)) {
    for (const file of filesUnder(dir)) {
      if (!file.toLowerCase().endsWith(".md")) continue;
      for (const id of fs.readFileSync(file, "utf8").match(/(?<![\w-])(?:FS-1[a-d]-\d{3}|DC-URS-\d{3})(?![\w-])/g) ?? []) {
        ids.add(id);
      }
    }
  }
  return ids;
}

function indexById(map, id, value) {
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(value);
}

export function buildRtm({ documents, tags, trx, junit, frontendSrc }) {
  const { entries, riskRows, oqEntries, errors } = readDocuments(documents, repoRoot);
  if (errors.length) return { rows: [], gaps: [], errors };

  const tagsJson = JSON.parse(fs.readFileSync(tags, "utf8"));
  if (!Array.isArray(tagsJson) || tagsJson.some((tag) => !tag || typeof tag.test !== "string" ||
      !["postgres", "unit"].includes(tag.kind) || !Array.isArray(tag.ids) ||
      tag.ids.length === 0 || tag.ids.some((id) => typeof id !== "string"))) {
    throw new Error(`${tags} must contain an array of test tags with test, kind and ids`);
  }
  const backend = readTrx(trx);
  const tests = tagsJson.map(({ test, kind, ids }) => ({ name: test, kind, ids, outcome: backend.get(test) ?? "NotRun" }));
  tests.push(...frontendTags(frontendSrc, junit));

  const fsByUrs = new Map();
  const knownIds = legacyIds(documents);
  for (const entry of entries.filter(({ kind }) => kind === "FS")) {
    knownIds.add(entry.id);
    for (const id of entry.fields.Satisfies.value.split(/[,;\s]+/).filter(Boolean)) indexById(fsByUrs, id, entry);
  }
  const testsByFs = new Map();
  tests.sort((a, b) => ordinal(a.name, b.name) || ordinal(a.kind, b.kind));
  for (const { ids, ...test } of tests) {
    for (const id of new Set(ids)) {
      if (!knownIds.has(id)) errors.push(`${test.name}: unknown ${test.kind} requirement tag ${id}`);
      else indexById(testsByFs, id, test);
    }
  }
  const oqByUrs = new Map();
  for (const [oqId, { requirements }] of oqEntries) {
    for (const id of requirements) indexById(oqByUrs, id, oqId);
  }

  const rows = entries.filter((entry) => entry.kind === "URS" && !isWithdrawn(entry))
    .sort((a, b) => ordinal(a.id, b.id)).map((entry) => {
      const ursId = entry.id;
      const riskClass = isNonGxp(entry) ? "NotGxP" : riskRows.get(ursId)?.riskClass ?? "Unassessed";
      const specs = fsByUrs.get(ursId) ?? [];
      const fsIds = [...new Set(specs.map((spec) => spec.id))].sort();
      const linked = [...new Set(fsIds.flatMap((id) => testsByFs.get(id) ?? []))]
        .sort((a, b) => ordinal(a.name, b.name) || ordinal(a.kind, b.kind));
      const oqIds = (oqByUrs.get(ursId) ?? []).sort();
      const passing = linked.filter((test) => test.outcome === "Passed");
      let status = "Gap";
      if (riskClass === "NotGxP") status = "Not GxP";
      else if (riskClass === "High" && oqIds.length &&
          passing.some((test) => test.kind !== "frontend" || specs.every(isBrowserOnly))) status = "Covered";
      else if (["Medium", "Low"].includes(riskClass) && passing.length) status = "Covered";
      else if (oqIds.length && !passing.length) status = "Covered — manual only";
      return { ursId, riskClass, fsIds, tests: linked, oqIds, status };
    });
  return { rows, gaps: rows.filter(({ status }) => status === "Gap"), errors };
}

const label = (riskClass) => riskClass === "NotGxP" ? "Not GxP" : riskClass;
const mdCell = (text) => text.replaceAll("|", "\\|").replace(/\r?\n/g, " ");
const list = (items) => items.length ? items.map(mdCell).join("<br>") : "—";
const area = (id) => id.split("-")[1];

function renderRtm(rows, withResults) {
  const totals = (keys, field) => keys.map((key) => `${label(key)} ${rows.filter((row) => row[field] === key).length}`).join(" · ");
  const output = ["# Requirements Traceability Matrix", "",
    "Status **Draft**. Generated by `scripts/docs/build-rtm.mjs`.", "",
    `Status totals · ${totals(statuses, "status")}`,
    `Risk class totals · ${totals(classes, "riskClass")}`, ""];
  for (const code of new Set(rows.map(({ ursId }) => area(ursId)))) {
    const columns = ["URS ID", "Risk class", "FS IDs", "Automated tests (kind)"];
    if (withResults) columns.push("Last result");
    columns.push("OQ IDs", "Status");
    output.push(`## ${code}`, "", `| ${columns.join(" | ")} |`, `| ${columns.map(() => "---").join(" | ")} |`);
    for (const row of rows.filter(({ ursId }) => area(ursId) === code)) {
      const cells = [row.ursId, label(row.riskClass), list(row.fsIds), list(row.tests.map(({ name, kind }) => `${name} (${kind})`))];
      if (withResults) cells.push(list(row.tests.map(({ outcome }) => outcome)));
      cells.push(list(row.oqIds), row.status);
      output.push(`| ${cells.join(" | ")} |`);
    }
    output.push("");
  }
  return output.join("\n");
}

function renderGaps(gaps) {
  const output = ["# Traceability Gaps", "", "Status **Draft**. Generated by `scripts/docs/build-rtm.mjs`.", "",
    `Total gaps · ${gaps.length}`, ""];
  for (const riskClass of classes.filter((key) => key !== "NotGxP")) {
    const group = gaps.filter((row) => row.riskClass === riskClass);
    output.push(`## ${riskClass} (${group.length})`, "");
    for (const { ursId } of group) output.push(`- ${ursId}`);
    if (group.length) output.push("");
  }
  return output.join("\n");
}

function main() {
  const { values } = parseArgs({ options: {
    documents: { type: "string" }, tags: { type: "string" }, trx: { type: "string", multiple: true },
    junit: { type: "string" }, "frontend-src": { type: "string" }, check: { type: "boolean" },
    "with-results": { type: "boolean" }, "output-dir": { type: "string" }, "update-baseline": { type: "boolean" },
    baseline: { type: "string", default: path.join(path.dirname(script), "rtm-baseline.json") },
  } });
  for (const key of ["documents", "tags", "trx", "junit", "frontend-src"]) {
    if (!values[key]) throw new Error(`Missing --${key}`);
  }
  if (values.check && (values["update-baseline"] || values["with-results"] || values["output-dir"])) {
    throw new Error("--check compares the committed files and cannot be combined with output or update flags");
  }
  const { rows, gaps, errors } = buildRtm({
    ...values, frontendSrc: values["frontend-src"],
  });
  if (errors.length) throw new Error(errors.join("\n"));

  const baseline = JSON.parse(fs.readFileSync(values.baseline, "utf8"));
  if (!baseline || !Array.isArray(baseline.covered) ||
      !baseline.covered.every((id) => typeof id === "string") || typeof baseline.highRiskGapsBlock !== "boolean") {
    throw new Error("Invalid RTM baseline");
  }
  const covered = new Set(rows.filter(({ status }) => status === "Covered").map(({ ursId }) => ursId));
  const committed = path.join(values.documents, "Validation", "Traceability");
  const outputs = { "RTM.md": renderRtm(rows, values["with-results"]), "Gaps.md": renderGaps(gaps) };
  if (values.check) {
    for (const [name, contents] of Object.entries(outputs)) {
      const file = path.join(committed, name);
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== contents) {
        errors.push(`${file} differs from generated output; regenerate the matrix`);
      }
    }
    for (const id of baseline.covered) {
      if (!covered.has(id)) errors.push(`${id} is no longer Covered`);
    }
    if (baseline.highRiskGapsBlock) {
      for (const { ursId, riskClass } of gaps) {
        if (riskClass === "High") errors.push(`${ursId} is a High risk Gap`);
      }
    }
    if (errors.length) throw new Error(errors.join("\n"));
    return;
  }
  const outputDir = values["output-dir"] ?? (values["with-results"] ? "evidence" : committed);
  fs.mkdirSync(outputDir, { recursive: true });
  for (const [name, contents] of Object.entries(outputs)) {
    if (values["with-results"] && name !== "RTM.md") continue;
    fs.writeFileSync(path.join(outputDir, name), contents);
  }
  if (values["update-baseline"]) {
    baseline.covered = [...new Set([...baseline.covered, ...covered])].sort();
    fs.writeFileSync(values.baseline, JSON.stringify(baseline, null, 2) + "\n");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
