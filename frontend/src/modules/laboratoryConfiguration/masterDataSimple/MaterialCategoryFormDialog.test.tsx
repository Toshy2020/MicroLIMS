import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { MaterialCategoryFormDialog } from "./MaterialCategoryFormDialog";
import { MaterialCategoryService, type MaterialCategory } from "./services/MaterialCategoryService";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/MaterialCategoryService", () => ({
  MaterialCategoryService: { create: vi.fn(), update: vi.fn() }
}));

const savedCategory: MaterialCategory = {
  id: 3,
  name: "Buffers",
  codePrefix: "BUF",
  defaultUnit: "Liter",
  coaRequired: false,
  expiryRequired: true,
  quantityTracked: true,
  defaultStorageCondition: null,
  approvalBeforeUse: false,
  labelRequired: false,
  sectionIds: [],
  isActive: true,
  hasEntries: false
};

beforeEach(() => {
  startNewLabsSession();
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_role", "SectionHead");
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MasterDataChanged: "Master data changed"
  } as SignatureMeaningCatalogue);
  vi.mocked(MaterialCategoryService.create).mockResolvedValue(savedCategory);
  vi.mocked(MaterialCategoryService.update).mockResolvedValue(savedCategory);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("MaterialCategoryFormDialog", () => {
  it("shows the recorded meaning statement and create context before signing", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MaterialCategoryFormDialog open category={null} sections={[]} onClose={vi.fn()} onSuccess={onSuccess} />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/^Name/i), "Buffers");
    await user.type(screen.getByLabelText(/Code Prefix/i), "BUF");
    await user.type(screen.getByLabelText(/Reason/i), "Add buffer category");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect((await screen.findByText("Master data changed")).closest('[role="alert"]')).toBeTruthy();
    expect(
      screen.getByText('I am creating the material category "Buffers" (BUF). Reason: Add buffer category')
    ).toBeTruthy();

    await user.type(screen.getByLabelText(/Password/i), "Secret#1");
    await user.click(screen.getByRole("button", { name: /^Sign$/ }));

    await waitFor(() => expect(MaterialCategoryService.create).toHaveBeenCalled());
    expect(onSuccess).toHaveBeenCalledWith(savedCategory);
  });

  it("shows the recorded meaning statement and update context when editing a category", async () => {
    const user = userEvent.setup();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MaterialCategoryFormDialog open category={savedCategory} sections={[]} onClose={vi.fn()} onSuccess={vi.fn()} />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/Reason/i), "Update storage policy");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect((await screen.findByText("Master data changed")).closest('[role="alert"]')).toBeTruthy();
    expect(
      screen.getByText('I am changing the material category "Buffers". The new rules apply to lots received afterwards. Reason: Update storage policy')
    ).toBeTruthy();
  });
});
