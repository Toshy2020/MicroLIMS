import { describe, expect, it } from "vitest";
import { i18n } from "../../i18n";
import { actionText, fieldText, recordTypeText, shownChanges, valueText } from "./auditWords";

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

  it("names the kind of record, never a text key, and shows a recorded moment as a readable UTC time", () => {
    const t = i18n.getFixedT("en", "documentControl");
    expect(recordTypeText("DocumentRevision", t)).toBe("Revision");
    expect(recordTypeText("SomethingNew", t)).toBe("SomethingNew");
    expect(recordTypeText(null, t)).toBe("—");
    expect(valueText("ScheduledDueDateUtc", "2026-12-29T22:11:21.7766570Z", t)).toBe("29 Dec 2026, 22:11 UTC");
    expect(valueText("SectionNumber", "2026-12", t)).toBe("2026-12");
  });
});
