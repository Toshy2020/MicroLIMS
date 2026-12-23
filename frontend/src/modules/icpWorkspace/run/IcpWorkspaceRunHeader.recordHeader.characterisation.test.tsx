import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { getBadgeTexts, getMetaPairText } from "../../../components/lab/recordHeaderTestUtils";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import type { IcpRunDto } from "../types";
import { IcpWorkspaceRunHeader } from "./IcpWorkspaceRunHeader";

function makeRun(overrides: Partial<IcpRunDto> = {}): IcpRunDto {
  return {
    id: 7,
    version: 1,
    code: "ICP-2026-0007",
    sectionId: 1,
    equipmentId: 3,
    equipmentCode: "ICP-01",
    equipmentName: "ICP-OES-01",
    analystUserId: 11,
    analystUserName: "Cara Chemist",
    status: "Open",
    startedAt: "2026-12-01T07:30:00Z",
    closedAt: null,
    closeReason: null,
    calibration: {
      id: 1,
      code: "CAL-001",
      status: "Pending",
      calibrationStandardMaterialId: null,
      calibrationStandardLotLabel: null,
      calibrationStandardCode: null,
      confirmedAt: null,
      confirmedByUserId: null,
      confirmedByUserName: null,
      expiresAt: null,
      minCorrelation: 0.999,
      elements: []
    },
    samples: [],
    evidence: [],
    canConfirmCalibration: true,
    canAssignSamples: false,
    ...overrides
  };
}

describe("IcpWorkspaceRunHeader record header characterisation", () => {
  afterEach(cleanup);

  it("renders equipment heading, ordered badges, all metadata pairs with timezone, and actions in order for Open run", async () => {
    const user = userEvent.setup();
    const onAbandon = vi.fn();
    const onComplete = vi.fn();
    const run = makeRun();

    render(
      <PinnedLightTheme>
        <IcpWorkspaceRunHeader
          run={run}
          canOperate={true}
          completing={false}
          onAbandon={onAbandon}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    const heading = screen.getByRole("heading", { level: 1, name: "ICP-OES-01 ICP-01" });
    expect(heading.tagName).toBe("H1");
    expect(getBadgeTexts(document.body)).toEqual(["Open", "Calibration: Pending"]);

    expect(getMetaPairText(document.body, "Run Code:")).toBe("ICP-2026-0007");
    expect(getMetaPairText(document.body, "Analyst:")).toBe("Cara Chemist");
    expect(getMetaPairText(document.body, "Started:")).toBe(
      formatDateTimeWithTimeZone(run.startedAt)
    );

    const abandonBtn = screen.getByRole("button", { name: "Abandon Run..." });
    const completeBtn = screen.getByRole("button", { name: "Complete Run" });
    expect(abandonBtn.compareDocumentPosition(completeBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(abandonBtn);
    expect(onAbandon).toHaveBeenCalledTimes(1);
    await user.click(completeBtn);
    expect(onComplete).toHaveBeenCalledTimes(1);

    expect(screen.queryByRole("button", { name: /history|signature/i })).toBeNull();
  });

  it("disables Complete Run while completing and hides actions when cannot operate or not Open", () => {
    const { rerender } = render(
      <PinnedLightTheme>
        <IcpWorkspaceRunHeader
          run={makeRun()}
          canOperate={true}
          completing={true}
          onAbandon={vi.fn()}
          onComplete={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect((screen.getByRole("button", { name: "Completing..." }) as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <PinnedLightTheme>
        <IcpWorkspaceRunHeader
          run={makeRun({ analystUserName: null })}
          canOperate={false}
          completing={false}
          onAbandon={vi.fn()}
          onComplete={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.queryByRole("button", { name: "Abandon Run..." })).toBeNull();
    expect(screen.queryByRole("button", { name: "Complete Run" })).toBeNull();
    expect(getBadgeTexts(document.body)).toEqual(["Open", "Calibration: Pending"]);
    expect(getMetaPairText(document.body, "Analyst:")).toBe("Analyst");

    rerender(
      <PinnedLightTheme>
        <IcpWorkspaceRunHeader
          run={makeRun({ status: "Completed" })}
          canOperate={true}
          completing={false}
          onAbandon={vi.fn()}
          onComplete={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.queryByRole("button", { name: "Abandon Run..." })).toBeNull();
    expect(screen.queryByRole("button", { name: "Complete Run" })).toBeNull();
  });

  it("renders element status strip below when calibrated elements exist", () => {
    render(
      <PinnedLightTheme>
        <IcpWorkspaceRunHeader
          run={makeRun({
            calibration: {
              ...makeRun().calibration!,
              status: "Confirmed",
              elements: [
                { id: 1, symbol: "Pb", correlationR: 0.9999, passed: true, failureReasons: null }
              ]
            }
          })}
          canOperate={false}
          completing={false}
          onAbandon={vi.fn()}
          onComplete={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.getByText("Calibrated elements:")).toBeTruthy();
    expect(screen.getByText("Pb: r 0.9999")).toBeTruthy();
  });
});
