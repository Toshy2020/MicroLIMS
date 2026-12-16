import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { clearCachedLabs, startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import type { RoleRecord } from "../roles/services/RoleService";
import { UserService, type UserRecord, type UserSession } from "./services/UserService";
import { UsersPage } from "./UsersPage";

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

const ROLES: RoleRecord[] = [
  { id: 1, name: "System Administrator", description: "Admin", type: "SystemAdministrator", isSystemRole: true, isActive: true },
  { id: 3, name: "Reviewer", description: "Reviews results", type: "Reviewer", isSystemRole: true, isActive: true },
  { id: 4, name: "Analyst", description: "Runs tests", type: "Analyst", isSystemRole: true, isActive: true }
];

const ADMIN_USER: UserRecord = {
  id: 1,
  version: 2,
  fullName: "Admin Actor",
  username: "admin.actor",
  email: "admin@example.com",
  jobTitle: "IT Lead",
  roleId: 1,
  role: { id: 1, name: "System Administrator", type: "SystemAdministrator" },
  isActive: true,
  isLocked: false,
  lockedUntil: null,
  mustChangePassword: false,
  createdAt: "2026-01-01T00:00:00Z",
  lastLoginAt: "2026-11-01T10:00:00Z",
  passwordChangedAt: "2026-10-01T00:00:00Z",
  mfaState: "Enrolled",
  signInMethod: "Local"
};

const TARGET_USER: UserRecord = {
  id: 2,
  version: 7,
  fullName: "Jane Analyst",
  username: "janalyst",
  email: "jane@example.com",
  jobTitle: "Microbiologist",
  roleId: 4,
  role: { id: 4, name: "Analyst", type: "Analyst" },
  isActive: true,
  isLocked: true,
  lockedUntil: "2026-12-31T00:00:00Z",
  mustChangePassword: false,
  createdAt: "2026-02-01T00:00:00Z",
  lastLoginAt: null,
  passwordChangedAt: null,
  mfaState: "Enrolled",
  signInMethod: "Local"
};

const BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  Authorization: "Bearer h.e30=.s"
};

const JSON_BEARER_HEADERS = {
  ...BEARER_HEADERS,
  "Content-Type": "application/json"
};

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  params?: unknown;
  body?: unknown;
}

function mountUsersPage(options?: {
  activeUsers?: UserRecord[];
  inactiveUsers?: UserRecord[];
  meanings?: Record<string, string>;
  deferMeaning?: boolean;
  sessions?: UserSession[];
  deferWrites?: boolean;
}) {
  let activeUsers = options?.activeUsers ?? [ADMIN_USER, TARGET_USER];
  const inactiveUsers = options?.inactiveUsers ?? [];
  const meanings = options?.meanings ?? { UserRoleChanged: "I confirm the change of this user's role." };
  let sessions = options?.sessions ?? [
    {
      id: 91,
      createdAt: "2026-11-01T08:00:00Z",
      createdIp: "10.0.0.5",
      userAgent: "Chrome/120",
      lastUsedAt: "2026-11-01T09:00:00Z",
      expiresAt: "2026-11-08T08:00:00Z",
      mfaVerified: true
    }
  ];

  const gets: CapturedRequest[] = [];
  const writes: CapturedRequest[] = [];
  const pendingMeanings: Array<(data?: Record<string, string>) => void> = [];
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
      gets.push({ method, url, headers, params: config.params });
      if (url === "/users") {
        const statusParam = (config.params as { status?: string } | undefined)?.status;
        return reply(200, { data: statusParam === "inactive" ? inactiveUsers : activeUsers });
      }
      if (url === "/roles") return reply(200, { data: ROLES });
      if (url === "/signature-meanings") {
        if (options?.deferMeaning) {
          return await new Promise<AxiosResponse>((resolve) => {
            pendingMeanings.push((overrideMeanings) => {
              resolve(reply(200, { data: overrideMeanings ?? meanings }));
            });
          });
        }
        return reply(200, { data: meanings });
      }
      if (url === "/admin/users/2/sessions") return reply(200, { data: sessions });
      if (url === "/admin/users/2/trusted-devices") return reply(200, { data: [] });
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

    return reply(200, { data: {} });
  };

  signInForTest(1);
  localStorage.setItem("microlims_username", "admin.actor");
  localStorage.setItem("microlims_full_name", "Admin Actor");
  localStorage.setItem("microlims_role", "SystemAdministrator");

  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <UsersPage />
          <Toaster />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return {
    user,
    gets,
    writes,
    pendingMeanings,
    pendingWrites,
    setActiveUsers: (next: UserRecord[]) => {
      activeUsers = next;
    },
    setSessions: (next: UserSession[]) => {
      sessions = next;
    }
  };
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

