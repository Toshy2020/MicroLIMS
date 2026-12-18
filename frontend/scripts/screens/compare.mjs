import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diffAxeSummaries, parseAxeSummaryCsv } from "./axeSummary.mjs";
import { assertOutDirOutsideRepo, resolveWorktreeRoot } from "./guards.mjs";
import { pdfPageFilenameForShot } from "./naming.mjs";
import { inspectPdfBuffer } from "./pdfMeta.mjs";
import { diffPngBuffers } from "./pngDiff.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);

function listFilesWithExt(dir, ext) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Screenshot directory does not exist: "${dir}".`);
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
}

function readAxeCsvIfPresent(dir) {
  const csvPath = path.join(dir, "axe-summary.csv");
  if (!fs.existsSync(csvPath)) return [];
  return parseAxeSummaryCsv(fs.readFileSync(csvPath, "utf8"));
}

/**
 * Compares before and after PDF page counts (positive integers required).
 * @param {number | null | undefined} beforeCount
 * @param {number | null | undefined} afterCount
 */
export function comparePdfPageCount(beforeCount, afterCount) {
  const validBefore = Number.isInteger(beforeCount) && beforeCount > 0 ? beforeCount : null;
  const validAfter = Number.isInteger(afterCount) && afterCount > 0 ? afterCount : null;
  return {
    pageCountBefore: validBefore,
    pageCountAfter: validAfter,
    pageCountDelta: validBefore !== null && validAfter !== null ? validAfter - validBefore : null,
    pageCountMatch: validBefore !== null && validAfter !== null && validBefore === validAfter
  };
}

function getPdfMetaForFile(dir, pdfFilename) {
  const buf = fs.readFileSync(path.join(dir, pdfFilename));
  const parsed = inspectPdfBuffer(buf);
  return {
    pageCount: parsed.pageCount,
    orientation: parsed.orientation
  };
}

function listIndexedPdfPages(dir, stem) {
  const pagesDir = path.join(dir, "pdf-pages");
  if (!fs.existsSync(pagesDir)) return [];
  const prefix = `${stem}--page-`;
  const indices = [];
  for (const entry of fs.readdirSync(pagesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix) || !entry.name.toLowerCase().endsWith(".png")) {
      continue;
    }
    const rawNum = entry.name.slice(prefix.length, -4);
    if (/^\d+$/.test(rawNum)) {
      indices.push(Number(rawNum));
    }
  }
  return indices.sort((a, b) => a - b);
}

/**
 * Compares PDF outputs (added/missing, page counts, and per-page pixel diffs)
 * between two screenshot run directories.
 * @param {string} beforeDir
 * @param {string} afterDir
 */
export function comparePdfRuns(beforeDir, afterDir) {
  const beforeAbs = path.resolve(beforeDir);
  const afterAbs = path.resolve(afterDir);
  const beforePdfs = listFilesWithExt(beforeAbs, ".pdf");
  const afterPdfs = listFilesWithExt(afterAbs, ".pdf");

  const beforeSet = new Set(beforePdfs);
  const afterSet = new Set(afterPdfs);
  const missing = beforePdfs.filter((name) => !afterSet.has(name));
  const added = afterPdfs.filter((name) => !beforeSet.has(name));
  const common = beforePdfs.filter((name) => afterSet.has(name));

  const pairs = common.map((pdfFilename) => {
    const stem = pdfFilename.slice(0, -4);
    const shotFilename = `${stem}.png`;
    const metaBefore = getPdfMetaForFile(beforeAbs, pdfFilename);
    const metaAfter = getPdfMetaForFile(afterAbs, pdfFilename);
    const countInfo = comparePdfPageCount(metaBefore.pageCount, metaAfter.pageCount);
    const orientationMatch = metaBefore.orientation === metaAfter.orientation;

    const beforeIndexed = listIndexedPdfPages(beforeAbs, stem);
    const afterIndexed = listIndexedPdfPages(afterAbs, stem);
    const maxPage = Math.max(
      metaBefore.pageCount || 0,
      metaAfter.pageCount || 0,
      beforeIndexed.length > 0 ? beforeIndexed[beforeIndexed.length - 1] : 0,
      afterIndexed.length > 0 ? afterIndexed[afterIndexed.length - 1] : 0
    );

    const pages = [];
    for (let pageNum = 1; pageNum <= maxPage; pageNum++) {
      const relPagePath = pdfPageFilenameForShot(shotFilename, pageNum);
      const beforePageAbs = path.join(beforeAbs, relPagePath);
      const afterPageAbs = path.join(afterAbs, relPagePath);
      const hasBefore = fs.existsSync(beforePageAbs);
      const hasAfter = fs.existsSync(afterPageAbs);

      if (hasBefore && hasAfter) {
        const diff = diffPngBuffers(fs.readFileSync(beforePageAbs), fs.readFileSync(afterPageAbs));
        pages.push({
          page: pageNum,
          filename: relPagePath,
          status: "compared",
          ...diff
        });
      } else if (hasBefore && !hasAfter) {
        const sizeBefore = fs.statSync(beforePageAbs).size;
        pages.push({
          page: pageNum,
          filename: relPagePath,
          status: "missing_after",
          comparable: false,
          identicalBytes: false,
          diffPixels: null,
          totalPixels: null,
          pixelDiffRatio: null,
          sizeBefore,
          sizeAfter: 0,
          sizeDelta: -sizeBefore,
          reason: "PDF page PNG missing in after run."
        });
      } else if (!hasBefore && hasAfter) {
        const sizeAfter = fs.statSync(afterPageAbs).size;
        pages.push({
          page: pageNum,
          filename: relPagePath,
          status: "added_after",
          comparable: false,
          identicalBytes: false,
          diffPixels: null,
          totalPixels: null,
          pixelDiffRatio: null,
          sizeBefore: 0,
          sizeAfter,
          sizeDelta: sizeAfter,
          reason: "PDF page PNG added in after run."
        });
      } else {
        pages.push({
          page: pageNum,
          filename: relPagePath,
          status: "missing_both",
          comparable: false,
          identicalBytes: false,
          diffPixels: null,
          totalPixels: null,
          pixelDiffRatio: null,
          sizeBefore: 0,
          sizeAfter: 0,
          sizeDelta: 0,
          reason: "Rasterised PDF page PNG not found in either run."
        });
      }
    }

    const hasPageDiff = pages.some(
      (pg) =>
        pg.status !== "compared" ||
        !pg.comparable ||
        (pg.pixelDiffRatio !== null && pg.pixelDiffRatio > 0)
    );

    return {
      filename: pdfFilename,
      orientationBefore: metaBefore.orientation,
      orientationAfter: metaAfter.orientation,
      orientationMatch,
      ...countInfo,
      pages,
      changed: !countInfo.pageCountMatch || !orientationMatch || hasPageDiff
    };
  });

  const orientationMismatchCount = pairs.filter((p) => !p.orientationMatch).length;
  return {
    beforeCount: beforePdfs.length,
    afterCount: afterPdfs.length,
    added,
    missing,
    pairCount: pairs.length,
    changedCount: pairs.filter((p) => p.changed).length,
    pageCountMismatchCount: pairs.filter((p) => !p.pageCountMatch).length,
    orientationMismatchCount,
    changed: added.length > 0 || missing.length > 0 || pairs.some((p) => p.changed),
    pairs
  };
}

/**
 * Compares two screenshot run folders: added/missing shots, per-pair PNG pixel
 * diff ratio + file-size delta, PDF page counts + per-page pixel diffs, and axe deltas.
 * @param {string} beforeDir
 * @param {string} afterDir
 */
export function compareRuns(beforeDir, afterDir) {
  const beforeAbs = path.resolve(beforeDir);
  const afterAbs = path.resolve(afterDir);
  const beforeShots = listFilesWithExt(beforeAbs, ".png");
  const afterShots = listFilesWithExt(afterAbs, ".png");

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

  const pdf = comparePdfRuns(beforeAbs, afterAbs);

  const nonZeroDiffs = [];
  for (const name of missing) {
    nonZeroDiffs.push({
      kind: "screen-missing",
      filename: name,
      pixelDiffRatio: null,
      diffPixels: null,
      totalPixels: null,
      sizeDelta: null,
      reason: "Screenshot PNG missing in after run."
    });
  }
  for (const name of added) {
    nonZeroDiffs.push({
      kind: "screen-added",
      filename: name,
      pixelDiffRatio: null,
      diffPixels: null,
      totalPixels: null,
      sizeDelta: null,
      reason: "Screenshot PNG added in after run."
    });
  }
  for (const p of pairs) {
    if (!p.comparable || (p.pixelDiffRatio !== null && p.pixelDiffRatio > 0)) {
      nonZeroDiffs.push({
        kind: "screen",
        filename: p.filename,
        pixelDiffRatio: p.pixelDiffRatio,
        diffPixels: p.diffPixels,
        totalPixels: p.totalPixels,
        sizeDelta: p.sizeDelta,
        reason: p.reason ?? null
      });
    }
  }
  for (const name of pdf.missing) {
    nonZeroDiffs.push({
      kind: "pdf-missing",
      filename: name,
      pixelDiffRatio: null,
      diffPixels: null,
      totalPixels: null,
      sizeDelta: null,
      reason: "PDF missing in after run."
    });
  }
  for (const name of pdf.added) {
    nonZeroDiffs.push({
      kind: "pdf-added",
      filename: name,
      pixelDiffRatio: null,
      diffPixels: null,
      totalPixels: null,
      sizeDelta: null,
      reason: "PDF added in after run."
    });
  }
  for (const pdfPair of pdf.pairs) {
    if (!pdfPair.pageCountMatch) {
      nonZeroDiffs.push({
        kind: "pdf-page-count",
        filename: pdfPair.filename,
        pageCountBefore: pdfPair.pageCountBefore,
        pageCountAfter: pdfPair.pageCountAfter,
        pageCountDelta: pdfPair.pageCountDelta
      });
    }
    if (!pdfPair.orientationMatch) {
      nonZeroDiffs.push({
        kind: "pdf-orientation",
        filename: pdfPair.filename,
        orientationBefore: pdfPair.orientationBefore,
        orientationAfter: pdfPair.orientationAfter,
        reason: `Orientation changed (${pdfPair.orientationBefore} -> ${pdfPair.orientationAfter}).`
      });
    }
    for (const pg of pdfPair.pages) {
      if (
        pg.status !== "compared" ||
        !pg.comparable ||
        (pg.pixelDiffRatio !== null && pg.pixelDiffRatio > 0)
      ) {
        nonZeroDiffs.push({
          kind: "pdf-page",
          filename: pg.filename,
          page: pg.page,
          pixelDiffRatio: pg.pixelDiffRatio,
          diffPixels: pg.diffPixels,
          totalPixels: pg.totalPixels,
          sizeDelta: pg.sizeDelta,
          reason: pg.reason ?? null
        });
      }
    }
  }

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
    pdf,
    nonZeroDiffs,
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

function formatPixelDiff(diff) {
  const ratio = diff.pixelDiffRatio === null ? "n/a" : `${(diff.pixelDiffRatio * 100).toFixed(2)}%`;
  const px =
    diff.diffPixels !== null && diff.diffPixels !== undefined &&
    diff.totalPixels !== null && diff.totalPixels !== undefined
      ? ` (${diff.diffPixels}/${diff.totalPixels} px)`
      : "";
  return `${ratio}${px}`;
}

export function formatTextReport(result) {
  const lines = [
    `Before: ${result.beforeDir} (${result.beforeCount} shots)`,
    `After:  ${result.afterDir} (${result.afterCount} shots)`,
    `Pairs:  ${result.pairCount} (${result.changedCount} changed), Added: ${result.added.length}, Missing: ${result.missing.length}`,
    `Axe:    ${result.axeDeltas.beforeTotal} -> ${result.axeDeltas.afterTotal} (delta ${result.axeDeltas.deltaTotal >= 0 ? "+" : ""}${result.axeDeltas.deltaTotal})`
  ];

  if (result.pdf && (result.pdf.beforeCount > 0 || result.pdf.afterCount > 0)) {
    lines.push(
      `PDFs:   ${result.pdf.pairCount} (${result.pdf.changedCount} changed, ${result.pdf.pageCountMismatchCount} page-count mismatch, ${result.pdf.orientationMismatchCount} orientation mismatch), Added: ${result.pdf.added.length}, Missing: ${result.pdf.missing.length}`
    );
  }

  if (result.added.length > 0) {
    lines.push("", "Added shots:", ...result.added.map((s) => `  + ${s}`));
  }
  if (result.missing.length > 0) {
    lines.push("", "Missing shots:", ...result.missing.map((s) => `  - ${s}`));
  }

  lines.push("", "Pair diffs:");
  for (const p of result.pairs) {
    const deltaSign = p.sizeDelta >= 0 ? "+" : "";
    const note = p.reason ? ` (${p.reason})` : "";
    lines.push(`  ${p.filename}: pixelDiff=${formatPixelDiff(p)}, sizeDelta=${deltaSign}${p.sizeDelta}B${note}`);
  }

  if (result.pdf && (result.pdf.beforeCount > 0 || result.pdf.afterCount > 0)) {
    if (result.pdf.added.length > 0) {
      lines.push("", "Added PDFs:", ...result.pdf.added.map((s) => `  + ${s}`));
    }
    if (result.pdf.missing.length > 0) {
      lines.push("", "Missing PDFs:", ...result.pdf.missing.map((s) => `  - ${s}`));
    }
    lines.push("", "PDF diffs:");
    for (const pdfPair of result.pdf.pairs) {
      const countStatus = pdfPair.pageCountMatch
        ? `${pdfPair.pageCountBefore}p`
        : `${pdfPair.pageCountBefore}p -> ${pdfPair.pageCountAfter}p (MISMATCH)`;
      const orientNote = pdfPair.orientationMatch ? "" : " (MISMATCH)";
      lines.push(
        `  ${pdfPair.filename}: pages=${countStatus}, orientation=${pdfPair.orientationBefore}->${pdfPair.orientationAfter}${orientNote}`
      );
      for (const pg of pdfPair.pages) {
        const deltaSign = pg.sizeDelta >= 0 ? "+" : "";
        const note = pg.reason ? ` (${pg.reason})` : "";
        lines.push(`    ${pg.filename}: pixelDiff=${formatPixelDiff(pg)}, sizeDelta=${deltaSign}${pg.sizeDelta}B${note}`);
      }
    }
  }

  if (result.nonZeroDiffs && result.nonZeroDiffs.length > 0) {
    lines.push("", "Non-zero diffs:");
    for (const d of result.nonZeroDiffs) {
      if (d.kind === "pdf-page-count") {
        lines.push(
          `  ${d.filename}: pageCount ${d.pageCountBefore} -> ${d.pageCountAfter} (delta ${d.pageCountDelta >= 0 ? "+" : ""}${d.pageCountDelta})`
        );
      } else if (d.kind === "pdf-orientation") {
        lines.push(`  ${d.filename}: orientation ${d.orientationBefore} -> ${d.orientationAfter}`);
      } else if (
        d.kind === "screen-missing" ||
        d.kind === "screen-added" ||
        d.kind === "pdf-missing" ||
        d.kind === "pdf-added"
      ) {
        lines.push(`  ${d.filename}: ${d.kind} (${d.reason})`);
      } else {
        const note = d.reason ? ` (${d.reason})` : "";
        lines.push(`  ${d.filename}: pixelDiff=${formatPixelDiff(d)}${note}`);
      }
    }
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

  if (report.nonZeroDiffs.length > 0) {
    process.exitCode = 1;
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
