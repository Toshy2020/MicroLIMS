import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ChangeMaterialMasterCodeDialog } from "./ChangeMaterialMasterCodeDialog";
import { MaterialMasterService, type MaterialMasterEntry } from "./services/MaterialMasterService";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/MaterialMasterService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/MaterialMasterService")>()),
  MaterialMasterService: { changeCode: vi.fn() }
}));

const entry: MaterialMasterEntry = {
  id: 7,
  sectionId: 1,
  code: "REG-001",
  name: "Sodium Chloride",
  category: "Reagent",
  baseUnit: "Gram",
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
    MasterDataChanged: "Master data changed"
  } as SignatureMeaningCatalogue);
  vi.mocked(MaterialMasterService.changeCode).mockResolvedValue(entry);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("ChangeMaterialMasterCodeDialog", () => {
  it("shows the recorded meaning statement and context before signing", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <ChangeMaterialMasterCodeDialog open entry={entry} onClose={vi.fn()} onSuccess={onSuccess} />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/New Code/i), "reg-009");
    await user.type(screen.getByLabelText(/Reason/i), "Standardize naming");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect((await screen.findByText("Master data changed")).closest('[role="alert"]')).toBeTruthy();
    expect(
      screen.getByText(
        'I am changing the code of "Sodium Chloride" from REG-001 to REG-009. Stock lots already received keep the code they were received with. Reason: Standardize naming'
      )
    ).toBeTruthy();

    await user.type(screen.getByLabelText(/Password/i), "Secret#1");
    await user.click(screen.getByRole("button", { name: /^Sign$/ }));

    await waitFor(() =>
      expect(MaterialMasterService.changeCode).toHaveBeenCalledWith(7, "REG-009", "Standardize naming", "Secret#1")
    );
    expect(onSuccess).toHaveBeenCalled();
  });
});
