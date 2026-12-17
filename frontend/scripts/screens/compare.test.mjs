import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { compareRuns } from "./compare.mjs";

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
});
