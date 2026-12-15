import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { masterDataOptions, type MediaProductOption } from "../../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { ChangeMediaProductCodeDialog } from "./ChangeMediaProductCodeDialog";

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../../../../services/masterDataOptions", () => ({
  masterDataOptions: { changeMediaProductCode: vi.fn() }
}));

const product: MediaProductOption = {
  id: 14,
  code: "TSA",
  name: "Tryptic Soy Agar",
  isActive: true,
  hasStock: true,
  configurationCount: 1,
  batchCount: 2,
  incubationConditionCount: 1
};

beforeEach(() => {
  startNewLabsSession();
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_role", "SectionHead");
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MasterDataChanged: "Master data changed"
  } as SignatureMeaningCatalogue);
  vi.mocked(masterDataOptions.changeMediaProductCode).mockResolvedValue(undefined as never);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("ChangeMediaProductCodeDialog", () => {
  it("shows the recorded meaning statement and context before signing", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const yy = String(new Date().getFullYear()).slice(-2);
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <ChangeMediaProductCodeDialog open product={product} onClose={vi.fn()} onSuccess={onSuccess} />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/New Code/i), "TSB");
    await user.type(screen.getByLabelText(/Reason/i), "Align with SOP");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect((await screen.findByText("Master data changed")).closest('[role="alert"]')).toBeTruthy();
    expect(
      screen.getByText(
        `I am changing the code of media product "Tryptic Soy Agar" from TSA to TSB. Lots prepared from now on will be numbered TSB/01/${yy} onwards. Reason: Align with SOP`
      )
    ).toBeTruthy();

    await user.type(screen.getByLabelText(/Password/i), "Secret#1");
    await user.click(screen.getByRole("button", { name: /^Sign$/ }));

    await waitFor(() =>
      expect(masterDataOptions.changeMediaProductCode).toHaveBeenCalledWith(14, "TSB", "Align with SOP", "Secret#1")
    );
    expect(onSuccess).toHaveBeenCalled();
  });
});
