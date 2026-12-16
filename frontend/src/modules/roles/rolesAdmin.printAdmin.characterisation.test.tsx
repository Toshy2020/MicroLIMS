import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { clearCachedLabs, startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CreateRolePage } from "./CreateRolePage";
import { RoleDetailPage } from "./RoleDetailPage";
import type { PermissionRecord, RoleDetail, RoleRecord, SodRules } from "./services/RoleService";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  clearCachedLabs();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const JSON_BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const PERMISSIONS: PermissionRecord[] = [
  { code: "Users.Manage", description: "Manage users and roles", isEnforced: true },
  { code: "Samples.Approve", description: "Approve sample results", isEnforced: true },
  { code: "Audit.View", description: "View audit trail", isEnforced: true },
  { code: "Samples.Receive", description: "Receive samples", isEnforced: false }
];

const SOD_RULES: SodRules = {
  administrationCodes: ["Users.Manage"],
  gxpExecutionAndApprovalCodes: ["Samples.Approve"]
};

const QA_FORBIDDEN = ["Samples.Approve", "Samples.Receive"];

const ROLES_LIST: RoleRecord[] = [
  { id: 1, name: "System Administrator", description: "Admin", type: "SystemAdministrator", isSystemRole: true, isActive: true },
  { id: 4, name: "Analyst", description: "Analyst", type: "Analyst", isSystemRole: true, isActive: true },
  { id: 6, name: "Quality Assurance", description: "QA", type: "Qa", isSystemRole: true, isActive: true },
  { id: 10, name: "Custom QC", description: "Custom role", type: "Analyst", isSystemRole: false, isActive: true }
];

const CUSTOM_ROLE_DETAIL: RoleDetail = {
  id: 10,
  version: 5,
  name: "Custom QC",
  description: "Custom role",
  type: "Analyst",
  isSystemRole: false,
  isActive: true,
  permissionCodes: ["Audit.View"],
  sodConflicts: []
};

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

const BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  Authorization: "Bearer h.e30=.s"
};

function LocationProbe() {
  const loc = useLocation();
  const state = loc.state as { message?: string } | null;
  return (
    <output data-testid="role-location">
      {`${loc.pathname}${state?.message ? `|${state.message}` : ""}`}
    </output>
  );
}

