#!/usr/bin/env node
// Validates the specification set under documents/: IDs, cross-references,
// document headers and code locations. It does not judge content.
// Node built-ins only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkManual, checkSopTemplates } from "./check-manual.mjs";
export { checkManual, checkSopTemplates } from "./check-manual.mjs";

// Ordinal comparison: localeCompare depends on the host locale, so output would differ between Windows and Linux CI.
const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const AREAS = new Set(
  "RCV MIC PAT WAT ENV ACL PHY INS MED SOL CRY WST INV EQP OOS MON REV SIG AUD RPT MDM NTF ADM SEC QLT ERP STB RET IDN EMA PHO".split(" "),
);
const SKIPPED_DIRS = new Set(["DocumentControl", "_templates"]);
const ID_PATTERNS = {
  URS: /^URS-([A-Z]{3})-\d{3}$/,
  FS: /^FS-([A-Z]{3})-\d{3}$/,
  CALC: /^CALC-\d{3}$/,
  CONF: /^CONF-\d{3}$/,
};
const HEADER_FIELDS = [
  "Document number", "Title", "Version", "Status", "Author", "Reviewer", "Approver", "Effective date",
];

function listMarkdown(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => ordinal(a.name, b.name))) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) listMarkdown(path.join(dir, entry.name), out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const idRegex = /\b(?:URS|FS|CALC|CONF)-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g;


export const classifyRisk = (rpn) => rpn >= 12 ? "High" : rpn >= 6 ? "Medium" : "Low";
export const isNonGxp = (entry) => /^No\b/i.test(entry.fields.GxP?.value ?? "");
export const isBrowserOnly = (entry) => entry.fields.Layer?.value === "Browser only";
export const isWithdrawn = (entry) => /^Withdrawn\b/.test(entry.fields.Status?.value ?? "");

function validationFiles(rootDir, folder, prefix) {
  const dir = path.join(rootDir, "Validation", folder);
  const pattern = new RegExp(`^${prefix}-[A-Z]{3}\\.md$`);
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).sort().filter((name) => pattern.test(name)).map((name) => path.join(dir, name))
    : [];
}

function isDraftRiskDocument(lines) {
  let inFence = false;
  const statuses = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    if (/^##+\s/.test(line) || /^\s*\|\s*`?URS-/.test(line)) break;
    const match = /^\|\s*Status\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (match) statuses.push(match[1]);
  }
  return statuses.length === 1 && statuses[0] === "Draft";
}

