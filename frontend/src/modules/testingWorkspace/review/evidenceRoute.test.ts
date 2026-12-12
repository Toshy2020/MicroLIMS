import { expect, it } from "vitest";
import { evidenceRoute } from "./evidenceRoute";

it.each<[string, string | null]>([
  ["equipment", null],
  ["material", "/inventory/materials?materialId=17"],
  ["media", "/media/17/report"],
  ["solutionPreparation", "/preparation/17"],
  ["oosInvestigation", "/oos-tracking/17"],
  ["result", null]
])("FS-REV-016 resolves %s evidence", (kind, expected) => {
  expect(evidenceRoute(kind, "17")).toBe(expected);
});
