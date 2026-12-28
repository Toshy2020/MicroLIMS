import { afterEach, describe, expect, it, vi } from "vitest";
import { appFontFamily } from "../../../theme/palette";
import { captureChartsAsPng, captureSvgAsPng } from "./chartExport";

describe("chartExport", () => {
  const originalImage = globalThis.Image;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;

  afterEach(() => {
    globalThis.Image = originalImage;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toDataURL = originalToDataUrl;
    vi.restoreAllMocks();
  });

  function stubRasterizer(capturedUrls: string[]) {
    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const scale = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      fillStyle: "",
      fillRect,
      scale,
      drawImage
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => "data:image/png;base64,fake");
    globalThis.Image = class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      width = 960;
      height = 300;
      set src(value: string) {
        capturedUrls.push(value);
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;
  }

  it("sets the app sans-serif font on the serialized SVG itself", async () => {
    const capturedUrls: string[] = [];
    stubRasterizer(capturedUrls);

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.getBoundingClientRect = () => ({ width: 960, height: 300 } as DOMRect);

    await captureSvgAsPng(svg, 2);

    expect(capturedUrls).toHaveLength(1);
    const decoded = decodeURIComponent(capturedUrls[0]);
    expect(decoded).toContain(`font-family="${appFontFamily.replace(/"/g, "&quot;")}"`);
    expect(decoded).toContain("sans-serif");
  });

  it("keeps an explicit computed sans-serif font on the serialized SVG", async () => {
    const capturedUrls: string[] = [];
    stubRasterizer(capturedUrls);

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.style.fontFamily = "'Inter', 'Segoe UI', Roboto, sans-serif";
    svg.getBoundingClientRect = () => ({ width: 960, height: 300 } as DOMRect);

    await captureSvgAsPng(svg, 2);

    const decoded = decodeURIComponent(capturedUrls[0]);
    expect(decoded).toContain("Inter");
    expect(decoded).toContain("sans-serif");
  });

  it("captures stacked I-MR SVGs together with the shared key SVG", async () => {
    const capturedUrls: string[] = [];
    stubRasterizer(capturedUrls);

    const container = document.createElement("div");
    for (const marker of ["individuals", "movingRange"]) {
      const wrap = document.createElement("div");
      wrap.className = "recharts-wrapper";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "recharts-surface");
      svg.setAttribute("data-plot", marker);
      svg.getBoundingClientRect = () => ({ width: 960, height: 280 } as DOMRect);
      wrap.appendChild(svg);
      container.appendChild(wrap);
    }
    const keySvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    keySvg.setAttribute("data-chart-key", "svg");
    keySvg.getBoundingClientRect = () => ({ width: 960, height: 64 } as DOMRect);
    container.appendChild(keySvg);

    const png = await captureChartsAsPng(container, 2);

    expect(png).toBe("data:image/png;base64,fake");
    const svgUrls = capturedUrls.filter((u) => u.startsWith("data:image/svg+xml"));
    expect(svgUrls).toHaveLength(3);
    expect(decodeURIComponent(svgUrls[2])).toContain('data-chart-key="svg"');
  });
});