export function parseRiskRows(rootDir, ursIds, err = () => {}) {
  const rows = new Map();
  for (const file of validationFiles(rootDir, "RiskAssessment", "RA")) {
    const area = path.basename(file).slice(3, 6);
    const seen = new Set();
    let inFence = false;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    const isDraft = isDraftRiskDocument(lines);
    const scopeHeader = lines.find((line) => /^\|\s*Requirement scope\s*\|/.test(line));
    const scopeMatch = scopeHeader?.match(/^\|\s*Requirement scope\s*\|\s*(URS-[A-Z]{3}-\d{3}(?:,\s*URS-[A-Z]{3}-\d{3})*)\s*\|$/);
    const scope = isDraft && scopeMatch ? new Set(scopeMatch[1].split(/,\s*/)) : null;
    if (scopeHeader && !scope) err(file, 1, "Requirement scope must list URS IDs in a Draft risk assessment");
    for (const id of scope ?? []) {
      const urs = ursIds?.get(id);
      if (ID_PATTERNS.URS.exec(id)?.[1] !== area || (ursIds && !urs)) {
        err(file, 1, `Requirement scope names an unknown or unrelated ${id}`);
      }
    }
    lines.forEach((line, index) => {
      if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
      if (inFence) return;
      if (!/^\s*\|\s*`?URS-/.test(line)) return;
      const cells = line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim());
      const [idCell, failure, severity, probability, detectability, priority, writtenClass] = cells;
      const id = idCell.replace(/^`|`$/g, "");
      const report = (message) => err(file, index + 1, message);
      if (seen.has(id) || rows.has(id)) report(`${id} has a duplicate risk row`);
      if (scope && !scope.has(id)) report(`${id} is outside the declared requirement scope`);
      seen.add(id);
      const urs = ursIds?.get(id);
      if (ursIds && !urs) report(`risk row names unknown ${id}`);
      if (ID_PATTERNS.URS.exec(id)?.[1] !== area) report(`${id} is in the wrong risk area`);
      if (cells.length !== 9 || !line.trimEnd().endsWith("|")) {
        report(`${id} risk row must have nine cells`);
        return;
      }
      if (failure === "Not GxP — not assessed") {
        if ((urs && !isNonGxp(urs)) || cells.slice(2).some(Boolean)) report(`${id} has an invalid Not GxP risk row`);
        else rows.set(id, { s: 0, p: 0, d: 0, rpn: 0, riskClass: "NotGxP" });
        return;
      }
      if (urs && isNonGxp(urs)) report(`${id} must use the Not GxP risk row`);
      // An unscored draft stays Unassessed in the traceability matrix.
      const unscored = cells.slice(2, 6).every((cell) => /^\[SITE: [^\]]+\]$/.test(cell));
      if (isDraft && unscored && (writtenClass === "Unassessed" || /^\[SITE: [^\]]+\]$/.test(writtenClass))) return;
      const scores = [severity, probability, detectability];
      scores.forEach((score, i) => {
        if (!/^[1-3]$/.test(score)) report(`${id} ${"SPD"[i]} must be an integer from 1 to 3`);
      });
      if (!scores.every((score) => /^[1-3]$/.test(score))) return;
      const [s, p, d] = scores.map(Number);
      const rpn = s * p * d;
      const riskClass = classifyRisk(rpn);
      if (!/^\d+$/.test(priority) || Number(priority) !== rpn) report(`${id} RPN must equal S × P × D (${rpn})`);
      if (writtenClass !== riskClass) report(`${id} has class ${writtenClass}, expected ${riskClass} for RPN ${rpn}`);
      rows.set(id, { s, p, d, rpn, riskClass });
    });
    for (const [id, urs] of ursIds ?? []) {
      if (id.startsWith(`URS-${area}-`) && /^Yes\b/i.test(urs.fields.GxP?.value ?? "") &&
          !isWithdrawn(urs) && (!scope || scope.has(id)) && !seen.has(id)) err(file, 1, `${id} has no risk row`);
    }
  }
  return rows;
}

function parseOqEntries(rootDir, ursIds, err) {
  const scripts = new Map();
  for (const file of validationFiles(rootDir, "OQ", "OQ")) {
    const area = path.basename(file).slice(3, 6);
    let current;
    let inFence = false;
    fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
      if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
      if (inFence) return;
      const n = index + 1;
      const heading = /^###\s+(OQ-\S+)/.exec(line);
      if (/^#{1,3}\s/.test(line)) current = undefined;
      if (heading) {
        const [, id] = heading;
        if (!new RegExp(`^###\\s+OQ-${area}-\\d{2}\\s*$`).test(line)) err(file, n, `invalid OQ ID ${id}`);
        else if (scripts.has(id)) err(file, n, `duplicate OQ ID ${id}`);
        else {
          current = { file, line: n, requirements: new Set() };
          scripts.set(id, current);
        }
      }
      if (current && line.startsWith("**Requirements:**")) {
        for (const id of line.match(/\bURS-[A-Z0-9-]+\b/g) ?? []) {
          if (!ursIds.has(id)) err(file, n, `OQ names unknown ${id}`);
          else current.requirements.add(id);
        }
      }
    });
  }
  for (const [id, script] of scripts) {
    if (script.requirements.size === 0) err(script.file, script.line, `${id} has no known Requirements URS IDs`);
  }
  return scripts;
}

export function checkDocuments(rootDir, repoRoot) {
  return { errors: [...readDocuments(rootDir, repoRoot).errors, ...checkManual(rootDir), ...checkSopTemplates(rootDir, repoRoot)] };
}

