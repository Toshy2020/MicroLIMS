import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RoleDetailPage } from "./RoleDetailPage";
import { RoleService, RoleDetail } from "./services/RoleService";
import { UserService } from "../users/services/UserService";

vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/RoleService", () => ({
  RoleService: {
    getById: vi.fn(), getAllPermissions: vi.fn(), getSodRules: vi.fn(),
    update: vi.fn(), updatePermissions: vi.fn(), remove: vi.fn()
  }
}));
vi.mock("../users/services/UserService", () => ({ UserService: { getAll: vi.fn() } }));
vi.mock("../../contexts/AuthContext", () => ({
  useAuth: () => ({ userId: 1, fullName: "Admin One", username: "admin", role: "SystemAdministrator", permissions: ["Users.Manage", "Roles.Manage"] })
}));
// A matrix with one toggle is enough to change the role's permissions.
vi.mock("./components/PermissionMatrix", () => ({
  PermissionMatrix: ({ onToggle }: { onToggle: (code: string, checked: boolean) => void }) => (
    <>
      <button onClick={() => onToggle("Audit.View", true)}>Grant audit view</button>
      <button onClick={() => ["P.One", "P.Two", "P.Three", "P.Four", "P.Five", "P.Six"].forEach((c) => onToggle(c, false))}>Revoke six</button>
    </>
  )
}));

const role: RoleDetail = {
  id: 9, version: 3, name: "QC Trainee", description: "d", type: "Analyst",
  isSystemRole: false, isActive: true, permissionCodes: []
};

