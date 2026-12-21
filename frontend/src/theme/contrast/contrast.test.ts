// @vitest-environment node
import { alpha } from "@mui/material/styles";
import { describe, expect, it } from "vitest";
import { composite, contrastRatio, parseColor, relativeLuminance } from "./colors";
import { compareBaseline, measurePair, readBaseline } from "./ratchet";
import { getThemePairs } from "./themePairs";

describe("CSS color parsing and WCAG 2.2 measurement", () => {
  it("reads short and long hex, including alpha", () => {
    expect(parseColor("#fA3")).toEqual({ r: 255, g: 170, b: 51, a: 1 });
    expect(parseColor("#123c")).toEqual({ r: 17, g: 34, b: 51, a: 0.8 });
    expect(parseColor("#12345680").a).toBeCloseTo(0.5019607843, 10);
  });

  it("reads MUI rgb, rgba, hsl and hsla", () => {
    expect(parseColor("rgb(12, 34, 56)")).toEqual({ r: 12, g: 34, b: 56, a: 1 });
    expect(parseColor("rgba(12, 34, 56, 0.25)")).toEqual({ r: 12, g: 34, b: 56, a: 0.25 });
    expect(parseColor("hsl(120, 100%, 50%)")).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(parseColor("hsla(240, 100%, 50%, 0.25)")).toEqual({ r: 0, g: 0, b: 255, a: 0.25 });
    expect(parseColor("rgb(100% 0% 0% / 50%)")).toEqual({ r: 255, g: 0, b: 0, a: 0.5 });
  });

  it("parses translucent colors produced by MUI alpha", () => {
    expect(parseColor(alpha("#123456", 0.375))).toEqual({ r: 18, g: 52, b: 86, a: 0.375 });
  });

  it("rejects colors outside the supported syntax", () => {
    expect(() => parseColor("linear-gradient(#fff, #000)")).toThrow("Unsupported color");
    expect(() => parseColor("rgb(12px, 0, 0)")).toThrow("Unsupported color");
  });

  it("measures WCAG reference colors", () => {
    const white = parseColor("#fff");
    expect(contrastRatio(parseColor("#000"), white)).toBe(21);
    expect(contrastRatio(parseColor("#777"), white)).toBeCloseTo(4.48, 2);
    expect(contrastRatio(white, white)).toBe(1);
    expect(relativeLuminance(parseColor("#00ff00"))).toBe(0.7152);
    expect(relativeLuminance(parseColor("#0a0a0a"))).toBeCloseTo(0.00303527, 8);
  });

  it("composites both alpha layers before measuring contrast", () => {
    // Black at 50% over white gives sRGB 127.5, linear luminance 0.214041.
    const fg = composite(parseColor("rgba(0,0,0,0.5)"), parseColor("#fff"));
    expect(fg).toEqual({ r: 127.5, g: 127.5, b: 127.5, a: 1 });
    expect(contrastRatio(fg, parseColor("#fff"))).toBeCloseTo(3.97665, 5);
    // Black over #0008 on white gives sRGB 119 and a ratio of (0.184475 + 0.05) / 0.05.
    const pair = measurePair({ id: "alpha", fg: "#000", bg: "#0008", under: "#fff", threshold: 4.5 });
    expect(pair.background.r).toBe(119);
    expect(pair.ratio).toBeCloseTo(4.6895, 4);
    const translucent = composite(parseColor("#f008"), parseColor("#00f8"));
    expect(translucent).toEqual({
      r: expect.closeTo(173.863636, 6),
      g: 0,
      b: expect.closeTo(81.136364, 6),
      a: expect.closeTo(0.78222222, 8)
    });
  });

  it("uses the full ratio for thresholds and accepts equality", () => {
    expect(measurePair({ id: "text", fg: "#777", bg: "#fff", threshold: 4.5 }).pass).toBe(false);
    expect(measurePair({ id: "graphic", fg: "#777", bg: "#fff", threshold: 3 }).pass).toBe(true);
    expect(measurePair({ id: "equal", fg: "#000", bg: "rgb(89.04350422021491,89.04350422021491,89.04350422021491)", threshold: 3 }).pass).toBe(true);
    expect(measurePair({ id: "near", fg: "#000", bg: "rgb(89,89,89)", threshold: 3 }).pass).toBe(false);
  });
});

