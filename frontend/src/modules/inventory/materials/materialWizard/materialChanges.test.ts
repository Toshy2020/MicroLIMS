import { describe, expect, it } from "vitest";
import { materialChanges } from "./materialChanges";
import { createEmptyMaterialFormModel, toMaterialPayload, type MaterialFormModel, type MaterialModelContext } from "./materialFormModel";
import type { MaterialItem } from "../types/materialTypes";

const context = (): MaterialModelContext => ({ isEditing: true, sectionCount: 1, category: null });
const stored = { materialName: "Acetone AR" } as MaterialItem;
const base = createEmptyMaterialFormModel("2026-10-01", {
  materialType: "ReferenceStandard", materialName: "Acetone AR", manufacturerName: "Merck", batchNumber: "L-1",
  expiryDate: "2028-10-01", location: "Shelf 2", quantityReceived: 1000, unit: "Gram", minimumStockLevel: "", purity: 99.5,
  materialMasterEntryId: 3
});
const changes = (patch: Partial<MaterialFormModel>, from = base) => materialChanges(from, { ...from, ...patch }, context, stored);

describe("materialChanges", () => {
  it("lists nothing for the record as it is, also when a number or a date is only written differently", () => {
    expect(changes({})).toEqual([]);
    expect(changes({ quantityReceived: "1000", purity: "99.50", materialName: " Acetone AR " })).toEqual([]);
  });

  it("tells no value from zero", () => {
    expect(changes({ minimumStockLevel: 0 })).toEqual([{ field: "minimumStockLevel", label: expect.any(String), before: "—", after: "0 Gram" }]);
  });

  it("shows a changed unit on every amount that carries it", () => {
    const from = { ...base, minimumStockLevel: 200 };
    expect(changes({ unit: "Milliliter" }, from).map((c) => [c.field, c.before, c.after])).toEqual([
      ["quantityReceived", "1000 Gram", "1000 Milliliter"],
      ["minimumStockLevel", "200 Gram", "200 Milliliter"]
    ]);
  });

  it("shows dates by calendar day", () => {
    expect(changes({ expiryDate: "2028-10-02" }).map((c) => [c.before, c.after])).toEqual([["01 Oct 2028", "02 Oct 2028"]]);
  });

  // Whatever an edit can send differently must be on the list, or Save would hide or refuse a real change.
  it.each<[MaterialFormModel["materialType"], Partial<MaterialFormModel>]>([
    ["ReferenceStandard", { manufacturerName: "Sigma" }],
    ["ReferenceStandard", { materialName: "Acetone" }],
    ["ReferenceStandard", { batchNumber: "L-2" }],
    ["ReferenceStandard", { receivingDate: "2026-10-02" }],
    ["ReferenceStandard", { expiryDate: "" }],
    ["ReferenceStandard", { code: "C-9" }],
    ["ReferenceStandard", { location: "Shelf 3" }],
    ["ReferenceStandard", { storageCondition: "2-8 C" }],
    ["ReferenceStandard", { quantityReceived: 999 }],
    ["ReferenceStandard", { purity: 98 }],
    ["ReferenceStandard", { moisturePercent: 1 }],
    ["ReferenceStandard", { materialMasterEntryId: 4 }],
    ["ReferenceStandard", { materialType: "PrimaryStandard" }],
    ["DehydratedMedia", { mediaProductId: 8 }],
    ["LyophilizedMicroorganism", { referenceOrganismId: 8 }],
    ["LyophilizedMicroorganism", { organismId: 8 }],
    ["LyophilizedMicroorganism", { atccNumber: "ATCC 1" }],
    ["Other", { customType: "Media" }]
  ])("lists a change of a %s lot: %o", (materialType, patch) => {
    const from = { ...base, materialType };
    expect(toMaterialPayload({ ...from, ...patch }, context())).not.toEqual(toMaterialPayload(from, context()));
    expect(changes(patch, from).length).toBeGreaterThan(0);
  });
});
