import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change media product code$/ });
    expect(await within(sigDialog).findByText("Master data changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningMaster data changed");
    expect(within(sigDialog).getByText("Tryptic Soy Agar")).toBeTruthy();
    expect(within(sigDialog).getByText("TSA → TSB")).toBeTruthy();
    expect(within(sigDialog).queryByText(/New lot numbering/i)).toBeNull();
    expect(within(sigDialog).getByText("Align with SOP")).toBeTruthy();
    expect(within(sigDialog).getByRole("alert").textContent).toBe("Lots already prepared keep their old code. Lots prepared from now on will use the new code.");
    expect(within(sigDialog).queryByText(/I am changing the code of media product/)).toBeNull();

    await user.type(within(sigDialog).getByLabelText(/^Password/i), "Secret#1");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and change code" }));

    await waitFor(() =>
      expect(masterDataOptions.changeMediaProductCode).toHaveBeenCalledWith(14, "TSB", "Align with SOP", "Secret#1")
    );
    expect(onSuccess).toHaveBeenCalled();
  });
});
