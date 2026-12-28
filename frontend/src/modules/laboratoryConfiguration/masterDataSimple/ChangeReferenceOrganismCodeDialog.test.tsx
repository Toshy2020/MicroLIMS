import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ChangeReferenceOrganismCodeDialog } from "./ChangeReferenceOrganismCodeDialog";
import { ReferenceOrganismService, type ReferenceOrganism } from "./services/ReferenceOrganismService";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/ReferenceOrganismService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/ReferenceOrganismService")>()),
  ReferenceOrganismService: { changeCode: vi.fn() }
}));

const strain: ReferenceOrganism = {
  id: 5,
  ownerSectionId: 1,
  organismId: 1,
  cultureCollection: "ATCC",
  strainNumber: "8739",
  code: "ORG-001",
  name: "Escherichia coli ATCC 8739",
  isActive: true,
  canEdit: true,
  hasStock: true,
  version: 1
};

beforeEach(() => {
  startNewLabsSession();
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_role", "SectionHead");
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MasterDataChanged: "I make this change to the master data."
  } as SignatureMeaningCatalogue);
  vi.mocked(ReferenceOrganismService.changeCode).mockResolvedValue(strain);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("ChangeReferenceOrganismCodeDialog", () => {
  it("shows old -> new code, stock warning, reason and server meaning before signing", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <ChangeReferenceOrganismCodeDialog open strain={strain} onClose={vi.fn()} onSuccess={onSuccess} />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/New Code/i), "org-009");
    await user.type(screen.getByLabelText(/Reason/i), "Align code");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change reference organism code$/ });
    expect(await within(sigDialog).findByText("I make this change to the master data.")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe(
      "Signature meaningI make this change to the master data."
    );
    expect(within(sigDialog).getByText("Escherichia coli ATCC 8739")).toBeTruthy();
    expect(within(sigDialog).getByText("ORG-001 → ORG-009")).toBeTruthy();
    expect(within(sigDialog).getByText("Align code")).toBeTruthy();
    expect(within(sigDialog).getByRole("alert").textContent).toContain(
      "Stock lots and cryovials already received keep the code they were received with."
    );
    expect(within(sigDialog).queryByText(/I am changing the code of/)).toBeNull();

    await user.type(within(sigDialog).getByLabelText(/^Password/i), "Secret#1");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and change code" }));

    await waitFor(() =>
      expect(ReferenceOrganismService.changeCode).toHaveBeenCalledWith(5, "ORG-009", "Align code", "Secret#1")
    );
    expect(onSuccess).toHaveBeenCalled();
  });
});
