import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { MaterialCategoriesDialog } from "./MaterialCategoriesDialog";
import { MaterialCategoryService, MaterialCategory } from "./services/MaterialCategoryService";

// Signature dialogs show the server-recorded meaning; answer every code.
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue(new Proxy({}, { get: (_target, code) => `Recorded ${String(code)}` })),
}));

// The real AuthProvider reads the signed-in user from localStorage; only the HTTP service is mocked.
let canManage = true;
function seedSignedInUser() {
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_permissions", JSON.stringify(canManage ? ["MaterialCategories.Manage"] : []));
}
vi.mock("./services/MaterialCategoryService", () => ({
  MaterialCategoryService: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), setActive: vi.fn() }
}));

const sections = [
  { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
  { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
];

const category = (over: Partial<MaterialCategory>): MaterialCategory => ({
  id: 1, name: "Supplement", codePrefix: "SUP", defaultUnit: "Milliliter", coaRequired: true, expiryRequired: true,
  quantityTracked: true, defaultStorageCondition: "2-8 C", approvalBeforeUse: true, labelRequired: false,
  isActive: true, sectionIds: [1], hasEntries: false, ...over
});

const renderDialog = (onChanged = vi.fn()) => {
  seedSignedInUser();
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <MaterialCategoriesDialog open sections={sections} onClose={vi.fn()} onChanged={onChanged} />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
};

beforeEach(() => {
  localStorage.clear();
  canManage = true;
  vi.mocked(MaterialCategoryService.getAll).mockResolvedValue([
    category({ id: 1, hasEntries: false }),
    category({ id: 2, name: "Filter Membrane", codePrefix: "FLT", coaRequired: false, approvalBeforeUse: false, sectionIds: [], hasEntries: true })
  ]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MaterialCategoriesDialog", () => {
  it("lists categories with their rules and sections", async () => {
    renderDialog();
    expect(await screen.findByText("Filter Membrane")).toBeTruthy();
    expect(screen.getAllByText("COA required")).toHaveLength(1);
    expect(screen.getAllByText("Approval before use")).toHaveLength(1);
    expect(screen.getByText("All sections")).toBeTruthy();
    expect(screen.getByText("Microbiology")).toBeTruthy();
  });

  it("hides every write action without MaterialCategories.Manage", async () => {
    canManage = false;
    renderDialog();
    await screen.findByText("Filter Membrane");
    expect(screen.queryByRole("button", { name: /Add Category/ })).toBeNull();
  });

  it("creates a category only after a reason and an electronic signature", async () => {
    vi.mocked(MaterialCategoryService.create).mockResolvedValue(category({ id: 3, name: "PPE", codePrefix: "PPE" }));
    const onChanged = vi.fn();
    renderDialog(onChanged);
    await screen.findByText("Filter Membrane");

    await userEvent.click(screen.getByRole("button", { name: /Add Category/ }));
    const next = () => screen.getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;
    await userEvent.type(await screen.findByLabelText(/^Name/), "PPE");
    await userEvent.type(screen.getByLabelText(/^Code prefix/), "ppe");
    // Name and prefix are not enough: the reason is required too.
    expect(next().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/^Reason/), "New consumable class");
    expect(next().disabled).toBe(false);
    await userEvent.click(next());

    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Add Material Category$/ }));
    expect(MaterialCategoryService.create).not.toHaveBeenCalled();
    await userEvent.type(sigDialog.getByLabelText(/^Password/), "secret");
    await userEvent.click(sigDialog.getByRole("button", { name: "Sign and create category" }));

    await waitFor(() => expect(MaterialCategoryService.create).toHaveBeenCalledTimes(1));
    expect(MaterialCategoryService.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "PPE", codePrefix: "PPE", sectionIds: null, reason: "New consumable class", password: "secret" })
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  }, 20000);

  it("rejects a prefix that is not 2 to 5 capital letters without asking for a signature", async () => {
    renderDialog();
    await screen.findByText("Filter Membrane");
    await userEvent.click(screen.getByRole("button", { name: /Add Category/ }));
    await userEvent.type(await screen.findByLabelText(/^Name/), "PPE");
    await userEvent.type(screen.getByLabelText(/^Code prefix/), "P");
    await userEvent.type(screen.getByLabelText(/^Reason/), "Because");
    await userEvent.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect(await screen.findByText("Use 2 to 5 capital letters.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
  });

  it("freezes the prefix of a category that has master entries", async () => {
    renderDialog();
    await screen.findByText("Filter Membrane");

    // Filter Membrane has entries.
    await userEvent.click(screen.getByText("Filter Membrane"));
    const prefix = (await screen.findByLabelText(/^Code prefix/)) as HTMLInputElement;
    expect(prefix.value).toBe("FLT");
    expect(prefix.disabled).toBe(true);
    expect(screen.getByText(/can no longer change/)).toBeTruthy();
  });

  it("lets the prefix of a category without entries be edited", async () => {
    renderDialog();
    await screen.findByText("Filter Membrane");
    await userEvent.click(screen.getByText("Supplement"));
    expect(((await screen.findByLabelText(/^Code prefix/)) as HTMLInputElement).disabled).toBe(false);
  });
});