describe("Row 51 — Change user role (PUT /users/{id}/role)", () => {
  it("disables own-role change with zero writes, loads real GET /signature-meanings, defers signed write, and updates from server state", async () => {
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    // Own row change role button is disabled and sends zero writes
    const ownDisabledBtn = screen.getByRole("button", { name: "System Administrators cannot change their own role" });
    expect(ownDisabledBtn).toHaveProperty("disabled", true);
    expect(ctx.writes).toStrictEqual([]);

    // Open Change Role for target user (id: 2)
    await ctx.user.click(screen.getByRole("button", { name: "Change Role" }));
    const roleDialog = within(await screen.findByRole("dialog", { name: /Change Role/ }));

    // Select Reviewer role first so disabled state isolates whitespace-only reason check
    await ctx.user.click(roleDialog.getByRole("combobox", { name: "New Role" }));
    await ctx.user.click(await screen.findByRole("option", { name: "Reviewer" }));

    // Whitespace-only reason keeps submit disabled; real reason enables it
    const reasonField = roleDialog.getByRole("textbox", { name: /Reason for Change/ });
    await ctx.user.type(reasonField, "   ");
    expect(roleDialog.getByRole("button", { name: "Change Role" })).toHaveProperty("disabled", true);

    await ctx.user.clear(reasonField);
    await ctx.user.type(reasonField, "  Promoted to QC reviewer  ");
    expect(roleDialog.getByRole("button", { name: "Change Role" })).toHaveProperty("disabled", false);
    await ctx.user.click(roleDialog.getByRole("button", { name: "Change Role" }));

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      const meaningReq = ctx.gets.find((g) => g.url === "/signature-meanings");
      expect(meaningReq).toBeDefined();
      expect(meaningReq?.headers).toStrictEqual(BEARER_HEADERS);
    });
    // Server statement in alert, separate from localized action context
    await waitFor(() => {
      const sig = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
      expect(sig.getByRole("alert").textContent).toBe("I confirm the change of this user's role.");
    });
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" }))
        .getByText(/Promoted to QC reviewer/)
        .closest('[role="alert"]')
    ).toBeNull();

    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-sign-pw"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes).toStrictEqual([
      {
        method: "put",
        url: "/users/2/role",
        headers: JSON_BEARER_HEADERS,
        body: {
          roleId: 3,
          reason: "Promoted to QC reviewer",
          password: "admin-sign-pw"
        }
      }
    ]);

    // Pending state: Sign disabled, dialog open, old role still rendered
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: /Signing/ })
    ).toHaveProperty("disabled", true);
    const targetRow = screen.getByText("Jane Analyst").closest("tr") as HTMLElement;
    expect(within(targetRow).getByText("Analyst")).toBeTruthy();

    // Resolve with server state and verify updated role appears from refetch
    ctx.setActiveUsers([
      ADMIN_USER,
      { ...TARGET_USER, roleId: 3, role: { id: 3, name: "Reviewer", type: "Reviewer" } }
    ]);
    ctx.pendingWrites[0](200, { data: {} });

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Change Role/ })).toBeNull());
    await waitFor(() => {
      const updatedRow = screen.getByText("Jane Analyst").closest("tr") as HTMLElement;
      expect(within(updatedRow).getByText("Reviewer")).toBeTruthy();
    });
  });

  it("blocks role signature after GET /signature-meanings resolves without UserRoleChanged, and on server refusal keeps message visible and clears password", async () => {
    useRefusalClock();
    // First: await GET /signature-meanings resolving without UserRoleChanged before asserting blocked Sign
    const missingCtx = mountUsersPage({ meanings: {}, deferMeaning: true });
    await screen.findByText("Jane Analyst");
    await missingCtx.user.click(screen.getByRole("button", { name: "Change Role" }));
    await missingCtx.user.type(
      within(await screen.findByRole("dialog", { name: /Change Role/ })).getByRole("textbox", { name: /Reason for Change/ }),
      "Valid reason"
    );
    await missingCtx.user.click(
      within(screen.getByRole("dialog", { name: /Change Role/ })).getByRole("button", { name: "Change Role" })
    );

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => expect(missingCtx.pendingMeanings).toHaveLength(1));
    expect(missingCtx.gets.find((g) => g.url === "/signature-meanings")?.headers).toStrictEqual(BEARER_HEADERS);
    missingCtx.pendingMeanings[0]({});

    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent).toBe(
        "The recorded signature statement is unavailable. Close and reload before signing."
      );
    });
    await missingCtx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "admin-sign-pw"
    );
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    ).toHaveProperty("disabled", true);
    expect(missingCtx.writes).toStrictEqual([]);

    cleanup();
    clearCachedLabs();
    startNewLabsSession();

    // Second: server refusal keeps text visible past dismissal, clears password, keeps reason on cancel
    const refusalText = "System Administrators cannot modify their own role.";
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");
    await ctx.user.click(screen.getByRole("button", { name: "Change Role" }));
    await ctx.user.type(
      within(await screen.findByRole("dialog", { name: /Change Role/ })).getByRole("textbox", { name: /Reason for Change/ }),
      "Keep role reason"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Change Role/ })).getByRole("button", { name: "Change Role" })
    );

    await screen.findByRole("dialog", { name: "Electronic Signature" });
    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("alert").textContent).toBe(
        "I confirm the change of this user's role."
      );
    });
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/),
      "wrong-or-refused"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Sign" })
    );

    await waitFor(() => expect(ctx.pendingWrites).toHaveLength(1));
    ctx.pendingWrites[0](403, { message: refusalText });

    await within(screen.getByRole("dialog", { name: "Electronic Signature" })).findByText(refusalText);
    expect(
      (within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByLabelText(/^Password/) as HTMLInputElement).value
    ).toBe("");
    await advancePastDismissal();
    expect(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByText(refusalText)
    ).toBeTruthy();

    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Electronic Signature" })).getByRole("button", { name: "Cancel" })
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
    expect(
      (
        within(screen.getByRole("dialog", { name: /Change Role/ })).getByRole("textbox", {
          name: /Reason for Change/
        }) as HTMLInputElement
      ).value
    ).toBe("Keep role reason");
  });
});

