import { describe, expect, it } from "vitest";
import { inspectPdfBuffer } from "./pdfMeta.mjs";

function makeMinimalPdf({ pageCount, widthPt, heightPt }) {
  const kids = Array.from({ length: pageCount }, (_, i) => `${i + 3} 0 R`).join(" ");
  const pages = Array.from(
    { length: pageCount },
    (_, i) => `${i + 3} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] >>\nendobj\n`
  ).join("");
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count ${pageCount} /Kids [${kids}] >>\nendobj\n${pages}%%EOF\n`,
    "latin1"
  );
}

describe("pdfMeta", () => {
  it("extracts page count and portrait orientation from A4 PDFs", () => {
    const buf = makeMinimalPdf({ pageCount: 2, widthPt: 595.92, heightPt: 842.88 });
    expect(inspectPdfBuffer(buf)).toEqual({
      pageCount: 2,
      orientation: "portrait",
      widthPt: 595.92,
      heightPt: 842.88
    });
  });

  it("extracts landscape orientation when width exceeds height", () => {
    const buf = makeMinimalPdf({ pageCount: 1, widthPt: 842.88, heightPt: 595.92 });
    expect(inspectPdfBuffer(buf)).toEqual({
      pageCount: 1,
      orientation: "landscape",
      widthPt: 842.88,
      heightPt: 595.92
    });
  });

  it("swaps width and height for /Rotate 90 and /Rotate 270", () => {
    const rot90 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 595.92 842.88] /Rotate 90 >>\nendobj\n%%EOF\n",
      "latin1"
    );
    expect(inspectPdfBuffer(rot90)).toEqual({
      pageCount: 1,
      orientation: "landscape",
      widthPt: 842.88,
      heightPt: 595.92
    });

    const rot270 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page /Rotate 270 /MediaBox [0 0 595.92 842.88] >>\nendobj\n%%EOF\n",
      "latin1"
    );
    expect(inspectPdfBuffer(rot270)).toEqual({
      pageCount: 1,
      orientation: "landscape",
      widthPt: 842.88,
      heightPt: 595.92
    });
  });

  it("falls back to /Pages /Count regardless of dictionary key order", () => {
    const buf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Count 3 /MediaBox [0 0 595.92 842.88] /Kids [3 0 R] /Type /Pages >>\nendobj\n%%EOF\n",
      "latin1"
    );
    expect(inspectPdfBuffer(buf)).toEqual({
      pageCount: 3,
      orientation: "portrait",
      widthPt: 595.92,
      heightPt: 842.88
    });
  });

  it("throws on 0-page PDFs", () => {
    const zeroCountPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Count 0 /Kids [] /Type /Pages >>\nendobj\n%%EOF\n",
      "latin1"
    );
    expect(() => inspectPdfBuffer(zeroCountPdf)).toThrow(/0 pages/i);

    const noPagesPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
      "latin1"
    );
    expect(() => inspectPdfBuffer(noPagesPdf)).toThrow(/0 pages/i);
  });

  it("rejects non-PDF buffers", () => {
    expect(() => inspectPdfBuffer(Buffer.from("not a pdf", "utf8"))).toThrow(/not a valid PDF/i);
  });
});
