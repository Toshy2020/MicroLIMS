import { describe, expect, it } from "vitest";
import { i18n } from "../../i18n";
import { actionText, fieldText, shownChanges, valueText } from "./auditWords";

describe("audit words", () => {
  it("shows an unknown code and field as recorded, hides internal ids and keeps the MicroLIMS ID", () => {
    const t = i18n.getFixedT("en", "documentControl");
    expect(actionText({ action: "x", actionCode: "RevisionChangeItemAdded" }, t)).toBe("Change item added");
    expect(actionText({ action: "TrainingEscalationRaised_Manager", actionCode: "TrainingEscalationRaised_Manager" }, t)).toBe("Overdue reading escalated");
    expect(actionText({ action: "SomethingNew", actionCode: "SomethingNew" }, t)).toBe("SomethingNew");
    expect(fieldText("SectionNumber", t)).toBe("Section number");
    expect(fieldText("SomethingNew", t)).toBe("SomethingNew");
    expect(valueText("RevisionStatus", "InReview", t)).toBe("In Review");
    const change = (fieldName: string) => ({ fieldName, previousValue: null, newValue: "1" });
    expect(shownChanges([change("DocumentMasterId"), change("SectionIds"), change("MicroLimsDocumentId")]).map((c) => c.fieldName))
      .toEqual(["MicroLimsDocumentId"]);
  });
});