describe("theme pair ratchet", () => {
  it("measures real light, dark and bench tokens including a translucent sidebar state", () => {
    const measurements = getThemePairs().map(measurePair);
    expect(measurements.find(({ id }) => id === "light:chrome.sidebarActiveText/sidebarActiveBg")?.background)
      .toEqual({ r: 48, g: expect.closeTo(58.12, 8), b: expect.closeTo(74.68, 8), a: 1 });
    expect(measurements.find(({ id }) => id === "light:text.disabled/paper")?.ratio).toBeCloseTo(2.68, 2);
    expect(measurements.find(({ id }) => id === "bench-light:status.pending.text/bg")?.pass).toBe(true);
    expect(measurements.find(({ id }) => id === "bench-dark:text.primary/action.focus")?.pass).toBe(true);
  });

  it("permits an improved failure and removes passing or deleted pairs", () => {
    const failures = measurePair({ id: "demo:failure", fg: "#000", bg: "#000", threshold: 3 });
    const passing = measurePair({ id: "demo:passing", fg: "#fff", bg: "#000", threshold: 3 });
    expect(compareBaseline([failures, passing], { "demo:failure": 1, "demo:passing": 2, "demo:deleted": 2 }))
      .toEqual({ failures: { "demo:failure": 1 }, regressions: [] });
    const improved = measurePair({ id: "demo:failure", fg: "#000", bg: "#111", threshold: 3 });
    expect(compareBaseline([improved], { "demo:failure": 1 }).regressions).toEqual([]);
    expect(compareBaseline([improved], { "demo:failure": 1 }).failures["demo:failure"]).toBeCloseTo(1.11211, 5);
  });

  it("reports new and worsened failures and preserves the existing floor", () => {
    const existing = measurePair({ id: "demo:existing", fg: "#000", bg: "#000", threshold: 3 });
    const fresh = measurePair({ id: "demo:fresh", fg: "#000", bg: "#000", threshold: 3 });
    expect(compareBaseline([existing, fresh], { "demo:existing": 2 })).toEqual({
      failures: { "demo:existing": 2 },
      regressions: ["demo:existing: 2 -> 1", "demo:fresh: new failure (1)"]
    });
    expect(() => compareBaseline([existing, existing], {})).toThrow("Duplicate contrast pair");
  });

  it("allows decorative border.subtle/* pairs outside the baseline and rejects others", () => {
    const subtle = measurePair({ id: "light:border.subtle/paper", fg: "#E3E7EB", bg: "#FFFFFF", threshold: "decorative" });
    expect(subtle.pass).toBe(true);
    expect(subtle.ratio).toBeCloseTo(1.24, 2);
    expect(compareBaseline([subtle], {})).toEqual({ failures: {}, regressions: [] });
    expect(() => compareBaseline([subtle], { "light:border.subtle/paper": 1.24 }))
      .toThrow("Decorative threshold is reserved");

    const nonSubtle = measurePair({ id: "light:divider/paper", fg: "#E3E7EB", bg: "#FFFFFF", threshold: "decorative" });
    expect(() => compareBaseline([nonSubtle], {})).toThrow("Decorative threshold is reserved");

    const missingScope = measurePair({ id: "border.subtle/paper", fg: "#E3E7EB", bg: "#FFFFFF", threshold: "decorative" });
    expect(() => compareBaseline([missingScope], {})).toThrow("Decorative threshold is reserved");
  });

  it("rejects malformed baseline values", () => {
    expect(readBaseline('{"dark:divider/paper":1.2}')).toEqual({ "dark:divider/paper": 1.2 });
    expect(() => readBaseline('{"dark:divider/paper":"1.2"}')).toThrow("Invalid contrast baseline entry");
  });
});
