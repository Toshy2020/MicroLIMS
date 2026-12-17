import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diffAxeSummaries, parseAxeSummaryCsv } from "./axeSummary.mjs";
import { assertOutDirOutsideRepo, resolveWorktreeRoot } from "./guards.mjs";
import { diffPngBuffers } from "./pngDiff.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);

function listPngShots(dir) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Screenshot directory does not exist: "${dir}".`);
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".png"))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
}

function readAxeCsvIfPresent(dir) {
  const csvPath = path.join(dir, "axe-summary.csv");
  if (!fs.existsSync(csvPath)) return [];
  return parseAxeSummaryCsv(fs.readFileSync(csvPath, "utf8"));
}

/**
 * Compares two screenshot run folders: added/missing shots, per-pair PNG pixel
 * diff ratio + file-size delta, and axe violation count deltas.
 * @param {string} beforeDir
 * @param {string} afterDir
 */
export function compareRuns(beforeDir, afterDir) {
  const beforeAbs = path.resolve(beforeDir);
  const afterAbs = path.resolve(afterDir);
  const beforeShots = listPngShots(beforeAbs);
  const afterShots = listPngShots(afterAbs);

  const beforeSet = new Set(beforeShots);
  const afterSet = new Set(afterShots);

  const missing = beforeShots.filter((name) => !afterSet.has(name));
  const added = afterShots.filter((name) => !beforeSet.has(name));
  const common = beforeShots.filter((name) => afterSet.has(name));

  const pairs = common.map((name) => {
    const bufBefore = fs.readFileSync(path.join(beforeAbs, name));
    const bufAfter = fs.readFileSync(path.join(afterAbs, name));
    const diff = diffPngBuffers(bufBefore, bufAfter);
    return {
      filename: name,
      ...diff
    };
  });

  const changedPairs = pairs.filter(
    (p) => (p.pixelDiffRatio !== null && p.pixelDiffRatio > 0) || p.sizeDelta !== 0
  );

  const axeBefore = readAxeCsvIfPresent(beforeAbs);
  const axeAfter = readAxeCsvIfPresent(afterAbs);
  const axeDeltas = diffAxeSummaries(axeBefore, axeAfter);

  return {
    beforeDir: beforeAbs,
    afterDir: afterAbs,
    beforeCount: beforeShots.length,
    afterCount: afterShots.length,
    added,
    missing,
    pairCount: pairs.length,
    changedCount: changedPairs.length,
    pairs,
    axeDeltas
  };
}

function parseArgs(argv) {
  const positional = [];
  let before = null;
  let after = null;
  let out = null;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[i + 1];
    if (eq < 0 && val !== undefined && !val.startsWith("--")) i++;
    if (key === "before") before = val;
    else if (key === "after") after = val;
    else if (key === "out") out = val;
  }

  return {
    before: before || positional[0] || null,
    after: after || positional[1] || null,
    out,
    json
  };
}

function formatTextReport(result) {
  const lines = [
    `Before: ${result.beforeDir} (${result.beforeCount} shots)`,
    `After:  ${result.afterDir} (${result.afterCount} shots)`,
    `Pairs:  ${result.pairCount} (${result.changedCount} changed), Added: ${result.added.length}, Missing: ${result.missing.length}`,
    `Axe:    ${result.axeDeltas.beforeTotal} -> ${result.axeDeltas.afterTotal} (delta ${result.axeDeltas.deltaTotal >= 0 ? "+" : ""}${result.axeDeltas.deltaTotal})`
  ];

  if (result.added.length > 0) {
    lines.push("", "Added shots:", ...result.added.map((s) => `  + ${s}`));
  }
  if (result.missing.length > 0) {
    lines.push("", "Missing shots:", ...result.missing.map((s) => `  - ${s}`));
  }

  lines.push("", "Pair diffs:");
  for (const p of result.pairs) {
    const ratio = p.pixelDiffRatio === null ? "n/a" : `${(p.pixelDiffRatio * 100).toFixed(2)}%`;
    const deltaSign = p.sizeDelta >= 0 ? "+" : "";
    const note = p.reason ? ` (${p.reason})` : "";
    lines.push(`  ${p.filename}: pixelDiff=${ratio}, sizeDelta=${deltaSign}${p.sizeDelta}B${note}`);
  }

  if (result.axeDeltas.items.length > 0) {
    lines.push("", "Axe deltas:");
    for (const item of result.axeDeltas.items) {
      const sign = item.delta >= 0 ? "+" : "";
      lines.push(`  ${item.id} (${item.impact}): ${item.beforeCount} -> ${item.afterCount} (${sign}${item.delta})`);
    }
  }
  return lines.join("\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.before || !args.after) {
    throw new Error("Usage: compare.mjs <beforeDir> <afterDir> [--out <report.json>] [--json]");
  }

  const report = compareRuns(args.before, args.after);
  if (args.out) {
    const safeOutFile = assertOutDirOutsideRepo(path.resolve(args.out), REPO_ROOT);
    fs.mkdirSync(path.dirname(safeOutFile), { recursive: true });
    fs.writeFileSync(safeOutFile, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report));
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
