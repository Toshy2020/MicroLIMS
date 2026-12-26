import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { ApplyCandidate, ApplyLimitsDialog } from "./ApplyLimitsDialog";

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../../../../contexts/AuthContext", () => ({
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" })
}));

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MasterDataChanged: "Master data changed"
  } as SignatureMeaningCatalogue);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const candidate: ApplyCandidate = {
  subjectName: "Filling Room",
  proposedAlert: 6,
  proposedAction: 9,
  count: 40,
  belowMinimumPoints: false,
  target: {
    kind: "RoomTestConfiguration", configurationId: 7, version: 3, location: "Filling Room", detail: "Production · Grade C",
    testCode: "EM_TAMC", testType: "Settle Plate", alertLimit: "10", actionLimit: "20", specLimit: "50", unit: "CFU/Plate"
  }
};

function renderDialog(onSubmit = vi.fn().mockResolvedValue([])) {
  const onApplied = vi.fn();
  render(
    <PinnedLightTheme>
      <ApplyLimitsDialog open candidates={[candidate]} basisSummary="mean + 2 / 3 σ"
        onCancel={() => {}} onSubmit={onSubmit} onApplied={onApplied} />
    </PinnedLightTheme>
  );
  return { onSubmit, onApplied };
}

describe("ApplyLimitsDialog", () => {
  it("prefills the calculated limits and needs a reason before signing", () => {
    renderDialog();

    expect((screen.getByLabelText("New alert limit for Filling Room") as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText("New action limit for Filling Room") as HTMLInputElement).value).toBe("9");
    const apply = screen.getByRole("button", { name: /Sign & apply/ }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Reason for change/), { target: { value: "Annual review" } });
    expect(apply.disabled).toBe(false);
  });

  it("marks an edited value as an override and submits it with the signer's password", async () => {
    const { onSubmit, onApplied } = renderDialog();

    fireEvent.change(screen.getByLabelText("New action limit for Filling Room"), { target: { value: "12" } });
    expect(screen.getByText("Override")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason for change/), { target: { value: "Annual review" } });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Sign & apply/ }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Apply trend limits to configuration$/ });
    expect(await within(sigDialog).findByText("Master data changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningMaster data changed");
    expect(within(sigDialog).getByText("Filling Room")).toBeTruthy();
    expect(within(sigDialog).getByText("10 → 6")).toBeTruthy();
    expect(within(sigDialog).getByText("20 → 12")).toBeTruthy();
    expect(within(sigDialog).getByText("Annual review")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I approve replacing the alert and action limits/)).toBeNull();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "pw-1");
    await user.click(within(sigDialog).getByRole("button", { name: /Sign & apply \(1\)/ }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      [{ kind: "RoomTestConfiguration", configurationId: 7, version: 3, subjectName: "Filling Room", alertLimit: 6, actionLimit: 12 }],
      "Annual review", "pw-1"));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
  });

  it("shows only the configuration count when more than one configuration is applied", async () => {
    const user = userEvent.setup();
    const second: ApplyCandidate = {
      ...candidate,
      subjectName: "Corridor B",
      target: { ...candidate.target, configurationId: 8, location: "Corridor B", alertLimit: "15", actionLimit: "30" }
    };
    render(
      <PinnedLightTheme>
        <ApplyLimitsDialog open candidates={[candidate, second]} basisSummary="mean + 2 / 3 σ"
          onCancel={() => {}} onSubmit={vi.fn().mockResolvedValue([])} onApplied={vi.fn()} />
      </PinnedLightTheme>
    );
    await user.type(screen.getByLabelText(/Reason for change/), "Bulk review");
    await user.click(screen.getByRole("button", { name: /Sign & apply \(2\)/ }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Apply trend limits to configuration$/ });
    expect(within(sigDialog).getByText("Configurations")).toBeTruthy();
    expect(within(sigDialog).getByText("2")).toBeTruthy();
    expect(within(sigDialog).queryByText("Alert limit")).toBeNull();
    expect(within(sigDialog).queryByText("Action limit")).toBeNull();
  });

  it("closes immediately when untouched, asks before discarding typed text, keeps text on Keep editing, and cancels signing back to the kept form", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onApplied = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue([]);
    render(
      <PinnedLightTheme>
        <ApplyLimitsDialog open candidates={[candidate]} basisSummary="mean + 2 / 3 σ"
          onCancel={onCancel} onSubmit={onSubmit} onApplied={onApplied} />
      </PinnedLightTheme>
    );

    // Untouched closes at once
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Typed text asks before discarding
    const reasonInput = screen.getByLabelText(/Reason for change/);
    await user.type(reasonInput, "Draft reason");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const confirmDialog = within(await screen.findByRole("alertdialog"));
    expect(confirmDialog.getByText("Discard entries?")).toBeTruthy();

    await user.click(confirmDialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText(/Reason for change/) as HTMLTextAreaElement).value).toBe("Draft reason");

    // Signature step cancel returns to kept form without discard question
    await user.click(screen.getByRole("button", { name: /Sign & apply/ }));
    expect(await screen.findByLabelText(/^Password/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText(/^Password/)).toBeNull());
    expect((await screen.findByLabelText(/Reason for change/) as HTMLTextAreaElement).value).toBe("Draft reason");
    expect(screen.queryByText("Discard entries?")).toBeNull();

    // After successful save there is no discard question
    await user.click(await screen.findByRole("button", { name: /Sign & apply/ }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: /Sign & apply \(1\)/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(screen.queryByText("Discard entries?")).toBeNull();
  });
});
