import { describe, expect, it } from "vitest";
import type { SpecificationDto } from "../specifications/services/SpecificationService";
import { countItemLimits } from "./itemRegisterHelpers";
import type { Item } from "./services/ItemService";
import {
  computeSpecCoverage,
  groupByTestCodeOrder,
  isRowApprovedNotApplicable
} from "./specifications/specTableHelpers";

function spec(overrides: Partial<SpecificationDto> & { testCode: string }): SpecificationDto {
  return {
    id: Math.floor(Math.random() * 100000),
    version: 1,
    itemId: 1,
    parameterName: overrides.testCode,
    limitType: "Range",
    lowerLimit: 95,
    upperLimit: 105,
    alertLimit: "",
    actionLimit: "",
    specLimit: "95-105",
    unit: "%",
    isRetired: false,
    canEdit: true,
    ...overrides
  };
}

describe("computeSpecCoverage (grade rules matching ProductWorkflowEngine)", () => {
  it("marks test partial and lists open grade when a limit covers only one of two item grades", () => {
    const specs = [
      spec({ testCode: "ASSAY-01", grade: "BP" }),
      spec({ testCode: "LOD-01", grade: "BP" }),
      spec({ testCode: "LOD-01", grade: "USP" })
    ];
    const result = computeSpecCoverage(
      [{ testCode: "ASSAY-01" }, { testCode: "LOD-01" }],
      specs,
      []
    );
    expect(result.setCount).toBe(1);
    expect(result.naCount).toBe(0);
    expect(result.openCount).toBe(1);
    expect(result.allCovered).toBe(false);
    expect(result.partialGaps).toEqual([{ testCode: "ASSAY-01", openGrades: ["USP"] }]);
  });

  it("marks test partial when an approved N/A record covers only one of two item grades", () => {
    const specs = [
      spec({ testCode: "LOD-01", grade: "BP" }),
      spec({ testCode: "LOD-01", grade: "USP" })
    ];
    const result = computeSpecCoverage(
      [{ testCode: "LOD-01" }, { testCode: "NA-01" }],
      specs,
      [{ testCode: "NA-01", grade: "BP" }]
    );
    expect(result.setCount).toBe(1);
    expect(result.naCount).toBe(0);
    expect(result.openCount).toBe(1);
    expect(result.allCovered).toBe(false);
    expect(result.partialGaps).toEqual([{ testCode: "NA-01", openGrades: ["USP"] }]);
  });

  it("does NOT let an approval with a grade cover an ungraded item", () => {
    const specs = [spec({ testCode: "LOD-01", grade: null })];
    const result = computeSpecCoverage(
      [{ testCode: "LOD-01" }, { testCode: "NA-01" }],
      specs,
      [{ testCode: "NA-01", grade: "USP" }]
    );
    expect(result.setCount).toBe(1);
    expect(result.naCount).toBe(0);
    expect(result.openCount).toBe(1);
    expect(result.allCovered).toBe(false);
    expect(result.partialGaps).toEqual([]);
  });

  it("matches grades and approval codes ignoring case", () => {
    const specs = [
      spec({ testCode: "LOD-01", grade: "bp" }),
      spec({ testCode: "LOD-01", grade: "USP" }),
      spec({ testCode: "ASSAY-01", grade: "BP" })
    ];
    const result = computeSpecCoverage(
      [{ testCode: "LOD-01" }, { testCode: "ASSAY-01" }],
      specs,
      [{ testCode: "assay-01", grade: "usp" }]
    );
    expect(result.setCount).toBe(2);
    expect(result.naCount).toBe(0);
    expect(result.openCount).toBe(0);
    expect(result.allCovered).toBe(true);
    expect(result.partialGaps).toEqual([]);
  });

  it("does not count a limit whose test code differs in case, because the server matches limits exactly", () => {
    const result = computeSpecCoverage([{ testCode: "lod-01" }], [spec({ testCode: "LOD-01" })], []);
    expect(result.setCount).toBe(0);
    expect(result.allCovered).toBe(false);
  });

  it("ignores retired limits when determining item grades and coverage", () => {
    const specs = [
      spec({ testCode: "ASSAY-01", grade: "BP", isRetired: true }),
      spec({ testCode: "LOD-01", grade: "USP", isRetired: false })
    ];
    const result = computeSpecCoverage(
      [{ testCode: "ASSAY-01" }, { testCode: "LOD-01" }],
      specs,
      []
    );
    expect(result.setCount).toBe(1);
    expect(result.openCount).toBe(1);
    expect(result.allCovered).toBe(false);
    expect(result.partialGaps).toEqual([]);
  });

  it("treats a limit without a grade as covering all grades of the item", () => {
    const specs = [
      spec({ testCode: "LOD-01", grade: "BP" }),
      spec({ testCode: "LOD-01", grade: "USP" }),
      spec({ testCode: "ASSAY-01", grade: null })
    ];
    const result = computeSpecCoverage(
      [{ testCode: "LOD-01" }, { testCode: "ASSAY-01" }],
      specs,
      []
    );
    expect(result.setCount).toBe(2);
    expect(result.naCount).toBe(0);
    expect(result.openCount).toBe(0);
    expect(result.allCovered).toBe(true);
  });

  it("marks a row as N/A only when every grade of that row is approved", () => {
    expect(isRowApprovedNotApplicable(["BP", "USP"], "ASSAY-01", [{ testCode: "ASSAY-01", grade: "BP" }])).toBe(false);
    expect(
      isRowApprovedNotApplicable(["BP", "USP"], "ASSAY-01", [
        { testCode: "ASSAY-01", grade: "bp" },
        { testCode: "ASSAY-01", grade: "usp" }
      ])
    ).toBe(true);
    expect(isRowApprovedNotApplicable(["BP", "USP"], "ASSAY-01", [{ testCode: "ASSAY-01", grade: null }])).toBe(true);
    expect(isRowApprovedNotApplicable([], "ASSAY-01", [{ testCode: "ASSAY-01", grade: "BP" }])).toBe(false);
  });
});

describe("groupByTestCodeOrder", () => {
  it("groups rows of the same testCode together in order of first appearance, preserving inner order", () => {
    const rows = [
      { id: 1, testCode: "ASSAY" },
      { id: 2, testCode: "LOD" },
      { id: 3, testCode: "ASSAY" },
      { id: 4, testCode: "TAMC" },
      { id: 5, testCode: "LOD" }
    ];
    expect(groupByTestCodeOrder(rows).map((r) => r.id)).toEqual([1, 3, 2, 5, 4]);
  });
});

describe("countItemLimits", () => {
  it("counts a limit shared by two grades once, in the register, the tab and the overview", () => {
    const specifications = [
      { id: 1, testCode: "LOD-01", alertLimit: "", actionLimit: "", specLimit: "NMT 7", grade: "BP" },
      { id: 2, testCode: "LOD-01", alertLimit: "", actionLimit: "", specLimit: "NMT 7", grade: "USP" },
      { id: 3, testCode: "PH-01", alertLimit: "", actionLimit: "", specLimit: "5 to 7", grade: null }
    ];
    expect(countItemLimits({ specifications } as Item)).toBe(2);
  });
});