function useRefusalClock() {
  vi.useFakeTimers();
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

function setupRolesAdapter(options?: {
  roleDetail?: RoleDetail;
  meanings?: Record<string, string>;
  deferMeaning?: boolean;
  failSodRules?: boolean;
  deferWrites?: boolean;
}) {
  let roleDetail = options?.roleDetail ?? CUSTOM_ROLE_DETAIL;
  const meanings = options?.meanings ?? {
    RolePermissionsChanged: "I attest to changing this role's permissions.",
    RoleDeleted: "I attest to deleting this custom role."
  };
  const gets: CapturedRequest[] = [];
  const writes: CapturedRequest[] = [];
  const pendingMeanings: Array<(override?: Record<string, string>) => void> = [];
  const pendingWrites: Array<(status: number, body?: object) => void> = [];
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();

  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const headers = { ...config.headers.toJSON() } as Record<string, string>;
    const reply = (status: number, data: unknown): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    if (method === "get") {
      gets.push({ method, url, headers });
      if (url === "/roles") return reply(200, { data: ROLES_LIST });
      if (url === `/roles/${roleDetail.id}`) return reply(200, { data: roleDetail });
      if (url === "/roles/4") return reply(200, { data: { ...roleDetail, id: 4, name: "Analyst", type: "Analyst", isSystemRole: true, permissionCodes: ["Samples.Receive"] } });
      if (url === "/roles/6") return reply(200, { data: { ...roleDetail, id: 6, name: "Quality Assurance", type: "Qa", isSystemRole: true, permissionCodes: ["Audit.View", "Samples.Approve"] } });
      if (url === "/permissions") return reply(200, { data: PERMISSIONS });
      if (url === "/roles/sod-rules") {
        if (options?.failSodRules) {
          throw new AxiosError("SoD rules unavailable", undefined, config, undefined, reply(503, { message: "Unavailable" }));
        }
        return reply(200, { data: SOD_RULES });
      }
      if (url === "/roles/qa-forbidden-codes") return reply(200, { data: QA_FORBIDDEN });
      if (url === "/users") return reply(200, { data: [] });
      if (url === "/signature-meanings") {
        if (options?.deferMeaning) {
          return await new Promise<AxiosResponse>((resolve) => {
            pendingMeanings.push((override) => {
              resolve(reply(200, { data: override ?? meanings }));
            });
          });
        }
        return reply(200, { data: meanings });
      }
      throw new Error(`Unexpected GET ${url}`);
    }

    writes.push({
      method,
      url,
      headers,
      body: config.data ? JSON.parse(config.data as string) : undefined
    });

    if (options?.deferWrites) {
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pendingWrites.push((status, body = {}) => {
          const response = reply(status, body);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }

    return reply(200, { data: roleDetail });
  };

  signInForTest(1);
  localStorage.setItem("microlims_username", "admin.actor");
  localStorage.setItem("microlims_full_name", "Admin Actor");
  localStorage.setItem("microlims_role", "SystemAdministrator");

  return {
    user,
    gets,
    writes,
    pendingMeanings,
    pendingWrites,
    setRoleDetail: (next: RoleDetail) => {
      roleDetail = next;
    }
  };
}

describe("Row 53 — CreateRolePage two-step create, retry reuse, SoD & QA independence", () => {
  it("runs unsigned POST /roles then signed PUT /roles/{returnedId}/permissions, reuses returnedId when second write is refused, and navigates on success", async () => {
    useRefusalClock();
    const ctx = setupRolesAdapter({ deferWrites: true });

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/new"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/new" element={<CreateRolePage />} />
              <Route path="/roles/:id" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByRole("textbox", { name: /^Role Name/ });
    await ctx.user.type(screen.getByRole("textbox", { name: /^Role Name/ }), "QA Oversight");
    await ctx.user.type(screen.getByRole("textbox", { name: /^Description/ }), "Independent QA");
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    // Step 2: Choose Qa base type -> QA forbidden codes stripped/disabled in matrix
    await ctx.user.click(screen.getByRole("radio", { name: "Quality Assurance" }));
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findAllByText("Not available to a Quality Assurance role")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /Samples\.Approve/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("checkbox", { name: /Samples\.Receive/ })).toHaveProperty("disabled", true);

    await ctx.user.click(screen.getByRole("checkbox", { name: /Users\.Manage/ }));
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    // Step 4: Review & Reason
    const reasonField = await screen.findByRole("textbox", { name: /Reason for Creating This Role/ });
    await ctx.user.type(reasonField, "   ");
    expect(screen.getByRole("button", { name: "Create Role" })).toHaveProperty("disabled", true);
    await ctx.user.clear(reasonField);
    await ctx.user.type(reasonField, "  New QA role  ");
    await ctx.user.click(screen.getByRole("button", { name: "Create Role" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" }))
        .getByText(/New QA role/)
        .closest('[role="alert"]')
    ).toBeNull();

    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "bad-password"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    // First write: unsigned POST /roles
    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "post",
      url: "/roles",
      headers: JSON_BEARER_HEADERS,
      body: { name: "QA Oversight", description: "Independent QA", baseType: "Qa", reason: "New QA role" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    expect(screen.queryByTestId("role-location")).toBeNull();
    ctx.pendingWrites[0](200, { data: { ...CUSTOM_ROLE_DETAIL, id: 77, name: "QA Oversight", type: "Qa" } });

    // Second write: signed PUT /roles/77/permissions
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "put",
      url: "/roles/77/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Audit.View", "Users.Manage"],
        reason: "New QA role",
        password: "bad-password"
      }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    expect(screen.queryByTestId("role-location")).toBeNull();

    // Refuse second write (e.g., QA independence or invalid password)
    const refusalMsg = "Quality Assurance roles cannot hold administration permissions.";
    ctx.pendingWrites[1](400, { message: refusalMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(refusalMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(refusalMsg)).toBeTruthy();

    // Retry: must NOT call POST /roles again; reuses created id 77
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "valid-password"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(3));
    expect(ctx.writes[2]).toStrictEqual({
      method: "put",
      url: "/roles/77/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Audit.View", "Users.Manage"],
        reason: "New QA role",
        password: "valid-password"
      }
    });

    ctx.pendingWrites[2](200, { data: { ...CUSTOM_ROLE_DETAIL, id: 77 } });
    await waitFor(() => expect(screen.getByTestId("role-location").textContent).toBe("/roles/77"));
  });

  it("applies QA-independence restrictions to RdManager base type and posts baseType RdManager", async () => {
    const ctx = setupRolesAdapter({ deferWrites: true });

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/new"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/new" element={<CreateRolePage />} />
              <Route path="/roles/:id" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByRole("textbox", { name: /^Role Name/ });
    await ctx.user.type(screen.getByRole("textbox", { name: /^Role Name/ }), "R&D Oversight");
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    await ctx.user.click(screen.getByRole("radio", { name: "R&D Manager" }));
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findAllByText("Not available to a Quality Assurance role")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /Samples\.Approve/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("checkbox", { name: /Samples\.Receive/ })).toHaveProperty("disabled", true);

    await ctx.user.click(screen.getByRole("checkbox", { name: /Audit\.View/ }));
    await ctx.user.click(screen.getByRole("button", { name: "Next" }));

    await ctx.user.type(await screen.findByRole("textbox", { name: /Reason for Creating This Role/ }), "R&D governance role");
    await ctx.user.click(screen.getByRole("button", { name: "Create Role" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "post",
      url: "/roles",
      headers: JSON_BEARER_HEADERS,
      body: { name: "R&D Oversight", description: null, baseType: "RdManager", reason: "R&D governance role" }
    });
    ctx.pendingWrites[0](200, { data: { ...CUSTOM_ROLE_DETAIL, id: 78, name: "R&D Oversight", type: "RdManager" } });

    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "put",
      url: "/roles/78/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Audit.View"],
        reason: "R&D governance role",
        password: "admin-pw"
      }
    });
    ctx.pendingWrites[1](200, { data: { ...CUSTOM_ROLE_DETAIL, id: 78, type: "RdManager" } });
    await waitFor(() => expect(screen.getByTestId("role-location").textContent).toBe("/roles/78"));
  });
});

