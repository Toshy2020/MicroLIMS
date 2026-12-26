import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { CreateRolePage } from "./CreateRolePage";
import { RoleService, type PermissionRecord, type RoleDetail, type RoleRecord } from "./services/RoleService";

// Only the service layer is mocked; the real wizard, PermissionMatrix,
// SignatureDialog and AuthProvider run (CLAUDE.md Rule 4.5).
vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/RoleService", () => ({
  RoleService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    getAllPermissions: vi.fn(),
    getSodRules: vi.fn(),
    getQaForbiddenCodes: vi.fn(),
    create: vi.fn(),
    updatePermissions: vi.fn()
  }
}));

const existingRoles: RoleRecord[] = [
  { id: 1, name: "System Administrator", description: null, type: "SystemAdministrator", isSystemRole: true, isActive: true },
  { id: 4, name: "Analyst", description: null, type: "Analyst", isSystemRole: true, isActive: true },
  { id: 5, name: "QC Manager", description: null, type: "QcManager", isSystemRole: true, isActive: true },
  { id: 6, name: "QA", description: null, type: "Qa", isSystemRole: true, isActive: true }
];

const permissions: PermissionRecord[] = [
  { code: "Samples.Approve", description: "Approve sample results.", isEnforced: true },
  { code: "Documents.Approve", description: "Approve controlled documents.", isEnforced: true },
  { code: "Audit.Review", description: "Perform and sign audit trail reviews.", isEnforced: true }
];

const qaDetail: RoleDetail = {
  id: 6,
  version: 1,
  name: "QA",
  description: null,
  type: "Qa",
  isSystemRole: true,
  isActive: true,
  permissionCodes: ["Documents.Approve", "Audit.Review"]
};

const analystDetail: RoleDetail = {
  id: 4,
  version: 1,
  name: "Analyst",
  description: null,
  type: "Analyst",
  isSystemRole: true,
  isActive: true,
  permissionCodes: ["Samples.Approve"]
};