function renderPage() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/roles/9"]}>
        <Routes>
          <Route path="/roles/:id" element={<RoleDetailPage />} />
          <Route path="/roles" element={<div>Roles list</div>} />
        </Routes>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    RolePermissionsChanged: "Role permissions changed",
    RoleDeleted: "Role deleted"
  } as SignatureMeaningCatalogue);
  vi.mocked(RoleService.getById).mockResolvedValue(role);
  vi.mocked(RoleService.getAllPermissions).mockResolvedValue([]);
  vi.mocked(RoleService.getSodRules).mockResolvedValue({ administrationCodes: [], gxpExecutionAndApprovalCodes: [] });
  vi.mocked(RoleService.update).mockResolvedValue(role);
  vi.mocked(RoleService.updatePermissions).mockResolvedValue(role);
  vi.mocked(RoleService.remove).mockResolvedValue();
  vi.mocked(UserService.getAll).mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("RoleDetailPage reasons and signatures", () => {
  it("will not save an edit until a reason is given", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Grant audit view" }));

    const save = screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason for Change/), { target: { value: "Training access" } });
    expect(save.disabled).toBe(false);
  });

  it("signs a permission edit with the reason and password", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Grant audit view" }));
    await user.type(screen.getByLabelText(/Reason for Change/), "Training access");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(RoleService.updatePermissions).not.toHaveBeenCalled();
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change role permissions$/ });
    expect(await within(sigDialog).findByText("Role permissions changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningRole permissions changed");
    expect(within(sigDialog).getByText("QC Trainee")).toBeTruthy();
    expect(within(sigDialog).getByText("Audit.View")).toBeTruthy();
    expect(within(sigDialog).getByText("Training access")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I am changing the permissions of the role/)).toBeNull();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "my-password");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and save permissions" }));

    await waitFor(() => expect(RoleService.updatePermissions).toHaveBeenCalledWith(9, ["Audit.View"], "Training access", "my-password"));
  });

  it("renames with only the reason, no signature", async () => {
    renderPage();
    const name = await screen.findByLabelText("Name");
    fireEvent.change(name, { target: { value: "QC Trainee 2" } });
    fireEvent.change(screen.getByLabelText(/Reason for Change/), { target: { value: "Naming standard" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(RoleService.update).toHaveBeenCalledWith(9, "QC Trainee 2", "d", "Naming standard", 3));
    expect(screen.queryByText("Electronic Signature")).toBeNull();
    expect(RoleService.updatePermissions).not.toHaveBeenCalled();
  });

  it("deletes a role only with a reason and a signature", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete Role" }));
    const dialog = await screen.findByRole("dialog");
    const next = within(dialog).getByRole("button", { name: "Continue to Sign" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/Reason for Deletion/), "Role retired");
    await user.click(next);

    expect(RoleService.remove).not.toHaveBeenCalled();
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Delete role$/ });
    expect(await within(sigDialog).findByText("Role deleted")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningRole deleted");
    expect(within(sigDialog).getByText("QC Trainee")).toBeTruthy();
    expect(within(sigDialog).getByText("Role retired")).toBeTruthy();
    expect(within(sigDialog).getByRole("alert").textContent).toContain("This cannot be undone.");
    expect(within(sigDialog).queryByText(/I am deleting the role/)).toBeNull();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "my-password");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and delete role" }));

    await waitFor(() => expect(RoleService.remove).toHaveBeenCalledWith(9, "Role retired", "my-password"));
  });

  it("guards route navigation with DraftGuard when dirty, and navigates freely when untouched or after delete", async () => {
    const user = userEvent.setup();
    const mountDataRouter = () => {
      const router = createMemoryRouter([
        { path: "/roles/:id", element: <RoleDetailPage /> },
        { path: "/roles", element: <div>Roles list</div> }
      ], { initialEntries: ["/roles/9"] });
      return render(<RouterProvider router={router} />);
    };

    const view = mountDataRouter();
    await user.click(await screen.findByRole("button", { name: "Back to Roles" }));
    expect(await screen.findByText("Roles list")).toBeTruthy();
    view.unmount();

    mountDataRouter();
    const nameInput = await screen.findByLabelText("Name");
    await user.type(nameInput, " Edited");
    await user.click(screen.getByRole("button", { name: "Back to Roles" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("QC Trainee Edited");

    await user.click(screen.getByRole("button", { name: "Delete Role" }));
    const deleteDialog = await screen.findByRole("dialog");
    await user.type(within(deleteDialog).getByLabelText(/Reason for Deletion/), "Retire");
    await user.click(within(deleteDialog).getByRole("button", { name: "Continue to Sign" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Delete role$/ });
    await user.type(within(sigDialog).getByLabelText(/^Password/), "my-password");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and delete role" }));

    expect(await screen.findByText("Roles list")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before discarding a typed delete reason, and closes untouched delete dialog at once", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete Role" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Delete Role" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason for Deletion/), "Draft delete reason");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull());
    expect((within(dialog).getByLabelText(/Reason for Deletion/) as HTMLTextAreaElement).value).toBe("Draft delete reason");
  });

  it("is not dirty after a successful save even when the follow-up reload fails", async () => {
    const user = userEvent.setup();
    vi.mocked(RoleService.getById)
      .mockResolvedValueOnce(role)
      .mockRejectedValueOnce(new Error("reload failed"));
    vi.mocked(RoleService.update).mockResolvedValue({ ...role, name: "QC Trainee 2", version: 4 });
    const router = createMemoryRouter([
      { path: "/roles/:id", element: <RoleDetailPage /> },
      { path: "/roles", element: <div>Roles list</div> }
    ], { initialEntries: ["/roles/9"] });
    render(<RouterProvider router={router} />);

    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "QC Trainee 2");
    await user.type(screen.getByLabelText(/Reason for Change/), "Rename");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(await screen.findByText("Could not load this role.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("No unsaved changes.");

    await user.click(screen.getByRole("button", { name: "Back to Roles" }));
    expect(await screen.findByText("Roles list")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is not dirty while follow-up reload is slow, accepts server values, and does not overwrite post-save edits", async () => {
    const user = userEvent.setup();
    let resolveReload!: (d: RoleDetail) => void;
    const slowReload = new Promise<RoleDetail>((resolve) => { resolveReload = resolve; });
    vi.mocked(RoleService.getById)
      .mockResolvedValueOnce(role)
      .mockReturnValueOnce(slowReload);
    vi.mocked(RoleService.update).mockResolvedValue({ ...role, name: "QC Trainee 2", description: "d", version: 4 });
    renderPage();

    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "QC Trainee 2");
    await user.type(screen.getByLabelText(/Reason for Change/), "Rename");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("No unsaved changes."));

    // Make a new edit before the follow-up reload arrives.
    const nameAfterSave = screen.getByLabelText("Name");
    await user.clear(nameAfterSave);
    await user.type(nameAfterSave, "QC Trainee Post-Save Edit");
    expect(screen.getByRole("status").textContent).toBe("You have unsaved changes.");

    resolveReload({ ...role, name: "QC Trainee Server Name", description: "Server desc", version: 4 });
    await waitFor(() => expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("Server desc"));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("QC Trainee Post-Save Edit");
    expect(screen.getByRole("status").textContent).toBe("You have unsaved changes.");
  });

  it("shows counts when more than 5 permissions are removed and names when up to 5 are added", async () => {
    const user = userEvent.setup();
    const sixCodes = ["P.One", "P.Two", "P.Three", "P.Four", "P.Five", "P.Six"];
    vi.mocked(RoleService.getById).mockResolvedValueOnce({ ...role, permissionCodes: sixCodes });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Grant audit view" }));
    await user.click(screen.getByRole("button", { name: "Revoke six" }));
    await user.type(screen.getByLabelText(/Reason for Change/), "Reset grants");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change role permissions$/ });
    expect(within(sigDialog).getByText("Permissions added")).toBeTruthy();
    expect(within(sigDialog).getByText("Audit.View")).toBeTruthy();
    expect(within(sigDialog).getByText("Permissions removed")).toBeTruthy();
    expect(within(sigDialog).getByText("6 permissions")).toBeTruthy();
    expect(within(sigDialog).queryByText(/P\.One/)).toBeNull();
  });

  it("names the role in the delete dialog title and renders disabled assigned users with Inactive StatusBadge", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.getAll).mockResolvedValue([
      {
        id: 10, fullName: "Gone User", username: "gone", email: null, roleId: 9,
        role: { id: 9, name: "QC Trainee", type: "Analyst" }, isActive: false, isLocked: false, lockedUntil: null,
        mustChangePassword: false, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null, passwordChangedAt: null
      }
    ]);
    renderPage();

    const inactive = (await screen.findByText("Inactive")).closest("[data-status-tone]") as HTMLElement;
    expect(inactive.getAttribute("data-status-tone")).toBe("pending");
    expect(inactive.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    await user.click(screen.getByRole("button", { name: "Delete Role" }));
    const deleteDialog = await screen.findByRole("dialog", { name: "Delete role: QC Trainee" });
    await user.type(within(deleteDialog).getByLabelText(/Reason/i), "Try deleting");
    expect((within(deleteDialog).getByRole("button", { name: "Continue to Sign" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
