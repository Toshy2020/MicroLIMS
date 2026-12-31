import { describe, expect, it } from "vitest";
import { fieldsOf, pasteTargets, planPaste } from "./pasteColumns";

describe("paste order and targets", () => {
  it("goes in the order of the screen, line 1 then line 2", () => {
    expect(planPaste(fieldsOf("product", true, false), "batchNumber", 5).targets).toEqual(
      ["batchNumber", "controlNumber", "sampleQuantity", "mfgDate", "expDate"]
    );
    expect(planPaste(fieldsOf("water", false, false), "departmentId", 2).targets).toEqual(["sampleQuantity", "controlNumber"]);
  });

  it("does not run into a shared value, but starts there when the paste began in one", () => {
    expect(planPaste(fieldsOf("em", false, false), "controlNumber", 2).targets).toEqual(["controlNumber", ""]);
    expect(planPaste(fieldsOf("em", false, false), "sampledBy", 1).targets).toEqual(["sampledBy"]);
  });

  it("writes only over samples that are on the screen", () => {
    // Sample "b" is complete and hidden by "To complete".
    expect(pasteTargets(["a", "b", "c"], ["a", "c"], "a", 3, false)).toEqual([0, 2, 3]);
    expect(pasteTargets(["a", "b", "c"], ["a", "c"], "c", 2, false)).toEqual([2, 3]);
    expect(pasteTargets(["a", "b"], ["a"], "a", 2, true)).toEqual([2, 3]);
  });
});
