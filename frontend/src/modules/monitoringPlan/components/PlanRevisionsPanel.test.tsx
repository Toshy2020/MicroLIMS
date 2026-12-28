import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { PlanRevisionsPanel } from "./PlanRevisionsPanel";
import { MonitoringPlanService } from "../services/MonitoringPlanService";
import type { PlanPreview, PlanRevision } from "../types";

vi.mock("../../../contexts/AuthContext", () => ({
  useHasPermission: () => true,
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" })
}));
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../services/MonitoringPlanService", () => ({
  MonitoringPlanService: { getRevisions: vi.fn(), getPreview: vi.fn(), generateDraft: vi.fn(), approve: vi.fn() }
}));

const draft: PlanRevision = {
  id: 9, version: 1, year: 2026, revisionNumber: 1, status: "Draft", reason: null, effectiveFrom: "2026-10-25",
  generatedAt: "2026-10-23T09:00:00Z", approvedAt: null, occurrenceCount: 40
};
const preview: PlanPreview = { revision: draft, totals: [], toRetire: [], toReschedule: [], exceptions: [] };

describe("PlanRevisionsPanel", () => {
  beforeEach(() => {
    startNewLabsSession();
    vi.mocked(getSignatureMeanings).mockResolvedValue({
      MonitoringPlanApproved: "Monitoring plan approved"
    } as SignatureMeaningCatalogue);
    vi.mocked(MonitoringPlanService.getRevisions).mockResolvedValue([draft]);
    vi.mocked(MonitoringPlanService.getPreview).mockResolvedValue(preview);
    vi.mocked(MonitoringPlanService.approve).mockResolvedValue(draft);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("approves the plan through the shared signature dialog, saying what is being signed", async () => {
    const user = userEvent.setup();
    const onApproved = vi.fn();
    render(<PlanRevisionsPanel year={2026} onApproved={onApproved} />);

    await user.click(await screen.findByRole("button", { name: "Continue to sign" }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ });
    expect(await within(sigDialog).findByText("Monitoring plan approved")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningMonitoring plan approved");
    expect(within(sigDialog).getByText("2026")).toBeTruthy();
    expect(within(sigDialog).getByText("25 Oct 2026")).toBeTruthy();
    expect(within(sigDialog).getByText("40")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I am approving the 2026 monitoring plan/)).toBeNull();
    // A first approval needs one signature.
    expect(within(sigDialog).queryByText("Second signature")).toBeNull();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "pw-1");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and approve plan" }));

    await waitFor(() => expect(MonitoringPlanService.approve).toHaveBeenCalledWith(9, "pw-1", undefined));
    await waitFor(() => expect(onApproved).toHaveBeenCalled());
  });
});
