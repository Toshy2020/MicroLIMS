import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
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
    <ApplyLimitsDialog open candidates={[candidate]} basisSummary="mean + 2 / 3 σ"
      onCancel={() => {}} onSubmit={onSubmit} onApplied={onApplied} />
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

    expect((await screen.findByText("Master data changed")).closest('[role="alert"]')).toBeTruthy();
    expect(
      screen.getByText("I approve replacing the alert and action limits of 1 configuration(s) with the values shown, derived from the trend analysis.")
    ).toBeTruthy();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
      [{ kind: "RoomTestConfiguration", configurationId: 7, version: 3, subjectName: "Filling Room", alertLimit: 6, actionLimit: 12 }],
      "Annual review", "pw-1"));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
  });
});
