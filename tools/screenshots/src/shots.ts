import type { DemoContext } from "./demo-data.ts";

export interface Target {
  role?: string;
  name?: string;
  text?: string;
}

export type Action =
  | { click: { role: string; name: string } }
  | { fill: { label: string; value: string } }
  | { press: string };

export interface Shot {
  id: string;
  file: string;
  role: keyof DemoContext["users"] | "anonymous";
  route: string;
  actions?: Action[];
  waitFor: Target;
  mask?: string[];
  fullPage?: boolean;
}

export interface ShotList {
  shots: Shot[];
  notCapturable: { id: string; reason: string }[];
}

export function validateShots(list: ShotList, planIds: string[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const files = new Set<string>();
  const expected = new Set(planIds);
  for (const entry of [...list.shots, ...list.notCapturable]) {
    if (seen.has(entry.id)) errors.push("Duplicate shot ID " + entry.id);
    if (!expected.has(entry.id)) errors.push("Unknown plan ID " + entry.id);
    seen.add(entry.id);
    if ("file" in entry) {
      if (files.has(entry.file)) errors.push("Duplicate shot file " + entry.file);
      files.add(entry.file);
      if (!/^ss-\d{3}-[a-z0-9-]+\.png$/.test(entry.file) || !entry.file.startsWith(entry.id.toLowerCase() + "-")) {
        errors.push("Invalid filename for " + entry.id);
      }
      if (!/^\/(?![\/\\])/.test(entry.route)) errors.push("Invalid app route for " + entry.id);
      if (!entry.waitFor.role && !entry.waitFor.text) errors.push("Missing visible target for " + entry.id);
    } else if (!entry.reason.trim()) {
      errors.push("Missing reason for " + entry.id);
    }
  }
  for (const id of planIds) {
    if (!seen.has(id)) errors.push("Plan ID " + id + " has no shot or reason");
  }
  return errors;
}

export function resolveRoute(route: string, context: DemoContext): string {
  return route.replace(/\{([^{}]+)\}/g, (_match, token: string) => {
    let value: unknown = context;
    for (const key of token.split(".")) {
      if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) {
        throw new Error("Unknown route token " + token);
      }
      value = (value as Record<string, unknown>)[key];
    }
    if (typeof value !== "number") throw new Error("Route token must resolve to a numeric ID: " + token);
    return String(value);
  });
}

export const readPlanIds = (markdown: string) =>
  [...markdown.matchAll(/^\|\s*(SS-\d{3})\s*\|/gm)].map(([, id]) => id);
