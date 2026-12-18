/**
 * Extracts top-level PDF dictionary strings (`<< ... >>`), handling arbitrary
 * nested sub-dictionaries while skipping binary `stream ... endstream` payloads.
 * @param {string} pdfText
 * @returns {string[]}
 */
function extractTopLevelPdfDicts(pdfText) {
  const cleaned = pdfText.replace(/stream(?:\r\n|\n|\r)[\s\S]*?endstream/g, "");
  const dicts = [];
  let depth = 0;
  let start = -1;

  for (let i = 0; i < cleaned.length - 1; i++) {
    const two = cleaned.slice(i, i + 2);
    if (two === "<<") {
      if (depth === 0) start = i;
      depth++;
      i++;
    } else if (two === ">>") {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          dicts.push(cleaned.slice(start, i + 2));
          start = -1;
        }
      }
      i++;
    }
  }
  return dicts;
}

function parseRotateDegrees(dictText) {
  const m = dictText.match(/\/Rotate\s+(-?\d+)/);
  if (!m) return null;
  const deg = Number(m[1]);
  if (!Number.isFinite(deg)) return null;
  return ((deg % 360) + 360) % 360;
}

/**
 * Inspects a PDF buffer (such as Chromium's page.pdf output) to extract
 * page count and first-page orientation without external dependencies.
 * @param {Buffer} buffer
 * @returns {{ pageCount: number, orientation: "portrait" | "landscape" | "unknown", widthPt: number | null, heightPt: number | null }}
 */
export function inspectPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 5).equals(Buffer.from("%PDF-", "ascii"))) {
    throw new Error("Buffer is not a valid PDF.");
  }

  const text = buffer.toString("latin1");
  const dicts = extractTopLevelPdfDicts(text);

  const pageDicts = dicts.filter((d) => /\/Type\s*\/Page\b(?!s)/.test(d));
  const pagesDicts = dicts.filter((d) => /\/Type\s*\/Pages\b/.test(d));

  let pageCount = pageDicts.length;
  if (pageCount === 0) {
    const pageObjectMatches = text.match(/\/Type\s*\/Page\b(?!s)/g);
    pageCount = pageObjectMatches ? pageObjectMatches.length : 0;
  }

  if (pageCount === 0 && pagesDicts.length > 0) {
    const counts = [];
    for (const d of pagesDicts) {
      const m = d.match(/\/Count\s+(\d+)/);
      if (m) counts.push(Number(m[1]));
    }
    if (counts.length > 0) {
      pageCount = Math.max(...counts);
    }
  }

  if (pageCount <= 0) {
    throw new Error("Unable to determine PDF page count (0 pages found).");
  }

  const mediaBoxPattern = /\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/;
  const firstPageWithBox = pageDicts.find((d) => mediaBoxPattern.test(d));
  const firstPagesWithBox = pagesDicts.find((d) => mediaBoxPattern.test(d));
  const boxSource = firstPageWithBox ?? firstPagesWithBox ?? null;
  const mbMatch = boxSource ? boxSource.match(mediaBoxPattern) : text.match(mediaBoxPattern);

  let rotate = firstPageWithBox ? parseRotateDegrees(firstPageWithBox) : null;
  if (rotate === null) {
    for (const d of pagesDicts) {
      const r = parseRotateDegrees(d);
      if (r !== null) {
        rotate = r;
        break;
      }
    }
  }
  if (rotate === null && pageDicts[0]) {
    rotate = parseRotateDegrees(pageDicts[0]);
  }
  if (rotate === null) {
    rotate = parseRotateDegrees(text);
  }

  let widthPt = null;
  let heightPt = null;
  let orientation = "unknown";

  if (mbMatch) {
    widthPt = Math.abs(Number(mbMatch[3]) - Number(mbMatch[1]));
    heightPt = Math.abs(Number(mbMatch[4]) - Number(mbMatch[2]));
    if (rotate === 90 || rotate === 270) {
      [widthPt, heightPt] = [heightPt, widthPt];
    }
    if (Number.isFinite(widthPt) && Number.isFinite(heightPt) && widthPt > 0 && heightPt > 0) {
      orientation = widthPt > heightPt ? "landscape" : "portrait";
    }
  }

  return {
    pageCount,
    orientation,
    widthPt,
    heightPt
  };
}
