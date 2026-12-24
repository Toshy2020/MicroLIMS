import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { getBadgeTexts } from "../../../../components/lab/recordHeaderTestUtils";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import type { WorkingStandardQualificationDto } from "../../types";
import { QualificationHeader } from "./QualificationHeader";

function makeQualification(overrides: Partial<WorkingStandardQualificationDto> = {}): WorkingStandardQualificationDto {
  return {
    id: 301,
    version: 1,
    code: "WSQ-301",
    kind: "Initial",
    status: "Assayed",
    sectionId: 10,
    materialMasterEntryId: 50,
    materialMasterCode: "MM-50",
    materialMasterName: "Paracetamol Reference",
    sourceMaterialName: "Paracetamol API",
    sourceBatchNumber: "B-400",
    passed: true,
    createdByUserName: "Analyst One",
    createdAt: "2026-12-01T08:00:00Z",
    documents: [],
    runEvidenceIds: [],
    signatures: [],
    ...overrides
  };
}

describe("QualificationHeader record header characterisation", () => {
  afterEach(cleanup);

  it("renders code heading, kind and status badges in order, created-on line with timezone, and close action", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const qual = makeQualification();

    render(
      <PinnedLightTheme>
        <QualificationHeader qualification={qual} onClose={onClose} />
      </PinnedLightTheme>
    );

    const heading = screen.getByRole("heading", { name: "WSQ-301" });
    expect(heading.textContent).toBe("WSQ-301");
    expect(heading.tagName).toBe("H2");

    expect(getBadgeTexts(document.body)).toEqual(["Initial", "Assayed"]);

    const dateText = formatDateTimeWithTimeZone(qual.createdAt);
    expect(screen.getByText((_, el) => el?.tagName === "DIV" && el.textContent === `Created on ${dateText} by Analyst One`)).toBeTruthy();

    const closeBtn = screen.getByRole("button", { name: "Close" });
    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    expect(screen.queryByRole("button", { name: /history|signature/i })).toBeNull();
  });

  it("renders Requalification badge and created-on without user when createdByUserName is missing", () => {
    const qual = makeQualification({
      kind: "Requalification",
      status: "Reviewed",
      createdByUserName: null
    });

    render(
      <PinnedLightTheme>
        <QualificationHeader qualification={qual} onClose={vi.fn()} />
      </PinnedLightTheme>
    );

    expect(getBadgeTexts(document.body)).toEqual(["Requalification", "Reviewed"]);
    const dateText = formatDateTimeWithTimeZone(qual.createdAt);
    expect(screen.getByText((_, el) => el?.tagName === "DIV" && el.textContent === `Created on ${dateText}`)).toBeTruthy();
  });
});
