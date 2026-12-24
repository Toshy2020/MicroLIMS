// @vitest-environment node
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compareBaseline, measurePair, readBaseline } from "../src/theme/contrast/ratchet";
import { getThemePairs } from "../src/theme/contrast/themePairs";

it("keeps all theme contrast ratios at or above their baseline", () => {
  const path = new URL("../contrast-baseline.json", import.meta.url);
  const baseline = readBaseline(readFileSync(path, "utf8"));
  const measurements = getThemePairs().map(measurePair);
  const { failures, regressions } = compareBaseline(measurements, baseline);
  const action = process.env.CONTRAST_ACTION;

  if (action === "check" || action === "update") {
    console.table(measurements.map(({ id, fg, bg, under, foreground, ratio, threshold, pass }) => ({
      id,
      fg,
      bg: under ? `${bg} over ${under}` : bg,
      "composited fg": `rgb(${[foreground.r, foreground.g, foreground.b].map((value) => Number(value.toFixed(3))).join(", ")})`,
      ratio: ratio.toFixed(4),
      threshold,
      pass
    })));
  }
  expect(regressions, regressions.join("\n")).toEqual([]);

  if (action === "update") {
    writeFileSync(path, JSON.stringify(failures, null, 2) + "\n");
  }
});