function renderPage() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/roles/new"]}>
          <Routes>
            <Route path="/roles/new" element={<CreateRolePage />} />
            <Route path="/roles/:id" element={<div>Role detail page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const permissionCheckbox = (code: string) =>
  screen.getByRole("checkbox", { name: new RegExp(`^${code.replace(/\./g, "\\.")}`) }) as HTMLInputElement;

async function advanceToBaseTypeStep(user: ReturnType<typeof userEvent.setup>, roleName = "QA Reviewer") {
  const nameInput = await screen.findByLabelText(/Role Name/);
  await user.type(nameInput, roleName);
  await user.click(screen.getByRole("button", { name: "Next" }));
}

describe("CreateRolePage QA base type", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    startNewLabsSession();
    localStorage.clear();
    localStorage.setItem("microlims_full_name", "Ada Admin");
    localStorage.setItem("microlims_username", "ada");
    localStorage.setItem("microlims_role", "SystemAdministrator");
    vi.mocked(getSignatureMeanings).mockResolvedValue({
      RolePermissionsChanged: "Role permissions changed"
    } as SignatureMeaningCatalogue);

    vi.mocked(RoleService.getAll).mockResolvedValue(existingRoles);
    vi.mocked(RoleService.getAllPermissions).mockResolvedValue(permissions);
    vi.mocked(RoleService.getSodRules).mockResolvedValue({
      administrationCodes: [],
      gxpExecutionAndApprovalCodes: ["Samples.Approve", "Documents.Approve"]
    });
    vi.mocked(RoleService.getQaForbiddenCodes).mockResolvedValue(["Samples.Approve"]);
    vi.mocked(RoleService.getById).mockImplementation(async (id: number) =>
      id === 6 ? qaDetail : analystDetail
    );
    vi.mocked(RoleService.create).mockResolvedValue({
      id: 99,
      version: 1,
      name: "QA Reviewer",
      description: null,
      type: "Qa",
      isSystemRole: false,
      isActive: true,
      permissionCodes: ["Documents.Approve", "Audit.Review"]
    });
    vi.mocked(RoleService.updatePermissions).mockResolvedValue({
      id: 99,
      version: 2,
      name: "QA Reviewer",
      description: null,
      type: "Qa",
      isSystemRole: false,
      isActive: true,
      permissionCodes: ["Documents.Approve", "Audit.Review"]
    });
  });

  afterEach(cleanup);

  it("QA base type disables forbidden permissions with the reason", async () => {
    const user = userEvent.setup();
    renderPage();

    await advanceToBaseTypeStep(user);
    expect(screen.getByRole("radio", { name: "QC Manager" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    const forbidden = permissionCheckbox("Samples.Approve");
    const allowed = permissionCheckbox("Documents.Approve");

    expect(forbidden.disabled).toBe(true);
    expect(forbidden.checked).toBe(false);
    const describedById = forbidden.getAttribute("aria-describedby");
    expect(describedById).toBeTruthy();
    expect(document.getElementById(describedById!)?.textContent).toBe("Not available to a Quality Assurance role");
    expect(screen.getByText("Not available to a Quality Assurance role")).toBeTruthy();

    expect(allowed.disabled).toBe(false);
  });

  it("QA base type cannot toggle a forbidden permission", async () => {
    const user = userEvent.setup();
    const directClickUser = userEvent.setup({ pointerEventsCheck: 0 });
    renderPage();

    await advanceToBaseTypeStep(user);
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    const forbidden = permissionCheckbox("Samples.Approve");
    await directClickUser.click(forbidden);
    forbidden.focus();
    await user.keyboard(" ");
    expect(forbidden.checked).toBe(false);

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText(/Reason for Creating This Role/), "Add QA delegate");
    await user.click(screen.getByRole("button", { name: "Create Role" }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Create role$/ });
    expect(await within(sigDialog).findByText("Role permissions changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningRole permissions changed");
    expect(within(sigDialog).getByText("QA Reviewer")).toBeTruthy();
    expect(within(sigDialog).getByText(/Audit\.Review/)).toBeTruthy();
    expect(within(sigDialog).getByText(/Documents\.Approve/)).toBeTruthy();
    expect(within(sigDialog).getByText("Add QA delegate")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I am creating the role/)).toBeNull();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "admin-pw");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and create role" }));

    await waitFor(() => expect(RoleService.updatePermissions).toHaveBeenCalled());
    const [, sentCodes] = vi.mocked(RoleService.updatePermissions).mock.calls[0];
    expect(sentCodes).not.toContain("Samples.Approve");
    expect(sentCodes).toContain("Documents.Approve");
  });

  it("non-QA base type leaves those permissions enabled", async () => {
    const user = userEvent.setup();
    renderPage();

    await advanceToBaseTypeStep(user, "Senior Analyst");
    await user.click(screen.getByRole("radio", { name: "Analyst" }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(permissionCheckbox("Samples.Approve").disabled).toBe(false);
    expect(permissionCheckbox("Documents.Approve").disabled).toBe(false);
    expect(screen.queryByText("Not available to a Quality Assurance role")).toBeNull();
  });

  it("server refusal on save is shown", async () => {
    const user = userEvent.setup();
    vi.mocked(RoleService.updatePermissions).mockRejectedValue({
      response: { data: { message: "A Quality Assurance role cannot hold: Samples.Approve." } }
    });
    renderPage();

    await advanceToBaseTypeStep(user);
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText(/Reason for Creating This Role/), "Add QA delegate");
    await user.click(screen.getByRole("button", { name: "Create Role" }));

    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Create role$/ });
    expect(await within(sigDialog).findByText("Role permissions changed")).toBeTruthy();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "admin-pw");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and create role" }));

    expect(await screen.findByText("A Quality Assurance role cannot hold: Samples.Approve.")).toBeTruthy();
    expect(screen.queryByText("Role detail page")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Create Role" })).toBeTruthy();
  });

  it("forbidden-codes load failure is reported and the page still works", async () => {
    const user = userEvent.setup();
    vi.mocked(RoleService.getQaForbiddenCodes).mockRejectedValue(new Error("Network error"));
    renderPage();

    expect(await screen.findByText(/Could not load/i)).toBeTruthy();

    await advanceToBaseTypeStep(user);
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(permissionCheckbox("Documents.Approve").disabled).toBe(false);
  });

  it("shows a persistent error with retry when loading base role permissions fails, keeping ticks", async () => {
    const user = userEvent.setup();
    let analystAttempts = 0;
    vi.mocked(RoleService.getById).mockImplementation(async (id: number) => {
      if (id === 6) return qaDetail;
      analystAttempts += 1;
      if (analystAttempts === 1) throw new Error("down");
      return analystDetail;
    });
    renderPage();

    await advanceToBaseTypeStep(user);
    await waitFor(() => expect(RoleService.getAll).toHaveBeenCalled());
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(permissionCheckbox("Documents.Approve").checked).toBe(true));

    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("radio", { name: "Analyst" }));

    const alert = await screen.findByText(/Could not load the permissions for Analyst.*not changed/i);
    expect(alert).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(permissionCheckbox("Documents.Approve").checked).toBe(true);
    expect(screen.getByText(/Could not load the permissions for Analyst.*not changed/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(permissionCheckbox("Samples.Approve").checked).toBe(true));
    expect(permissionCheckbox("Documents.Approve").checked).toBe(false);
    expect(screen.queryByText(/not changed/i)).toBeNull();
  });

  it("resets the clone dropdown and shows retry when cloning fails, keeping ticks", async () => {
    const user = userEvent.setup();
    let analystAttempts = 0;
    vi.mocked(RoleService.getById).mockImplementation(async (id: number) => {
      if (id === 6) return qaDetail;
      analystAttempts += 1;
      if (analystAttempts === 1) throw new Error("down");
      return analystDetail;
    });
    renderPage();

    await advanceToBaseTypeStep(user);
    await waitFor(() => expect(RoleService.getAll).toHaveBeenCalled());
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(permissionCheckbox("Documents.Approve").checked).toBe(true));

    const cloneSelect = screen.getByRole("combobox", { name: "Role to clone" });
    await user.click(cloneSelect);
    await user.click(await screen.findByRole("option", { name: "Analyst" }));

    const alert = await screen.findByText(/Could not load the permissions to copy from Analyst.*not changed/i);
    expect(alert).toBeTruthy();
    expect(cloneSelect.textContent).toContain("Select a role to clone");
    expect(permissionCheckbox("Documents.Approve").checked).toBe(true);

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(permissionCheckbox("Documents.Approve").checked).toBe(false));
    expect(screen.queryByText(/not changed/i)).toBeNull();
  });

  it("ignores a late permissions response from an earlier base/clone choice", async () => {
    const user = userEvent.setup();
    let resolveSlow!: (d: RoleDetail) => void;
    const slow = new Promise<RoleDetail>((resolve) => { resolveSlow = resolve; });
    vi.mocked(RoleService.getById).mockImplementation((id: number) => {
      if (id === 4) return slow;
      return Promise.resolve({ ...qaDetail, permissionCodes: ["Audit.Review"] });
    });
    renderPage();

    await advanceToBaseTypeStep(user);
    await waitFor(() => expect(RoleService.getAll).toHaveBeenCalled());
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(permissionCheckbox("Audit.Review").checked).toBe(true));

    const cloneSelect = screen.getByRole("combobox", { name: "Role to clone" });
    await user.click(cloneSelect);
    await user.click(await screen.findByRole("option", { name: "Analyst" }));

    await user.click(cloneSelect);
    await user.click(await screen.findByRole("option", { name: "QA" }));
    await waitFor(() => expect(permissionCheckbox("Audit.Review").checked).toBe(true));

    resolveSlow(analystDetail);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(permissionCheckbox("Samples.Approve").checked).toBe(false);
    expect(permissionCheckbox("Audit.Review").checked).toBe(true);
  });

  it("guards navigation with DraftGuard when dirty and navigates freely when untouched or after save", async () => {
    const user = userEvent.setup();
    const mountDataRouter = () => {
      const router = createMemoryRouter([
        { path: "/roles/new", element: <CreateRolePage /> },
        { path: "/roles", element: <div>Roles list page</div> },
        { path: "/roles/:id", element: <div>Role detail page</div> }
      ], { initialEntries: ["/roles/new"] });
      return render(
        <PinnedLightTheme>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </PinnedLightTheme>
      );
    };

    const view = mountDataRouter();
    await user.click(await screen.findByRole("button", { name: "Back to Roles" }));
    expect(await screen.findByText("Roles list page")).toBeTruthy();
    view.unmount();

    mountDataRouter();
    const nameInput = await screen.findByLabelText(/Role Name/);
    await user.type(nameInput, "Temp Role");
    await user.click(screen.getByRole("button", { name: "Back to Roles" }));
    await screen.findByRole("alertdialog");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText(/Role Name/) as HTMLInputElement).value).toBe("Temp Role");

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText(/Reason for Creating This Role/), "Valid reason");
    await user.click(screen.getByRole("button", { name: "Create Role" }));
    const sigDialog1 = await screen.findByRole("dialog", { name: /^Electronic signature\s*Create role$/ });
    await user.type(within(sigDialog1).getByLabelText(/^Password/), "admin-pw");
    await user.click(within(sigDialog1).getByRole("button", { name: "Sign and create role" }));

    expect(await screen.findByText("Role detail page")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("disables matrix, Next, and Create while loading permissions, shows status text, and sends copied ticks after load", async () => {
    const user = userEvent.setup();
    let resolveAnalyst!: (d: RoleDetail) => void;
    const slowAnalyst = new Promise<RoleDetail>((resolve) => { resolveAnalyst = resolve; });
    vi.mocked(RoleService.getById).mockImplementation((id: number) =>
      id === 6 ? Promise.resolve(qaDetail) : slowAnalyst
    );
    renderPage();

    await advanceToBaseTypeStep(user);
    await waitFor(() => expect(RoleService.getAll).toHaveBeenCalled());
    await user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(permissionCheckbox("Documents.Approve").checked).toBe(true));

    // Trigger slow clone load.
    const cloneSelect = screen.getByRole("combobox", { name: "Role to clone" });
    await user.click(cloneSelect);
    await user.click(await screen.findByRole("option", { name: "Analyst" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Analyst");
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(false);
    expect(permissionCheckbox("Documents.Approve").disabled).toBe(true);

    // Clearing the choice ends loading immediately and leaves controls usable.
    await user.click(cloneSelect);
    await user.click(await screen.findByRole("option", { name: "Select a role to clone" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(false);
    expect(permissionCheckbox("Documents.Approve").disabled).toBe(false);

    // Start slow base-type load and verify Back/Next + matrix disabling.
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("radio", { name: "Analyst" }));
    expect((await screen.findByRole("status")).textContent).toContain("Analyst");
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);

    resolveAnalyst(analystDetail);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(false);

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(permissionCheckbox("Samples.Approve").checked).toBe(true);
    expect(permissionCheckbox("Documents.Approve").checked).toBe(false);

    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText(/Reason for Creating This Role/), "Copy analyst");
    await user.click(screen.getByRole("button", { name: "Create Role" }));
    const sigDialog2 = await screen.findByRole("dialog", { name: /^Electronic signature\s*Create role$/ });
    await user.type(within(sigDialog2).getByLabelText(/^Password/), "admin-pw");
    await user.click(within(sigDialog2).getByRole("button", { name: "Sign and create role" }));

    await waitFor(() => expect(RoleService.updatePermissions).toHaveBeenCalled());
    const [, sentCodes] = vi.mocked(RoleService.updatePermissions).mock.calls[0];
    expect(sentCodes).toEqual(["Samples.Approve"]);
  });
});