describe("Row 53 — RoleDetailPage rename (If-Match), partial save, SoD, own-role refusal, and signed delete", () => {
  it("blocks permission and delete signing after GET /signature-meanings resolves without RolePermissionsChanged or RoleDeleted", async () => {
    const missingPermCtx = setupRolesAdapter({ meanings: {}, deferMeaning: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByText("Permissions");
    await missingPermCtx.user.click(screen.getByRole("checkbox", { name: /Users\.Manage/ }));
    expect(screen.getByRole("checkbox", { name: /Samples\.Approve/ })).toHaveProperty("disabled", true);
    await missingPermCtx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "Grant admin");
    await missingPermCtx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => expect(missingPermCtx.pendingMeanings).toHaveLength(1));
    expect(missingPermCtx.gets.find((g) => g.url === "/signature-meanings")?.headers).toStrictEqual(BEARER_HEADERS);
    missingPermCtx.pendingMeanings[0]({});

    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent).toBe(
        "The recorded signature statement is unavailable. Close and reload before signing."
      );
    });
    await missingPermCtx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    ).toHaveProperty("disabled", true);
    expect(missingPermCtx.writes).toStrictEqual([]);

    cleanup();
    clearCachedLabs();
    startNewLabsSession();

    // Missing RoleDeleted meaning
    const missingDelCtx = setupRolesAdapter({
      meanings: { RolePermissionsChanged: "I attest to changing this role's permissions." },
      deferMeaning: true
    });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByRole("button", { name: "Delete Role" });
    await missingDelCtx.user.click(screen.getByRole("button", { name: "Delete Role" }));
    await missingDelCtx.user.type(
      within(await screen.findByRole("dialog", { name: "Delete Role" })).getByRole("textbox", { name: /Reason for Deletion/ }),
      "Delete obsolete role"
    );
    await missingDelCtx.user.click(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("button", { name: "Continue to Sign" })
    );

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => expect(missingDelCtx.pendingMeanings).toHaveLength(1));
    expect(missingDelCtx.gets.find((g) => g.url === "/signature-meanings")?.headers).toStrictEqual(BEARER_HEADERS);
    missingDelCtx.pendingMeanings[0]({ RolePermissionsChanged: "I attest to changing this role's permissions." });

    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent).toBe(
        "The recorded signature statement is unavailable. Close and reload before signing."
      );
    });
    await missingDelCtx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    ).toHaveProperty("disabled", true);
    expect(missingDelCtx.writes).toStrictEqual([]);
  });

  it("pins own-role refusal, inherited SoD warning, and server SoD refusal with exact request/bearer, pending state, password clear, and refusal persistence", async () => {
    useRefusalClock();
    const conflictedRole: RoleDetail = {
      ...CUSTOM_ROLE_DETAIL,
      permissionCodes: ["Users.Manage", "Samples.Approve"],
      sodConflicts: ["Users.Manage + Samples.Approve"]
    };
    const ctx = setupRolesAdapter({ roleDetail: conflictedRole, deferWrites: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(await screen.findByText(/Users\.Manage \+ Samples\.Approve/)).toBeTruthy();
    await ctx.user.click(screen.getByRole("checkbox", { name: /Audit\.View/ }));
    await ctx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "Update own role");
    await ctx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "put",
      url: "/roles/10/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Users.Manage", "Samples.Approve", "Audit.View"],
        reason: "Update own role",
        password: "admin-pw"
      }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);

    const ownRoleMsg = "You cannot change the permissions of your own role.";
    ctx.pendingWrites[0](400, { message: ownRoleMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(ownRoleMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(ownRoleMsg)).toBeTruthy();

    // Server SoD refusal when client sod-rules fails to load (RoleService.cs:229-231)
    cleanup();
    clearCachedLabs();
    startNewLabsSession();
    const sodCtx = setupRolesAdapter({ failSodRules: true, deferWrites: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByText(/Could not load the segregation-of-duties rules/);
    await sodCtx.user.click(screen.getByRole("checkbox", { name: /Users\.Manage/ }));
    await sodCtx.user.click(screen.getByRole("checkbox", { name: /Samples\.Approve/ }));
    await sodCtx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "Attempt SoD mix");
    await sodCtx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    await sodCtx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    await sodCtx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(sodCtx.writes).toHaveLength(1));
    expect(sodCtx.writes[0]).toStrictEqual({
      method: "put",
      url: "/roles/10/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Audit.View", "Users.Manage", "Samples.Approve"],
        reason: "Attempt SoD mix",
        password: "admin-pw"
      }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);

    const sodMsg = "A role cannot hold both administration and GxP execution or approval permissions.";
    sodCtx.pendingWrites[0](400, { message: sodMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(sodMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(sodMsg)).toBeTruthy();
  });

  it("GMP RISK (pinned): RoleDetailPage.tsx:238 omits qaForbiddenCodes on Qa/RdManager roles, allowing forbidden submission until server refuses (RoleService.cs:241-243)", async () => {
    useRefusalClock();
    const qaCustomRole: RoleDetail = {
      ...CUSTOM_ROLE_DETAIL,
      id: 11,
      name: "Custom QA Role",
      type: "Qa",
      permissionCodes: ["Audit.View"]
    };
    const ctx = setupRolesAdapter({ roleDetail: qaCustomRole, deferWrites: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/11"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByRole("heading", { name: "Custom QA Role" });
    // RoleDetailPage omits GET /roles/qa-forbidden-codes and leaves Samples.Approve enabled
    expect(ctx.gets.some((g) => g.url === "/roles/qa-forbidden-codes")).toBe(false);
    expect(screen.getByRole("checkbox", { name: /Samples\.Approve/ })).toHaveProperty("disabled", false);

    await ctx.user.click(screen.getByRole("checkbox", { name: /Samples\.Approve/ }));
    await ctx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "Grant QA approval");
    await ctx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "put",
      url: "/roles/11/permissions",
      headers: JSON_BEARER_HEADERS,
      body: {
        permissionCodes: ["Audit.View", "Samples.Approve"],
        reason: "Grant QA approval",
        password: "admin-pw"
      }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);

    const qaMsg = "Quality Assurance roles cannot hold laboratory execution or approval permissions.";
    ctx.pendingWrites[0](400, { message: qaMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(qaMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(qaMsg)).toBeTruthy();
  });

  it("combined detail edit saves permissions first then renames with quoted If-Match, and pins stale 409 rename after permissions succeeded", async () => {
    useRefusalClock();
    const ctx = setupRolesAdapter({ deferWrites: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const nameInput = await screen.findByRole("textbox", { name: /^Name/ });
    await ctx.user.clear(nameInput);
    await ctx.user.type(nameInput, "Custom QC Renamed");
    await ctx.user.click(screen.getByRole("checkbox", { name: /Users\.Manage/ }));
    await ctx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "  Rename and grant  ");
    await ctx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to changing this role's permissions.");
    });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    // 1st write: signed PUT /roles/10/permissions (no If-Match)
    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "put",
      url: "/roles/10/permissions",
      headers: JSON_BEARER_HEADERS,
      body: { permissionCodes: ["Audit.View", "Users.Manage"], reason: "Rename and grant", password: "admin-pw" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    ctx.pendingWrites[0](200, { data: { ...CUSTOM_ROLE_DETAIL, permissionCodes: ["Audit.View", "Users.Manage"] } });

    // 2nd write: PUT /roles/10 with quoted loaded If-Match: "5"
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "put",
      url: "/roles/10",
      headers: { ...JSON_BEARER_HEADERS, "If-Match": '"5"' },
      body: { name: "Custom QC Renamed", description: "Custom role", reason: "Rename and grant" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    expect(screen.getByRole("heading", { name: "Custom QC", hidden: true })).toBeTruthy();

    // Stale rename 409 after permissions succeeded stays in signature dialog, clears password, and persists past timer advance
    const staleMsg = "This record was changed by someone else. Reload it and make your change again.";
    ctx.pendingWrites[1](409, { message: staleMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(staleMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(staleMsg)).toBeTruthy();
  });

  it("rename-only skips SignatureDialog, omits If-Match when version absent, updates heading from refetch; delete checks meaning separation, pending, retries, and refusal persistence", async () => {
    useRefusalClock();
    const ctx = setupRolesAdapter({ roleDetail: { ...CUSTOM_ROLE_DETAIL, version: undefined }, deferWrites: true });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/roles/10"]}>
          <AuthProvider>
            <Routes>
              <Route path="/roles/:id" element={<RoleDetailPage />} />
              <Route path="/roles" element={<LocationProbe />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const nameInput = await screen.findByRole("textbox", { name: /^Name/ });
    await ctx.user.clear(nameInput);
    await ctx.user.type(nameInput, "Custom QC v2");
    await ctx.user.type(screen.getByRole("textbox", { name: /Reason for Change/ }), "Rename only");
    await ctx.user.click(screen.getByRole("button", { name: "Save Changes" }));

    // Rename-only does not open SignatureDialog and omits If-Match when version undefined
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "put",
      url: "/roles/10",
      headers: JSON_BEARER_HEADERS,
      body: { name: "Custom QC v2", description: "Custom role", reason: "Rename only" }
    });
    // Pending state while rename is in flight
    expect(screen.getByRole("button", { name: "Saving..." })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Discard Changes" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("heading", { name: "Custom QC" })).toBeTruthy();

    ctx.setRoleDetail({ ...CUSTOM_ROLE_DETAIL, version: undefined, name: "Custom QC v2" });
    ctx.pendingWrites[0](200, { data: { ...CUSTOM_ROLE_DETAIL, name: "Custom QC v2" } });
    expect(await screen.findByText("Role saved.")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Custom QC v2" })).toBeTruthy();

    // Delete flow: blank reason disabled -> signature dialog -> statement vs context -> password refusal -> non-password refusal -> retry succeeds
    await ctx.user.click(screen.getByRole("button", { name: "Delete Role" }));
    await screen.findByRole("dialog", { name: "Delete Role" });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("textbox", { name: /Reason for Deletion/ }),
      "   "
    );
    expect(within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("button", { name: "Continue to Sign" })).toHaveProperty(
      "disabled",
      true
    );
    await ctx.user.clear(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("textbox", { name: /Reason for Deletion/ })
    );
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("textbox", { name: /Reason for Deletion/ }),
      "  Obsolete role  "
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("button", { name: "Continue to Sign" })
    );

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(
        within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent
      ).toBe("I attest to deleting this custom role.");
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" }))
        .getByText(/Obsolete role/)
        .closest('[role="alert"]')
    ).toBeNull();

    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "wrong-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "delete",
      url: "/roles/10",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Obsolete role", password: "wrong-pw" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    expect(screen.queryByTestId("role-location")).toBeNull();

    // Password refusal stays inside SignatureDialog, clears password, persists past timer advance
    const badPwMsg = "Password verification failed. The signature was not applied.";
    ctx.pendingWrites[1](403, { message: badPwMsg });
    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(badPwMsg);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(badPwMsg)).toBeTruthy();

    // Non-password refusal closes dialogs and displays error on page past timer advance
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "right-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(3));
    expect(ctx.writes[2]).toStrictEqual({
      method: "delete",
      url: "/roles/10",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Obsolete role", password: "right-pw" }
    });
    const inUseMsg = "Role 'Custom QC v2' is currently assigned to 2 user(s) and cannot be deleted.";
    ctx.pendingWrites[2](400, { message: inUseMsg });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(inUseMsg)).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByText(inUseMsg)).toBeTruthy();

    // Retry delete -> exact DELETE request + bearer -> 200 navigates to /roles
    await ctx.user.click(screen.getByRole("button", { name: "Delete Role" }));
    await screen.findByRole("dialog", { name: "Delete Role" });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("textbox", { name: /Reason for Deletion/ }),
      "Reassigned users"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Delete Role" })).getByRole("button", { name: "Continue to Sign" })
    );
    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "right-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(4));
    expect(ctx.writes[3]).toStrictEqual({
      method: "delete",
      url: "/roles/10",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Reassigned users", password: "right-pw" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    ctx.pendingWrites[3](200, { data: {} });
    await waitFor(() => expect(screen.getByTestId("role-location").textContent).toBe('/roles|Role "Custom QC v2" deleted.'));
  });
});
