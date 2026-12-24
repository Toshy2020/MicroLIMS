import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  comparePdfPageCount,
  comparePdfRuns,
  compareRuns,
  formatTextReport
} from "./compare.mjs";

const COMPARE_SCRIPT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "compare.mjs");

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeSolidPng(rgb) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.from([
    0, rgb[0], rgb[1], rgb[2], 255, rgb[0], rgb[1], rgb[2], 255,
    0, rgb[0], rgb[1], rgb[2], 255, rgb[0], rgb[1], rgb[2], 255
  ]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const tempDirs = [];

afterEach(() => {
  for (const d of tempDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("compareRuns", () => {
  it("reports added, missing, pixelDiffRatio, and axe count deltas", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-compare-"));
    tempDirs.push(root);
    const beforeDir = path.join(root, "before");
    const afterDir = path.join(root, "after");
    fs.mkdirSync(beforeDir);
    fs.mkdirSync(afterDir);

    const blackPng = makeSolidPng([0, 0, 0]);
    const whitePng = makeSolidPng([255, 255, 255]);

    fs.writeFileSync(path.join(beforeDir, "same.png"), blackPng);
    fs.writeFileSync(path.join(beforeDir, "changed.png"), blackPng);
    fs.writeFileSync(path.join(beforeDir, "removed.png"), blackPng);

    fs.writeFileSync(path.join(afterDir, "same.png"), blackPng);
    fs.writeFileSync(path.join(afterDir, "changed.png"), whitePng);
    fs.writeFileSync(path.join(afterDir, "added.png"), whitePng);

    fs.writeFileSync(beforeDir + "/axe-summary.csv", "id,impact,count,pages\ncolor-contrast,serious,4,changed.png\n");
    fs.writeFileSync(afterDir + "/axe-summary.csv", "id,impact,count,pages\ncolor-contrast,serious,1,changed.png\n");

    const report = compareRuns(beforeDir, afterDir);
    expect(report.added).toEqual(["added.png"]);
    expect(report.missing).toEqual(["removed.png"]);
    expect(report.pairCount).toBe(2);
    expect(report.changedCount).toBe(1);

    const samePair = report.pairs.find((p) => p.filename === "same.png");
    const changedPair = report.pairs.find((p) => p.filename === "changed.png");
    expect(samePair?.pixelDiffRatio).toBe(0);
    expect(changedPair?.pixelDiffRatio).toBe(1);
    expect(report.axeDeltas).toEqual({
      beforeTotal: 4,
      afterTotal: 1,
      deltaTotal: -3,
      items: [{ id: "color-contrast", impact: "serious", beforeCount: 4, afterCount: 1, delta: -3 }]
    });
  });

  it("compares PDF page counts with explicit match and delta", () => {
    expect(comparePdfPageCount(1, 1)).toEqual({
      pageCountBefore: 1,
      pageCountAfter: 1,
      pageCountDelta: 0,
      pageCountMatch: true
    });
    expect(comparePdfPageCount(1, 2)).toEqual({
      pageCountBefore: 1,
      pageCountAfter: 2,
      pageCountDelta: 1,
      pageCountMatch: false
    });
    expect(comparePdfPageCount(null, 1)).toEqual({
      pageCountBefore: null,
      pageCountAfter: 1,
      pageCountDelta: null,
      pageCountMatch: false
    });
    expect(comparePdfPageCount(0, 0)).toEqual({
      pageCountBefore: null,
      pageCountAfter: null,
      pageCountDelta: null,
      pageCountMatch: false
    });
    expect(comparePdfPageCount(-1, 1.5)).toEqual({
      pageCountBefore: null,
      pageCountAfter: null,
      pageCountDelta: null,
      pageCountMatch: false
    });
  });

  it("compares PDF page counts, per-page pixel diffs, and prints non-zero diffs with file names", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-compare-pdf-"));
    tempDirs.push(root);
    const beforeDir = path.join(root, "before");
    const afterDir = path.join(root, "after");
    fs.mkdirSync(path.join(beforeDir, "pdf-pages"), { recursive: true });
    fs.mkdirSync(path.join(afterDir, "pdf-pages"), { recursive: true });

    const blackPng = makeSolidPng([0, 0, 0]);
    const whitePng = makeSolidPng([255, 255, 255]);
    const minimalPdf1 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] >>\nendobj\n%%EOF\n",
      "latin1"
    );
    const minimalPdf2 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] >>\nendobj\n2 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] >>\nendobj\n%%EOF\n",
      "latin1"
    );

    const shotStem = "qa--samples-id-coa--light--1440";
    fs.writeFileSync(path.join(beforeDir, `${shotStem}.png`), blackPng);
    fs.writeFileSync(path.join(afterDir, `${shotStem}.png`), blackPng);
    fs.writeFileSync(path.join(beforeDir, `${shotStem}.pdf`), minimalPdf1);
    fs.writeFileSync(path.join(afterDir, `${shotStem}.pdf`), minimalPdf2);
    fs.writeFileSync(path.join(beforeDir, "pdf-pages", `${shotStem}--page-1.png`), blackPng);
    fs.writeFileSync(path.join(afterDir, "pdf-pages", `${shotStem}--page-1.png`), whitePng);
    fs.writeFileSync(path.join(afterDir, "pdf-pages", `${shotStem}--page-2.png`), whitePng);

    const pdfReport = comparePdfRuns(beforeDir, afterDir);
    expect(pdfReport.pairCount).toBe(1);
    expect(pdfReport.changedCount).toBe(1);
    expect(pdfReport.pageCountMismatchCount).toBe(1);
    expect(pdfReport.pairs[0]).toMatchObject({
      filename: `${shotStem}.pdf`,
      pageCountBefore: 1,
      pageCountAfter: 2,
      pageCountDelta: 1,
      pageCountMatch: false,
      changed: true
    });
    expect(pdfReport.pairs[0].pages[0]).toMatchObject({
      page: 1,
      filename: `pdf-pages/${shotStem}--page-1.png`,
      status: "compared",
      pixelDiffRatio: 1
    });
    expect(pdfReport.pairs[0].pages[1]).toMatchObject({
      page: 2,
      filename: `pdf-pages/${shotStem}--page-2.png`,
      status: "added_after"
    });

    const fullReport = compareRuns(beforeDir, afterDir);
    expect(fullReport.nonZeroDiffs.map((d) => d.filename)).toEqual([
      `${shotStem}.pdf`,
      `pdf-pages/${shotStem}--page-1.png`,
      `pdf-pages/${shotStem}--page-2.png`
    ]);

    const text = formatTextReport(fullReport);
    expect(text).toContain("Non-zero diffs:");
    expect(text).toContain(`${shotStem}.pdf: pageCount 1 -> 2 (delta +1)`);
    expect(text).toContain(`pdf-pages/${shotStem}--page-1.png: pixelDiff=100.00% (4/4 px)`);
    expect(text).toContain(`pdf-pages/${shotStem}--page-2.png: pixelDiff=n/a`);
  });

  it("reports zero diffs for identical PDFs and ignores stale run-summary metadata", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-compare-pdf-zero-"));
    tempDirs.push(root);
    const beforeDir = path.join(root, "before");
    const afterDir = path.join(root, "after");
    fs.mkdirSync(path.join(beforeDir, "pdf-pages"), { recursive: true });
    fs.mkdirSync(path.join(afterDir, "pdf-pages"), { recursive: true });

    const lightPng = makeSolidPng([250, 250, 250]);
    const pdf1 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] >>\nendobj\n%%EOF\n",
      "latin1"
    );

    const shotStem = "qa--samples-id-coa--light--1440";
    fs.writeFileSync(path.join(beforeDir, `${shotStem}.png`), lightPng);
    fs.writeFileSync(path.join(afterDir, `${shotStem}.png`), lightPng);
    fs.writeFileSync(path.join(beforeDir, `${shotStem}.pdf`), pdf1);
    fs.writeFileSync(path.join(afterDir, `${shotStem}.pdf`), pdf1);
    fs.writeFileSync(path.join(beforeDir, "pdf-pages", `${shotStem}--page-1.png`), lightPng);
    fs.writeFileSync(path.join(afterDir, "pdf-pages", `${shotStem}--page-1.png`), lightPng);

    // Deliberately bogus run-summary.json must be ignored by getPdfMetaForFile.
    fs.writeFileSync(
      path.join(afterDir, "run-summary.json"),
      JSON.stringify({
        shots: [{ pdfPath: `${shotStem}.pdf`, pdfPageCount: 99, pdfOrientation: "landscape" }]
      })
    );

    const report = compareRuns(beforeDir, afterDir);
    expect(report.pdf.changed).toBe(false);
    expect(report.pdf.changedCount).toBe(0);
    expect(report.pdf.pageCountMismatchCount).toBe(0);
    expect(report.pdf.orientationMismatchCount).toBe(0);
    expect(report.pdf.pairs[0]).toMatchObject({
      pageCountBefore: 1,
      pageCountAfter: 1,
      pageCountMatch: true,
      orientationBefore: "portrait",
      orientationAfter: "portrait",
      orientationMatch: true,
      changed: false
    });
    expect(report.nonZeroDiffs).toEqual([]);

    const text = formatTextReport(report);
    expect(text).toContain(`${shotStem}.png: pixelDiff=0.00% (0/4 px)`);
    expect(text).toContain(`pdf-pages/${shotStem}--page-1.png: pixelDiff=0.00% (0/4 px)`);

    const cli = spawnSync(process.execPath, [COMPARE_SCRIPT_PATH, beforeDir, afterDir], {
      encoding: "utf8"
    });
    expect(cli.status).toBe(0);
  });

  it("reports missing/added PDFs and orientation mismatches in pdf.changed, nonZeroDiffs, and CLI exit code 1", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-compare-pdf-mismatch-"));
    tempDirs.push(root);
    const beforeDir = path.join(root, "before");
    const afterDir = path.join(root, "after");
    fs.mkdirSync(path.join(beforeDir, "pdf-pages"), { recursive: true });
    fs.mkdirSync(path.join(afterDir, "pdf-pages"), { recursive: true });

    const lightPng = makeSolidPng([255, 255, 255]);
    const darkPng = makeSolidPng([18, 18, 18]);
    const portraitPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] >>\nendobj\n%%EOF\n",
      "latin1"
    );
    const landscapePdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /MediaBox [0 0 595.92 842.88] /Rotate 90 >>\nendobj\n%%EOF\n",
      "latin1"
    );

    const commonStem = "qa--samples-id-coa--light--1440";
    const missingStem = "qa--samples-id-report--light--1440";
    const addedStem = "analyst--cryovials-id-report--dark--1440";

    // Light vs dark PNG pair proves non-zero screen pixel diff as well.
    fs.writeFileSync(path.join(beforeDir, `${commonStem}.png`), lightPng);
    fs.writeFileSync(path.join(afterDir, `${commonStem}.png`), darkPng);
    fs.writeFileSync(path.join(beforeDir, `${commonStem}.pdf`), portraitPdf);
    fs.writeFileSync(path.join(afterDir, `${commonStem}.pdf`), landscapePdf);
    fs.writeFileSync(path.join(beforeDir, "pdf-pages", `${commonStem}--page-1.png`), lightPng);
    fs.writeFileSync(path.join(afterDir, "pdf-pages", `${commonStem}--page-1.png`), lightPng);

    fs.writeFileSync(path.join(beforeDir, `${missingStem}.pdf`), portraitPdf);
    fs.writeFileSync(path.join(afterDir, `${addedStem}.pdf`), portraitPdf);

    const report = compareRuns(beforeDir, afterDir);
    expect(report.pdf.missing).toEqual([`${missingStem}.pdf`]);
    expect(report.pdf.added).toEqual([`${addedStem}.pdf`]);
    expect(report.pdf.orientationMismatchCount).toBe(1);
    expect(report.pdf.changed).toBe(true);
    expect(report.pdf.pairs[0]).toMatchObject({
      filename: `${commonStem}.pdf`,
      orientationBefore: "portrait",
      orientationAfter: "landscape",
      orientationMatch: false,
      changed: true
    });

    expect(report.nonZeroDiffs.map((d) => [d.kind, d.filename])).toEqual([
      ["screen", `${commonStem}.png`],
      ["pdf-missing", `${missingStem}.pdf`],
      ["pdf-added", `${addedStem}.pdf`],
      ["pdf-orientation", `${commonStem}.pdf`]
    ]);

    const cli = spawnSync(process.execPath, [COMPARE_SCRIPT_PATH, beforeDir, afterDir], {
      encoding: "utf8"
    });
    expect(cli.status).toBe(1);
    expect(cli.stdout).toContain(`${commonStem}.png: pixelDiff=100.00% (4/4 px)`);
    expect(cli.stdout).toContain(`${commonStem}.pdf: orientation portrait -> landscape`);
  });

  it("exits 1 from CLI when only an added or missing PNG differs", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-compare-cli-added-"));
    tempDirs.push(root);
    const beforeDir = path.join(root, "before");
    const afterDir = path.join(root, "after");
    fs.mkdirSync(beforeDir);
    fs.mkdirSync(afterDir);

    const lightPng = makeSolidPng([255, 255, 255]);
    fs.writeFileSync(path.join(beforeDir, "same.png"), lightPng);
    fs.writeFileSync(path.join(afterDir, "same.png"), lightPng);
    fs.writeFileSync(path.join(afterDir, "extra.png"), lightPng);

    const cli = spawnSync(process.execPath, [COMPARE_SCRIPT_PATH, beforeDir, afterDir], {
      encoding: "utf8"
    });
    expect(cli.status).toBe(1);
    expect(cli.stdout).toContain("extra.png: screen-added");
  });
});
