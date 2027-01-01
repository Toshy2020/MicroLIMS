import type { SampleCategoryKey } from "../types/receivingTypes";

export interface Origin {
  from: "micro" | "fp" | "rmpm";
  code: "MICRO" | "FP";
  area?: "fp" | "rmpm";
}

const ORIGINS: Origin[] = [
  { from: "micro", code: "MICRO" },
  { from: "fp", code: "FP", area: "fp" },
  { from: "rmpm", code: "FP", area: "rmpm" }
];

export const originOf = (from: string | null) => ORIGINS.find((o) => o.from === from);

// Which sample types a laboratory workspace offers.
export function workspaceCategories(code: string, area?: "fp" | "rmpm"): SampleCategoryKey[] {
  if (code !== "FP") return ["product", "rm", "pm", "water", "em", "ac"];
  return area === "rmpm" ? ["rm", "pm", "water"] : ["product", "ac"];
}

export const newSamplesPath = (code: string, area?: "fp" | "rmpm") =>
  `/receiving/new?from=${code === "FP" ? area ?? "fp" : "micro"}`;
