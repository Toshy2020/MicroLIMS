import { composite, contrastRatio, parseColor } from "./colors";

export interface ContrastPair {
  id: string;
  fg: string;
  bg: string;
  under?: string;
  threshold: 3 | 4.5;
}

export function measurePair(pair: ContrastPair) {
  const surface = parseColor(pair.bg);
  const background = pair.under ? composite(surface, parseColor(pair.under)) : surface;
  const foreground = composite(parseColor(pair.fg), background);
  const ratio = contrastRatio(foreground, background);
  return { ...pair, foreground, background, ratio, pass: ratio >= pair.threshold };
}

export type ContrastBaseline = Record<string, number>;

// Leave room for floating-point differences between Node builds. Keep the
// higher precision floor even when the current value is within that tolerance.
const ratioTolerance = 1e-12;

export function compareBaseline(
  measurements: ReturnType<typeof measurePair>[],
  baseline: ContrastBaseline
) {
  const failures: ContrastBaseline = {};
  const regressions: string[] = [];
  const ids = new Set<string>();
  for (const { id, ratio, pass } of measurements) {
    if (ids.has(id)) throw new Error(`Duplicate contrast pair: ${id}`);
    ids.add(id);
    if (pass) continue;
    const floor = Object.prototype.hasOwnProperty.call(baseline, id) ? baseline[id] : undefined;
    if (floor === undefined) {
      regressions.push(`${id}: new failure (${ratio})`);
      continue;
    }
    if (ratio < floor - ratioTolerance) regressions.push(`${id}: ${floor} -> ${ratio}`);
    failures[id] = Math.max(floor, ratio);
  }
  return { failures, regressions };
}

export function readBaseline(contents: string): ContrastBaseline {
  const value: unknown = JSON.parse(contents);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected a contrast baseline object keyed by pair ID.");
  }
  const baseline: ContrastBaseline = {};
  for (const [id, ratio] of Object.entries(value)) {
    if (!id.includes(":") || typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 1 || ratio >= 4.5) {
      throw new Error(`Invalid contrast baseline entry: ${id}`);
    }
    baseline[id] = ratio;
  }
  return baseline;
}