export function readDocuments(rootDir, repoRoot) {
  const errors = [];
  const display = (file) => {
    const rel = path.relative(repoRoot, file);
    return (rel.startsWith("..") || path.isAbsolute(rel) ? path.relative(rootDir, file) : rel).split(path.sep).join("/");
  };
  const err = (file, line, msg) => errors.push(`${display(file)}:${line} ${msg}`);

  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    errors.push(`${rootDir}:1 documents folder not found`);
    return { errors };
  }

  const defs = new Map(); // id -> [{file,line}]
  const entries = []; // URS/FS entries
  const conflictBodies = []; // text of each CONF entry in Conflicts.md
  const files = listMarkdown(rootDir);

  const define = (id, file, line) => {
    if (!defs.has(id)) defs.set(id, []);
    defs.get(id).push({ file, line });
  };

  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    const base = path.basename(file);
    const nameMatch = /^(URS|FS)-([A-Z]{3})\.md$/.exec(base);
    const isConflicts = base === "Conflicts.md";
    let inFence = false;
    let current = null; // current URS/FS entry
    let currentConf = null;
    let definesUrsFs = false;
    let firstEntryLine = Infinity;

    const closeEntry = () => { current = null; };

    lines.forEach((text, idx) => {
      const n = idx + 1;
      if (/^\s*(```|~~~)/.test(text)) { inFence = !inFence; return; }
      if (inFence) return;

      const heading = /^#{1,6}\s+((?:URS|FS|CALC|CONF)-\S+)\s*$/.exec(text);
      const row = /^\|\s*((?:CALC|CONF)-[A-Za-z0-9-]+)\s*\|/.exec(text);
      const defined = heading ? heading[1] : row ? row[1] : null;

      if (/^#{1,6}\s/.test(text) && !heading) { closeEntry(); currentConf = null; }

      if (defined) {
        const kind = defined.split("-")[0];
        const m = ID_PATTERNS[kind].exec(defined);
        if (!m) { err(file, n, `${defined} does not match the ID pattern ${ID_PATTERNS[kind].source}`); closeEntry(); currentConf = null; return; }
        if ((kind === "URS" || kind === "FS") && !AREAS.has(m[1])) {
          err(file, n, `${defined} uses unknown area code ${m[1]}`);
        }
        if (kind === "URS" || kind === "FS") {
          if (nameMatch && nameMatch[1] !== kind) err(file, n, `${defined} is a ${kind} entry in a ${nameMatch[1]} file`);
          else if (nameMatch && nameMatch[2] !== m[1]) err(file, n, `${defined} is in the wrong area file (${base})`);
          definesUrsFs = true;
          firstEntryLine = Math.min(firstEntryLine, n);
          current = { id: defined, kind, file, line: n, fields: {} };
          entries.push(current);
          currentConf = null;
        } else {
          closeEntry();
          if (kind === "CONF" && isConflicts && heading) { currentConf = { id: defined, text: "" }; conflictBodies.push(currentConf); }
        }
        define(defined, file, n);
        return;
      }

      if (currentConf) currentConf.text += text + "\n";
      if (current) {
        const f = /^\*\*([A-Za-z ]+):\*\*\s*(.*)$/.exec(text);
        if (f) {
          const key = f[1];
          if (current.fields[key] === undefined) current.fields[key] = { value: f[2].trim(), line: n };
        }
      }
    });
    // table-row CONF entries are matched above only when `defined` handled them;
    // make their text available for URS coverage.
    if (isConflicts) {
      lines.forEach((text) => {
        const r = /^\|\s*(CONF-\d{3})\s*\|/.exec(text);
        if (r) conflictBodies.push({ id: r[1], text });
      });
    }

    // Header table for URS/FS documents.
    if (nameMatch || definesUrsFs) {
      const headerLines = lines.slice(0, Number.isFinite(firstEntryLine) ? firstEntryLine - 1 : lines.length);
      const found = [];
      headerLines.forEach((t, i) => {
        const r = /^\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$/.exec(t);
        if (r) found.push({ label: r[1], value: r[2], line: i + 1 });
      });
      let last = -1;
      for (const field of HEADER_FIELDS) {
        const idxF = found.findIndex((x) => x.label.toLowerCase() === field.toLowerCase());
        if (idxF < 0) { err(file, 1, `header field "${field}" is missing`); continue; }
        if (!found[idxF].value) err(file, found[idxF].line, `header field "${field}" is empty`);
        if (idxF < last) err(file, found[idxF].line, `header field "${field}" is out of order`);
        last = Math.max(last, idxF);
      }
      if (!headerLines.some((t) => /change history/i.test(t))) err(file, 1, 'header is missing the "Change history" table');
    }
  }

  // Unique IDs across all files.
  for (const [id, locs] of defs) {
    if (locs.length > 1) {
      for (const l of locs) {
        const others = locs.filter((o) => o !== l).map((o) => `${display(o.file)}:${o.line}`).join(", ");
        err(l.file, l.line, `${id} is defined more than once (duplicate; also at ${others})`);
      }
    }
  }

  const ursIds = new Map(entries.filter((e) => e.kind === "URS").map((e) => [e.id, e]));
  const conflictIds = new Set([...defs.keys()].filter((k) => k.startsWith("CONF-")));
  const satisfied = new Set();

  for (const e of entries) {
    const field = (k) => e.fields[k];
    if (e.kind === "URS") {
      const st = field("Status");
      if (!st) err(e.file, e.line, `${e.id} has no **Status:** field`);
      else if (!/^(Active|Withdrawn)\b/.test(st.value)) err(e.file, st.line, `${e.id} Status must be Active or Withdrawn, found "${st.value}"`);
      continue;
    }
    // FS entry
    const sat = field("Satisfies");
    if (!sat || !sat.value) err(e.file, sat ? sat.line : e.line, `${e.id} has no **Satisfies:** URS IDs`);
    else {
      for (const id of sat.value.split(/[,;\s]+/).filter(Boolean)) {
        if (!ID_PATTERNS.URS.test(id)) err(e.file, sat.line, `${e.id} Satisfies "${id}" which is not a URS ID`);
        else if (!ursIds.has(id)) err(e.file, sat.line, `${e.id} Satisfies unknown ${id}`);
        else {
          if (/^Withdrawn\b/.test(ursIds.get(id).fields.Status?.value ?? "")) err(e.file, sat.line, `${e.id} Satisfies withdrawn ${id}`);
          satisfied.add(id);
        }
      }
    }
    const layer = field("Layer");
    if (layer && !isBrowserOnly(e)) err(e.file, layer.line, `${e.id} Layer must be "Browser only", found "${layer.value}"`);
    const code = field("Code");
    if (!code) err(e.file, e.line, `${e.id} has no **Code:** location`);
    else {
      const m = /^`([^`]+)`/.exec(code.value);
      if (isBrowserOnly(e)) {
        for (const match of code.value.matchAll(/`([^`]+)`/g)) {
          const location = match[1];
          // Later backticks may name methods alongside the repository paths.
          const isPath = match.index === 0 || /[/\\]/.test(location) || fs.existsSync(path.resolve(repoRoot, location));
          if (isPath && !location.startsWith("frontend/")) {
            err(e.file, code.line, `${e.id} is Browser only but Code path ${location} is not under frontend/`);
          }
        }
      }
      if (!m) err(e.file, code.line, `${e.id} Code must start with a backticked repo-relative path`);
      else {
        const target = path.resolve(repoRoot, m[1]);
        const rel = path.relative(repoRoot, target);
        if (rel.startsWith("..") || path.isAbsolute(m[1])) err(e.file, code.line, `${e.id} Code path ${m[1]} is outside the repository`);
        else if (!fs.existsSync(target)) err(e.file, code.line, `${e.id} Code path ${m[1]} does not exist`);
      }
    }
    const conf = field("Conflicts");
    if (conf && conf.value) {
      for (const id of conf.value.split(/[,;\s]+/).filter(Boolean)) {
        if (!conflictIds.has(id)) err(e.file, conf.line, `${e.id} Conflicts names unknown ${id}`);
      }
    }
  }

  for (const [id, e] of ursIds) {
    if (isWithdrawn(e)) continue;
    const inConflict = conflictBodies.some((c) => c.text.match(idRegex)?.includes(id));
    if (!satisfied.has(id) && !inConflict) {
      err(e.file, e.line, `${id} is Active but no FS entry Satisfies it and no Conflicts.md entry names it`);
    }
  }

  const riskRows = parseRiskRows(rootDir, ursIds, err);
  const oqEntries = parseOqEntries(rootDir, ursIds, err);
  return { errors, entries, riskRows, oqEntries };
}

// CLI: node check-documents.mjs <documents-dir>
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootArg = process.argv[2];
  if (!rootArg) {
    console.error("usage: node scripts/docs/check-documents.mjs <documents-dir>");
    process.exit(2);
  }
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const { errors } = checkDocuments(path.resolve(rootArg), repoRoot);
  for (const e of errors) console.log(e);
  if (errors.length > 0) {
    console.error(`${errors.length} error(s)`);
    process.exit(1);
  }
}
