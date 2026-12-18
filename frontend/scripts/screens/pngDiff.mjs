import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanlines(raw, width, height, bpp) {
  const stride = width * bpp;
  const expected = height * (stride + 1);
  if (raw.length < expected) {
    throw new Error(`Unexpected PNG inflated length: got ${raw.length}, expected at least ${expected}.`);
  }
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (stride + 1)];
    const srcOffset = y * (stride + 1) + 1;
    const dstOffset = y * stride;
    const prevOffset = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const rawByte = raw[srcOffset + x];
      const left = x >= bpp ? out[dstOffset + x - bpp] : 0;
      const up = y > 0 ? out[prevOffset + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[prevOffset + x - bpp] : 0;

      let recon;
      if (filterType === 0) recon = rawByte;
      else if (filterType === 1) recon = (rawByte + left) & 0xff;
      else if (filterType === 2) recon = (rawByte + up) & 0xff;
      else if (filterType === 3) recon = (rawByte + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) recon = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
      else throw new Error(`Unsupported PNG filter type ${filterType}.`);

      out[dstOffset + x] = recon;
    }
  }
  return out;
}

function toRgba(pixels, width, height, colorType) {
  const total = width * height;
  if (colorType === 6) return pixels;
  const rgba = Buffer.alloc(total * 4);
  if (colorType === 2) {
    for (let i = 0; i < total; i++) {
      rgba[i * 4] = pixels[i * 3];
      rgba[i * 4 + 1] = pixels[i * 3 + 1];
      rgba[i * 4 + 2] = pixels[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }
  if (colorType === 0) {
    for (let i = 0; i < total; i++) {
      const v = pixels[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }
  if (colorType === 4) {
    for (let i = 0; i < total; i++) {
      const v = pixels[i * 2];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = pixels[i * 2 + 1];
    }
    return rgba;
  }
  throw new Error(`Unsupported PNG colorType ${colorType}.`);
}

/**
 * Decodes an 8-bit non-interlaced PNG (color types 0, 2, 4, 6) using Node's zlib.
 * @param {Buffer} buffer
 * @returns {{ supported: true, width: number, height: number, rgba: Buffer } | { supported: false, reason: string }}
 */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { supported: false, reason: "Not a valid PNG buffer." };
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatChunks = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      return { supported: false, reason: "Truncated PNG chunk." };
    }
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9];
      const compression = data[10];
      const filter = data[11];
      const interlace = data[12];
      if (compression !== 0 || filter !== 0) {
        return { supported: false, reason: "Unsupported PNG compression or filter method." };
      }
      if (bitDepth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(colorType)) {
        return {
          supported: false,
          reason: `Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}).`
        };
      }
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    return { supported: false, reason: "Missing PNG IHDR or IDAT chunks." };
  }

  try {
    const inflated = inflateSync(Buffer.concat(idatChunks));
    const bppByType = { 0: 1, 2: 3, 4: 2, 6: 4 };
    const pixels = unfilterScanlines(inflated, width, height, bppByType[colorType]);
    const rgba = toRgba(pixels, width, height, colorType);
    return { supported: true, width, height, rgba };
  } catch (err) {
    return { supported: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Compares two PNG buffers, returning pixelDiffRatio when comparable, plus file-size delta.
 * @param {Buffer} beforeBuf
 * @param {Buffer} afterBuf
 */
export function diffPngBuffers(beforeBuf, afterBuf) {
  const sizeBefore = beforeBuf.length;
  const sizeAfter = afterBuf.length;
  const sizeDelta = sizeAfter - sizeBefore;

  if (beforeBuf.equals(afterBuf)) {
    const parsed = decodePng(beforeBuf);
    return {
      comparable: true,
      identicalBytes: true,
      widthBefore: parsed.supported ? parsed.width : null,
      heightBefore: parsed.supported ? parsed.height : null,
      widthAfter: parsed.supported ? parsed.width : null,
      heightAfter: parsed.supported ? parsed.height : null,
      diffPixels: 0,
      totalPixels: parsed.supported ? parsed.width * parsed.height : null,
      pixelDiffRatio: 0,
      sizeBefore,
      sizeAfter,
      sizeDelta,
      reason: null
    };
  }

  const a = decodePng(beforeBuf);
  const b = decodePng(afterBuf);

  if (!a.supported || !b.supported) {
    return {
      comparable: false,
      identicalBytes: false,
      widthBefore: a.supported ? a.width : null,
      heightBefore: a.supported ? a.height : null,
      widthAfter: b.supported ? b.width : null,
      heightAfter: b.supported ? b.height : null,
      diffPixels: null,
      totalPixels: null,
      pixelDiffRatio: null,
      sizeBefore,
      sizeAfter,
      sizeDelta,
      reason: !a.supported ? a.reason : b.reason
    };
  }

  if (a.width !== b.width || a.height !== b.height) {
    return {
      comparable: false,
      identicalBytes: false,
      widthBefore: a.width,
      heightBefore: a.height,
      widthAfter: b.width,
      heightAfter: b.height,
      diffPixels: null,
      totalPixels: null,
      pixelDiffRatio: null,
      sizeBefore,
      sizeAfter,
      sizeDelta,
      reason: `Dimensions changed (${a.width}x${a.height} -> ${b.width}x${b.height}).`
    };
  }

  const totalPixels = a.width * a.height;
  let diffPixels = 0;
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    if (
      a.rgba[idx] !== b.rgba[idx] ||
      a.rgba[idx + 1] !== b.rgba[idx + 1] ||
      a.rgba[idx + 2] !== b.rgba[idx + 2] ||
      a.rgba[idx + 3] !== b.rgba[idx + 3]
    ) {
      diffPixels++;
    }
  }

  return {
    comparable: true,
    identicalBytes: false,
    widthBefore: a.width,
    heightBefore: a.height,
    widthAfter: b.width,
    heightAfter: b.height,
    diffPixels,
    totalPixels,
    pixelDiffRatio: totalPixels > 0 ? diffPixels / totalPixels : 0,
    sizeBefore,
    sizeAfter,
    sizeDelta,
    reason: null
  };
}

/**
 * Returns true when every pixel in an 8-bit non-interlaced PNG has identical RGBA values.
 * Throws if the buffer is not a supported PNG.
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function isPngUniform(buffer) {
  const decoded = decodePng(buffer);
  if (!decoded.supported) {
    throw new Error(`Cannot inspect PNG uniformity: ${decoded.reason}`);
  }
  const { rgba } = decoded;
  if (rgba.length < 4) return true;
  const r0 = rgba[0];
  const g0 = rgba[1];
  const b0 = rgba[2];
  const a0 = rgba[3];
  for (let i = 4; i < rgba.length; i += 4) {
    if (rgba[i] !== r0 || rgba[i + 1] !== g0 || rgba[i + 2] !== b0 || rgba[i + 3] !== a0) {
      return false;
    }
  }
  return true;
}
