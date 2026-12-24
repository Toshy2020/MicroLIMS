import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { decodePng, diffPngBuffers, isPngUniform } from "./pngDiff.mjs";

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

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function makeRgbaPng(width, height, pixels, options = {}) {
  const filterTypes = options.filterTypes ?? Array.from({ length: height }, () => 0);
  const interlace = options.interlace ?? 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[12] = interlace;

  const bpp = 4;
  const stride = width * bpp;
  const flat = Buffer.alloc(height * stride);
  for (let i = 0; i < width * height; i++) {
    const p = pixels[i];
    flat[i * 4] = p[0];
    flat[i * 4 + 1] = p[1];
    flat[i * 4 + 2] = p[2];
    flat[i * 4 + 3] = p[3];
  }

  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const filterType = filterTypes[y] ?? 0;
    const rowStart = y * (1 + stride);
    raw[rowStart] = filterType;
    for (let x = 0; x < stride; x++) {
      const cur = flat[y * stride + x];
      const left = x >= bpp ? flat[y * stride + x - bpp] : 0;
      const up = y > 0 ? flat[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? flat[(y - 1) * stride + x - bpp] : 0;
      let encoded;
      if (filterType === 0) encoded = cur;
      else if (filterType === 1) encoded = (cur - left) & 0xff;
      else if (filterType === 2) encoded = (cur - up) & 0xff;
      else if (filterType === 3) encoded = (cur - ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) encoded = (cur - paethPredictor(left, up, upLeft)) & 0xff;
      else throw new Error(`Unsupported test filterType ${filterType}`);
      raw[rowStart + 1 + x] = encoded;
    }
  }

  const idat = deflateSync(raw);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

describe("pngDiff", () => {
  it("decodes 8-bit RGBA PNGs and computes exact pixelDiffRatio", () => {
    const black = [0, 0, 0, 255];
    const white = [255, 255, 255, 255];
    const pngA = makeRgbaPng(2, 2, [black, black, black, black]);
    const pngB = makeRgbaPng(2, 2, [black, white, black, black]);

    const decoded = decodePng(pngA);
    expect(decoded.supported).toBe(true);
    if (decoded.supported) {
      expect(decoded.width).toBe(2);
      expect(decoded.height).toBe(2);
    }

    const same = diffPngBuffers(pngA, pngA);
    expect(same.comparable).toBe(true);
    expect(same.pixelDiffRatio).toBe(0);
    expect(same.diffPixels).toBe(0);

    const diff = diffPngBuffers(pngA, pngB);
    expect(diff.comparable).toBe(true);
    expect(diff.diffPixels).toBe(1);
    expect(diff.totalPixels).toBe(4);
    expect(diff.pixelDiffRatio).toBe(0.25);
  });

  it("decodes PNG scanlines using filters 1 (Sub), 2 (Up), 3 (Average), and 4 (Paeth)", () => {
    const pixels = [
      [10, 20, 30, 255], [40, 50, 60, 255], [70, 80, 90, 255],
      [15, 25, 35, 255], [45, 55, 65, 255], [75, 85, 95, 255],
      [20, 30, 40, 255], [50, 60, 70, 255], [80, 90, 100, 255],
      [25, 35, 45, 255], [55, 65, 75, 255], [85, 95, 105, 255]
    ];
    const baseline = makeRgbaPng(3, 4, pixels, { filterTypes: [0, 0, 0, 0] });
    const filtered = makeRgbaPng(3, 4, pixels, { filterTypes: [1, 2, 3, 4] });

    const decodedFiltered = decodePng(filtered);
    expect(decodedFiltered.supported).toBe(true);

    const compared = diffPngBuffers(baseline, filtered);
    expect(compared.comparable).toBe(true);
    expect(compared.diffPixels).toBe(0);
    expect(compared.totalPixels).toBe(12);
    expect(compared.pixelDiffRatio).toBe(0);

    const modifiedPixels = pixels.map((p, idx) => (idx === 10 ? [255, 0, 0, 255] : p));
    const filteredChanged = makeRgbaPng(3, 4, modifiedPixels, { filterTypes: [1, 2, 3, 4] });
    const changed = diffPngBuffers(baseline, filteredChanged);
    expect(changed.comparable).toBe(true);
    expect(changed.diffPixels).toBe(1);
    expect(changed.totalPixels).toBe(12);
  });

  it("refuses interlaced PNGs without throwing", () => {
    const p = [10, 20, 30, 255];
    const flat = makeRgbaPng(1, 1, [p]);
    const interlaced = makeRgbaPng(1, 1, [p], { interlace: 1 });

    expect(decodePng(interlaced)).toEqual({
      supported: false,
      reason: "Unsupported PNG format (bitDepth=8, colorType=6, interlace=1)."
    });

    const diff = diffPngBuffers(flat, interlaced);
    expect(diff.comparable).toBe(false);
    expect(diff.pixelDiffRatio).toBeNull();
    expect(diff.reason).toBe("Unsupported PNG format (bitDepth=8, colorType=6, interlace=1).");
  });

  it("reports dimension mismatches without throwing", () => {
    const p = [10, 20, 30, 255];
    const small = makeRgbaPng(1, 1, [p]);
    const larger = makeRgbaPng(2, 1, [p, p]);
    const diff = diffPngBuffers(small, larger);
    expect(diff.comparable).toBe(false);
    expect(diff.pixelDiffRatio).toBeNull();
    expect(diff.reason).toMatch(/Dimensions changed/);
  });

  it("detects uniform vs non-uniform PNGs", () => {
    const black = [0, 0, 0, 255];
    const white = [255, 255, 255, 255];
    expect(isPngUniform(makeRgbaPng(2, 2, [black, black, black, black]))).toBe(true);
    expect(isPngUniform(makeRgbaPng(2, 2, [black, black, black, white]))).toBe(false);
  });
});
