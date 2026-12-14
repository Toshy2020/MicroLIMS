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

it.each(["", "0", "017", "-1", "1.5", "../admin", "17&x=1", " 17"])(
  "FS-REV-016 refuses the malformed id %j",
  (id) => {
    expect(evidenceRoute("material", id)).toBeNull();
    expect(evidenceRoute("oosInvestigation", id)).toBeNull();
  }
);