describe("Row 52 — User administration actions, If-Match, reasons, and autoComplete", () => {
  it("creates user with autoComplete=new-password, rejects blank reason, keeps inputs on refusal, and refetches table on retry", async () => {
    useRefusalClock();
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).getAttribute("autocomplete")).toBe("new-password");

    await ctx.user.type(screen.getByLabelText(/^Full Name/), "New Tester");
    await ctx.user.type(screen.getByLabelText(/^Username/), "newtester");
    await ctx.user.type(screen.getByLabelText(/^Password/), "CreatePass1!");
    await ctx.user.type(screen.getByLabelText(/^Email/), "new@example.com");
    await ctx.user.type(screen.getByLabelText(/^Job Title/), "QC Chemist");
    await ctx.user.click(screen.getAllByRole("combobox")[0]);
    await ctx.user.click(await screen.findByRole("option", { name: "Analyst" }));

    // Blank/whitespace reason blocks POST /users
    await ctx.user.type(screen.getByLabelText(/^Reason/), "   ");
    await ctx.user.click(screen.getByRole("button", { name: "Create User" }));
    expect(await screen.findByText("Full Name, Username, Password, Role, and a Reason are required.")).toBeTruthy();
    expect(ctx.writes).toStrictEqual([]);

    await ctx.user.clear(screen.getByLabelText(/^Reason/));
    await ctx.user.type(screen.getByLabelText(/^Reason/), "  Onboarding hire  ");
    await ctx.user.click(screen.getByRole("button", { name: "Create User" }));

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    const expectedCreatePayload = {
      method: "post",
      url: "/users",
      headers: JSON_BEARER_HEADERS,
      body: {
        fullName: "New Tester",
        username: "newtester",
        password: "CreatePass1!",
        roleId: 4,
        email: "new@example.com",
        jobTitle: "QC Chemist",
        reason: "Onboarding hire",
        signInMethod: "Local",
        directoryUsername: null,
        isEmergencyAccount: false
      }
    };
    expect(ctx.writes[0]).toStrictEqual(expectedCreatePayload);

    // Pending state: inputs remain filled and user is not in the table yet
    expect((screen.getByLabelText(/^Username/) as HTMLInputElement).value).toBe("newtester");
    expect(within(screen.getByRole("table")).queryByText("New Tester")).toBeNull();

    // Server refusal -> inputs stay populated even after toast dismissal
    ctx.pendingWrites[0](409, { message: "Username already exists." });
    expect(await screen.findByText("Username already exists.")).toBeTruthy();
    await advancePastDismissal();
    expect((screen.getByLabelText(/^Full Name/) as HTMLInputElement).value).toBe("New Tester");
    expect((screen.getByLabelText(/^Username/) as HTMLInputElement).value).toBe("newtester");
    expect((screen.getByLabelText(/^Reason/) as HTMLInputElement).value).toBe("  Onboarding hire  ");
    expect(within(screen.getByRole("table")).queryByText("New Tester")).toBeNull();

    // Retry sends exact POST /users + bearer; refetch adds row to table
    await ctx.user.click(screen.getByRole("button", { name: "Create User" }));
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual(expectedCreatePayload);

    ctx.setActiveUsers([
      ADMIN_USER,
      TARGET_USER,
      {
        ...TARGET_USER,
        id: 99,
        version: 1,
        fullName: "New Tester",
        username: "newtester",
        email: "new@example.com",
        jobTitle: "QC Chemist",
        isLocked: false
      }
    ]);
    ctx.pendingWrites[1](200, { data: { id: 99 } });

    await waitFor(() => expect((screen.getByLabelText(/^Username/) as HTMLInputElement).value).toBe(""));
    expect(await within(screen.getByRole("table")).findByText("New Tester")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("@newtester")).toBeTruthy();
  });

  it("edits profile (and email) with quoted If-Match when version loaded, omits If-Match when absent, enforces 500/501 boundary on server, and has no UI caller for /email", async () => {
    useRefusalClock();
    const noVersionTarget: UserRecord = { ...TARGET_USER, id: 3, version: undefined, fullName: "No Version User", username: "noversion", email: "nover@example.com" };
    const ctx = mountUsersPage({ activeUsers: [ADMIN_USER, TARGET_USER, noVersionTarget], deferWrites: true });
    await screen.findByText("Jane Analyst");

    expect(typeof UserService.updateEmail).toBe("function");

    // Row 2 has version: 7 -> sends quoted If-Match: "7"
    await ctx.user.click(screen.getAllByRole("button", { name: "Edit Profile" })[1]);
    await screen.findByRole("dialog", { name: /Edit Profile/ });

    await ctx.user.clear(within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /^Email/ }));
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /^Email/ }),
      "jane.updated@example.com"
    );

    // Blank reason keeps button disabled
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ }),
      "   "
    );
    expect(within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("button", { name: "Save Profile" })).toHaveProperty(
      "disabled",
      true
    );

    // 500-char reason succeeds through client
    const reason500 = "r".repeat(500);
    await ctx.user.clear(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ })
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ })
    );
    await ctx.user.paste(reason500);
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("button", { name: "Save Profile" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "put",
      url: "/users/2",
      headers: { ...JSON_BEARER_HEADERS, "If-Match": '"7"' },
      body: {
        fullName: "Jane Analyst",
        username: "janalyst",
        email: "jane.updated@example.com",
        jobTitle: "Microbiologist",
        reason: reason500,
        signInMethod: "Local",
        directoryUsername: null,
        isEmergencyAccount: false
      }
    });
    // Pending state: dialog stays open and table still shows old email
    expect(screen.getByRole("dialog", { name: /Edit Profile/ })).toBeTruthy();
    expect(within(screen.getByRole("table", { hidden: true })).getByText("jane@example.com")).toBeTruthy();

    ctx.setActiveUsers([ADMIN_USER, { ...TARGET_USER, email: "jane.updated@example.com" }, noVersionTarget]);
    ctx.pendingWrites[0](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Edit Profile/ })).toBeNull());
    expect(await within(screen.getByRole("table")).findByText("jane.updated@example.com")).toBeTruthy();

    // Row 3 has version: undefined -> omits If-Match; 501-char reason hits server AdminActionReason.Require refusal
    await ctx.user.click(screen.getAllByRole("button", { name: "Edit Profile" })[2]);
    await screen.findByRole("dialog", { name: /Edit Profile/ });
    const reason501 = "r".repeat(501);
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ })
    );
    await ctx.user.paste(reason501);
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("button", { name: "Save Profile" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "put",
      url: "/users/3",
      headers: JSON_BEARER_HEADERS,
      body: {
        fullName: "No Version User",
        username: "noversion",
        email: "nover@example.com",
        jobTitle: "Microbiologist",
        reason: reason501,
        signInMethod: "Local",
        directoryUsername: null,
        isEmergencyAccount: false
      }
    });
    expect(ctx.writes[1].headers["If-Match"]).toBeUndefined();
    // Pending state: dialog stays open
    expect(screen.getByRole("dialog", { name: /Edit Profile/ })).toBeTruthy();

    ctx.pendingWrites[1](400, { message: "The reason must be 500 characters or fewer." });
    expect(await screen.findByText("The reason must be 500 characters or fewer.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: /Edit Profile/ })).toBeTruthy();
    expect(
      (
        within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", {
          name: /Reason for Change/
        }) as HTMLInputElement
      ).value
    ).toBe(reason501);

    // Retry with valid reason & email update -> exact PUT /users/3 + bearer, no If-Match, refetched table
    await ctx.user.clear(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /^Email/ })
    );
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /^Email/ }),
      "nover.fixed@example.com"
    );
    await ctx.user.clear(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ })
    );
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("textbox", { name: /Reason for Change/ }),
      "  Trimmed valid edit  "
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: /Edit Profile/ })).getByRole("button", { name: "Save Profile" })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(3));
    expect(ctx.writes[2]).toStrictEqual({
      method: "put",
      url: "/users/3",
      headers: JSON_BEARER_HEADERS,
      body: {
        fullName: "No Version User",
        username: "noversion",
        email: "nover.fixed@example.com",
        jobTitle: "Microbiologist",
        reason: "Trimmed valid edit",
        signInMethod: "Local",
        directoryUsername: null,
        isEmergencyAccount: false
      }
    });
    ctx.setActiveUsers([
      ADMIN_USER,
      { ...TARGET_USER, email: "jane.updated@example.com" },
      { ...noVersionTarget, email: "nover.fixed@example.com" }
    ]);
    ctx.pendingWrites[2](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Edit Profile/ })).toBeNull());
    expect(await within(screen.getByRole("table")).findByText("nover.fixed@example.com")).toBeTruthy();
  });

  it("executes unlock, email reset, force password change, and status disable with blank-reason blocks, pending state, refusal persistence, retry bearer, and refetched table state", async () => {
    useRefusalClock();
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    // Own disable button disabled
    expect(screen.getByRole("button", { name: "System Administrators cannot disable their own account" })).toHaveProperty("disabled", true);

    // 1. Unlock account -> PUT /users/2/unlock
    await ctx.user.click(screen.getByRole("button", { name: "Unlock Account" }));
    await screen.findByRole("dialog", { name: "Unlock User Account" });
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("textbox"), "   ");
    expect(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("button", { name: "Unlock Account" })).toHaveProperty(
      "disabled",
      true
    );
    await ctx.user.clear(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("textbox"));
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("textbox"), "  Verified identity  ");
    await ctx.user.click(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("button", { name: "Unlock Account" }));
    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    const expectedUnlock = {
      method: "put",
      url: "/users/2/unlock",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Verified identity" }
    };
    expect(ctx.writes[0]).toStrictEqual(expectedUnlock);
    expect(screen.getByRole("dialog", { name: "Unlock User Account" })).toBeTruthy();
    expect(within(screen.getByRole("table", { hidden: true })).getByText("Account Locked")).toBeTruthy();

    ctx.pendingWrites[0](409, { message: "Unlock refused temporarily." });
    expect(await screen.findByText("Unlock refused temporarily.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: "Unlock User Account" })).toBeTruthy();
    expect(
      (within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  Verified identity  ");

    await ctx.user.click(within(screen.getByRole("dialog", { name: "Unlock User Account" })).getByRole("button", { name: "Unlock Account" }));
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual(expectedUnlock);
    const unlockedTarget = { ...TARGET_USER, isLocked: false, lockedUntil: null };
    ctx.setActiveUsers([ADMIN_USER, unlockedTarget]);
    ctx.pendingWrites[1](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(within(screen.getByRole("table")).queryByText("Account Locked")).toBeNull());

    // 2. Email password reset -> POST /users/2/password-reset
    await ctx.user.click(screen.getAllByRole("button", { name: "Reset Password via Email" })[1]);
    await screen.findByRole("dialog", { name: "Initiate Email Password Reset" });
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("textbox"), "   ");
    expect(
      within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("button", { name: "Send Reset Link" })
    ).toHaveProperty("disabled", true);
    await ctx.user.clear(within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("textbox"));
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("textbox"),
      "  Forgot password  "
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("button", { name: "Send Reset Link" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(3));
    const expectedEmailReset = {
      method: "post",
      url: "/users/2/password-reset",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Forgot password" }
    };
    expect(ctx.writes[2]).toStrictEqual(expectedEmailReset);
    expect(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).toBeTruthy();

    ctx.pendingWrites[2](500, { message: "Mail gateway offline." });
    expect(await screen.findByText("Mail gateway offline.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).toBeTruthy();
    expect(
      (within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  Forgot password  ");

    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Initiate Email Password Reset" })).getByRole("button", { name: "Send Reset Link" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(4));
    expect(ctx.writes[3]).toStrictEqual(expectedEmailReset);
    const getsBeforeResetSuccess = ctx.gets.length;
    ctx.pendingWrites[3](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(ctx.gets.slice(getsBeforeResetSuccess).some((g) => g.url === "/users")).toBe(true));

    // 3. Force password change -> PUT /users/2/force-password-change
    await ctx.user.click(screen.getAllByRole("button", { name: "Force Password Change at Next Login" })[1]);
    await screen.findByRole("dialog", { name: "Force Password Change" });
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("textbox"), "   ");
    expect(
      within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("button", { name: "Force Password Change" })
    ).toHaveProperty("disabled", true);
    await ctx.user.clear(within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("textbox"));
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("textbox"), "  Policy rotation  ");
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("button", { name: "Force Password Change" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(5));
    const expectedForceChange = {
      method: "put",
      url: "/users/2/force-password-change",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Policy rotation" }
    };
    expect(ctx.writes[4]).toStrictEqual(expectedForceChange);
    expect(screen.getByRole("dialog", { name: "Force Password Change" })).toBeTruthy();
    expect(within(screen.getByRole("table", { hidden: true })).queryByText("Must Change Password")).toBeNull();

    ctx.pendingWrites[4](403, { message: "Cannot force change on this account." });
    expect(await screen.findByText("Cannot force change on this account.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: "Force Password Change" })).toBeTruthy();
    expect(
      (within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  Policy rotation  ");

    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Force Password Change" })).getByRole("button", { name: "Force Password Change" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(6));
    expect(ctx.writes[5]).toStrictEqual(expectedForceChange);
    ctx.setActiveUsers([ADMIN_USER, { ...unlockedTarget, mustChangePassword: true }]);
    ctx.pendingWrites[5](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await within(screen.getByRole("table")).findByText("Must Change Password")).toBeTruthy();

    // 4. Disable account -> PUT /users/2/status
    await ctx.user.click(screen.getByRole("button", { name: "Disable Account" }));
    await screen.findByRole("dialog", { name: "Disable User Account" });
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("textbox"), "   ");
    expect(
      within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("button", { name: "Disable Account" })
    ).toHaveProperty("disabled", true);
    await ctx.user.clear(within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("textbox"));
    await ctx.user.type(within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("textbox"), "  User resigned  ");
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("button", { name: "Disable Account" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(7));
    const expectedDisable = {
      method: "put",
      url: "/users/2/status",
      headers: JSON_BEARER_HEADERS,
      body: { isActive: false, reason: "User resigned" }
    };
    expect(ctx.writes[6]).toStrictEqual(expectedDisable);
    expect(screen.getByRole("dialog", { name: "Disable User Account" })).toBeTruthy();
    expect(within(screen.getByRole("table", { hidden: true })).getByText("Jane Analyst")).toBeTruthy();

    ctx.pendingWrites[6](409, { message: "Cannot disable user with active tasks." });
    expect(await screen.findByText("Cannot disable user with active tasks.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: "Disable User Account" })).toBeTruthy();
    expect(
      (within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  User resigned  ");

    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Disable User Account" })).getByRole("button", { name: "Disable Account" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(8));
    expect(ctx.writes[7]).toStrictEqual(expectedDisable);
    ctx.setActiveUsers([ADMIN_USER]);
    ctx.pendingWrites[7](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(within(screen.getByRole("table")).queryByText("Jane Analyst")).toBeNull());
  });

  it("GMP RISK (pinned): UsersPage.tsx:299, 304, 796 allows whitespace reason submission to POST /users/{id}/admin-password-recovery (server rejects at AdminPasswordRecoveryService.cs:65)", async () => {
    useRefusalClock();
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    await ctx.user.click(screen.getByRole("button", { name: "Admin-Assisted Password Recovery" }));
    await screen.findByRole("dialog", { name: "Administrator-Assisted Password Recovery" });

    // Empty string keeps Generate disabled, but whitespace enables it
    expect(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("button", {
        name: "Generate Recovery Code"
      })
    ).toHaveProperty("disabled", true);
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("textbox"),
      "   "
    );
    expect(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("button", {
        name: "Generate Recovery Code"
      })
    ).toHaveProperty("disabled", false);
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("button", {
        name: "Generate Recovery Code"
      })
    );

    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    expect(ctx.writes[0]).toStrictEqual({
      method: "post",
      url: "/users/2/admin-password-recovery",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "   " }
    });
    expect(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).toBeTruthy();

    ctx.pendingWrites[0](400, { message: "A reason is required for administrator-assisted password recovery." });
    expect(await screen.findByText("A reason is required for administrator-assisted password recovery.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).toBeTruthy();
    expect(
      (
        within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("textbox") as HTMLInputElement
      ).value
    ).toBe("   ");

    // Retry with valid reason -> exact request + bearer, pending state, then code revealed
    await ctx.user.clear(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("textbox")
    );
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("textbox"),
      "User locked out"
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("button", {
        name: "Generate Recovery Code"
      })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual({
      method: "post",
      url: "/users/2/admin-password-recovery",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "User locked out" }
    });
    expect(screen.queryByRole("button", { name: "Close & Done" })).toBeNull();

    ctx.pendingWrites[1](200, { data: { recoveryCode: "REC-CODE-REDACTED-CHECK", expiresAt: "2026-11-01T12:15:00Z" } });
    expect(
      await within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).findByText(
        "REC-CODE-REDACTED-CHECK"
      )
    ).toBeTruthy();
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Administrator-Assisted Password Recovery" })).getByRole("button", {
        name: "Close & Done"
      })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("GMP RISK (pinned): UsersPage.tsx:298-310, 792-799 has no in-flight guard on Generate Recovery Code so double click sends two POST /users/{id}/admin-password-recovery writes", async () => {
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    await ctx.user.click(screen.getByRole("button", { name: "Admin-Assisted Password Recovery" }));
    const recoveryDialog = within(
      await screen.findByRole("dialog", { name: "Administrator-Assisted Password Recovery" })
    );
    await ctx.user.type(recoveryDialog.getByRole("textbox"), "User locked out");

    const generateBtn = recoveryDialog.getByRole("button", { name: "Generate Recovery Code" });
    await ctx.user.click(generateBtn);
    await waitFor(() => expect(ctx.writes).toHaveLength(1));

    // Pending state bug: Generate stays enabled while request is in flight and second click fires another write
    expect(generateBtn).toHaveProperty("disabled", false);
    await ctx.user.click(generateBtn);
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes).toStrictEqual([
      {
        method: "post",
        url: "/users/2/admin-password-recovery",
        headers: JSON_BEARER_HEADERS,
        body: { reason: "User locked out" }
      },
      {
        method: "post",
        url: "/users/2/admin-password-recovery",
        headers: JSON_BEARER_HEADERS,
        body: { reason: "User locked out" }
      }
    ]);

    ctx.pendingWrites[0](200, { data: { recoveryCode: "REC-CODE-FIRST-CHECK", expiresAt: "2026-11-01T12:15:00Z" } });
    expect(await recoveryDialog.findByText("REC-CODE-FIRST-CHECK")).toBeTruthy();

    ctx.pendingWrites[1](200, { data: { recoveryCode: "REC-CODE-SECOND-CHECK", expiresAt: "2026-11-01T12:15:00Z" } });
    expect(await recoveryDialog.findByText("REC-CODE-SECOND-CHECK")).toBeTruthy();

    await ctx.user.click(recoveryDialog.getByRole("button", { name: "Close & Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("revokes user sessions and resets second factor with disabled/pending state, refusal persistence, exact retry bearer, and refetched state", async () => {
    useRefusalClock();
    const ctx = mountUsersPage({ deferWrites: true });
    await screen.findByText("Jane Analyst");

    // 1. Revoke sessions -> POST /admin/users/2/sessions/revoke
    await ctx.user.click(screen.getAllByRole("button", { name: "Sessions" })[1]);
    await within(await screen.findByRole("dialog", { name: "Sessions: janalyst" })).findByText("10.0.0.5");

    await ctx.user.type(within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("textbox"), "   ");
    expect(
      within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("button", { name: "Revoke all sessions" })
    ).toHaveProperty("disabled", true);

    await ctx.user.clear(within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("textbox"));
    await ctx.user.type(
      within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("textbox"),
      "  Suspected compromise  "
    );
    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("button", { name: "Revoke all sessions" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(1));
    const expectedRevoke = {
      method: "post",
      url: "/admin/users/2/sessions/revoke",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Suspected compromise" }
    };
    expect(ctx.writes[0]).toStrictEqual(expectedRevoke);
    // Pending state: button disabled and session still visible
    expect(
      within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("button", { name: "Revoke all sessions" })
    ).toHaveProperty("disabled", true);
    expect(within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByText("10.0.0.5")).toBeTruthy();

    ctx.pendingWrites[0](500, { message: "Session revocation failed." });
    await within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).findByText("Session revocation failed.");
    await advancePastDismissal();
    expect(within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByText("Session revocation failed.")).toBeTruthy();
    expect(
      (within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  Suspected compromise  ");

    await ctx.user.click(
      within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("button", { name: "Revoke all sessions" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(2));
    expect(ctx.writes[1]).toStrictEqual(expectedRevoke);
    ctx.setSessions([]);
    ctx.pendingWrites[1](200, { data: { revokedCount: 1 } });
    expect(await within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).findByText("No active sessions.")).toBeTruthy();
    await ctx.user.click(within(screen.getByRole("dialog", { name: "Sessions: janalyst" })).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 2. Reset second factor (MFA) -> POST /admin/users/2/mfa/reset
    await ctx.user.click(screen.getByRole("button", { name: "Reset second factor for janalyst" }));
    await screen.findByRole("alertdialog", { name: "Reset second factor" });
    await ctx.user.type(within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("textbox"), "   ");
    expect(
      within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("button", { name: "Reset second factor" })
    ).toHaveProperty("disabled", true);
    await ctx.user.clear(within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("textbox"));
    await ctx.user.type(within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("textbox"), "  Lost phone  ");
    await ctx.user.click(
      within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("button", { name: "Reset second factor" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(3));
    const expectedMfaReset = {
      method: "post",
      url: "/admin/users/2/mfa/reset",
      headers: JSON_BEARER_HEADERS,
      body: { reason: "Lost phone" }
    };
    expect(ctx.writes[2]).toStrictEqual(expectedMfaReset);
    expect(
      within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("button", { name: "Reset second factor" })
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("button", { name: "Cancel" })
    ).toHaveProperty("disabled", true);

    ctx.pendingWrites[2](409, { message: "MFA reset refused." });
    expect(await screen.findByText("MFA reset refused.")).toBeTruthy();
    await advancePastDismissal();
    expect(screen.getByRole("alertdialog", { name: "Reset second factor" })).toBeTruthy();
    expect(
      (within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("textbox") as HTMLInputElement).value
    ).toBe("  Lost phone  ");

    await ctx.user.click(
      within(screen.getByRole("alertdialog", { name: "Reset second factor" })).getByRole("button", { name: "Reset second factor" })
    );
    await waitFor(() => expect(ctx.writes).toHaveLength(4));
    expect(ctx.writes[3]).toStrictEqual(expectedMfaReset);
    ctx.setActiveUsers([ADMIN_USER, { ...TARGET_USER, mfaState: "DueByDate" }]);
    ctx.pendingWrites[3](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(await within(screen.getByRole("table")).findByText("Due — not set up yet")).toBeTruthy();
  });
});
