import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddProfileVersionDialog } from "./AddProfileVersionDialog";
import { workflowProfileService } from "../services/workflowProfileService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { WorkflowProfileVersion } from "../types/workflowProfileTypes";
import { dateFieldValue } from "../../../components/DateField.testUtils";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ MasterDataChanged: "Recorded MasterDataChanged" })
}));

vi.mock("../services/workflowProfileService", () => ({
  workflowProfileService: { create: vi.fn(), signDraft: vi.fn() }
}));


const draft = (overrides: Partial<WorkflowProfileVersion> = {}): WorkflowProfileVersion => ({
  id: 7,
  workflowType: "CountTest",
  testCode: "TAMC",
  testName: "Total Aerobic Microbial Count",
  workUnits: 1.5,
  targetAnalystDays: null,
  effectiveFrom: "2026-10-20",
  status: "Draft",
  reasonForChange: "Imported from legacy workload weight",
  electronicSignatureId: null,
  createdByUserId: 0,
  createdByName: "System (legacy import)",
  createdAt: "2026-10-01T00:00:00Z",
  signedAt: null,
  signedByName: null,
  signatureMeaningText: null,
  version: 4,
  ...overrides
});

function renderDialog(props: Partial<React.ComponentProps<typeof AddProfileVersionDialog>> = {}) {
  const onClose = vi.fn();
  const onDone = vi.fn();
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <AddProfileVersionDialog open onClose={onClose} onDone={onDone} workflowType="CountTest" testCode={null} {...props} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  return { onClose, onDone };
}

const continueButton = () => screen.getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-11T10:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("AddProfileVersionDialog", () => {
  it("keeps Continue to sign disabled until a value and a reason are entered", async () => {
    renderDialog();
    expect(continueButton().disabled).toBe(true);

    await userEvent.type(await screen.findByLabelText(/Work units/i), "2");
    expect(continueButton().disabled).toBe(true);

    await userEvent.type(screen.getByLabelText(/Reason for change/i), "SOP time study");
    expect(continueButton().disabled).toBe(false);
  });

  it("defaults a new version to today", () => {
    renderDialog();
    expect(dateFieldValue(/Effective from/i)).toBe("2026-10-11");
  });

  it("prefills today when the draft date is in the past", () => {
    renderDialog({ draft: draft({ effectiveFrom: "2026-10-01" }), testCode: "TAMC" });
    expect(dateFieldValue(/Effective from/i)).toBe("2026-10-11");
  });

  it("keeps a draft date that is still in the future", () => {
    renderDialog({ draft: draft({ effectiveFrom: "2026-10-20" }), testCode: "TAMC" });
    expect(dateFieldValue(/Effective from/i)).toBe("2026-10-20");
  });

  it("creates a version after the signature step and reports done", async () => {
    vi.mocked(workflowProfileService.create).mockResolvedValue(draft());
    const { onClose, onDone } = renderDialog();

    await userEvent.type(await screen.findByLabelText(/Work units/i), "2.5");
    await userEvent.type(screen.getByLabelText(/Target analyst days/i), "10");
    await userEvent.type(screen.getByLabelText(/Reason for change/i), "SOP time study");
    await userEvent.click(continueButton());
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Add version$/ });
    expect(await within(sigDialog).findByText("Recorded MasterDataChanged")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningRecorded MasterDataChanged");
    expect(within(sigDialog).getByText("Count Test type default")).toBeTruthy();
    expect(within(sigDialog).getByText("2.5")).toBeTruthy();
    expect(within(sigDialog).getByText("10")).toBeTruthy();
    expect(within(sigDialog).getByText("11 Oct 2026")).toBeTruthy();
    expect(within(sigDialog).getByText("SOP time study")).toBeTruthy();
    await userEvent.type(within(sigDialog).getByLabelText(/^Password/), "pw-123");
    await userEvent.click(within(sigDialog).getByRole("button", { name: "Sign and add version" }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByText("Discard entries?")).toBeNull();
    expect(workflowProfileService.create).toHaveBeenCalledWith({
      workflowType: "CountTest",
      testCode: null,
      workUnits: 2.5,
      targetAnalystDays: 10,
      effectiveFrom: "2026-10-11",
      reasonForChange: "SOP time study",
      password: "pw-123"
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("signs a draft with the version it was loaded at", async () => {
    vi.mocked(workflowProfileService.signDraft).mockResolvedValue(draft({ status: "Effective" }));
    const { onDone } = renderDialog({ draft: draft(), testCode: "TAMC" });

    await userEvent.type(await screen.findByLabelText(/Reason for change/i), "Reviewed against the SOP");
    await userEvent.click(continueButton());
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Review and sign$/ });
    expect(await within(sigDialog).findByText("Recorded MasterDataChanged")).toBeTruthy();
    expect(within(sigDialog).getByText("test TAMC")).toBeTruthy();
    expect(within(sigDialog).getByText("1.5")).toBeTruthy();
    expect(within(sigDialog).getByText("Reviewed against the SOP")).toBeTruthy();
    await userEvent.type(within(sigDialog).getByLabelText(/^Password/), "pw-123");
    await userEvent.click(within(sigDialog).getByRole("button", { name: "Sign draft" }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(workflowProfileService.signDraft).toHaveBeenCalledWith(7, 4, {
      workUnits: 1.5,
      targetAnalystDays: null,
      effectiveFrom: "2026-10-20",
      reasonForChange: "Reviewed against the SOP",
      password: "pw-123"
    });
    expect(workflowProfileService.create).not.toHaveBeenCalled();
  });

  it("formats effectiveFrom in the signature context and guards unsaved edits on close", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const user = userEvent.setup();
    const { onClose } = renderDialog({ draft: draft({ effectiveFrom: "2026-10-20" }), testCode: "TAMC" });

    // Untouched closes directly
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Typed text asks before discarding
    await user.type(screen.getByLabelText(/Reason for change/i), "SOP check");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const confirmDialog = within(await screen.findByRole("alertdialog"));
    expect(confirmDialog.getByText("Discard entries?")).toBeTruthy();
    await user.click(confirmDialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText(/Reason for change/i) as HTMLTextAreaElement).value).toBe("SOP check");

    // Signature context shows formatted calendar date, not raw ISO
    await user.click(continueButton());
    expect(await screen.findByText(/20 Oct 2026/)).toBeTruthy();
    expect(screen.queryByText(/2026-10-20/)).toBeNull();

    // Cancel on signature step returns to kept form without discard question
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText(/Password/)).toBeNull());
    expect((await screen.findByLabelText(/Reason for change/i) as HTMLTextAreaElement).value).toBe("SOP check");
    expect(screen.queryByText("Discard entries?")).toBeNull();

    // Confirming discard closes
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
