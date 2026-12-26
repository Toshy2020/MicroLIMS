// Behaviour of the users and roles pages on the shared parts. The pages and services are real;
// only the network is replaced at the apiClient adapter.
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RoleDetailPage } from "../roles/RoleDetailPage";
import { RolesPage } from "../roles/RolesPage";
import { UsersPage } from "./UsersPage";

const originalAdapter = apiClient.defaults.adapter;
const log: string[] = [];
type Handler = (config: InternalAxiosRequestConfig) => unknown;
let handlers: Record<string, Handler> = {};

const userRow = {
  id: 2, version: 1, fullName: "Jane Analyst", username: "janalyst", email: "j@example.test", roleId: 10,
  role: { id: 10, name: "Custom QC", type: "Analyst" }, isActive: true, isLocked: false, lockedUntil: null,
  mustChangePassword: false, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null, passwordChangedAt: null,
  signInMethod: "Directory", linkState: "Linked", mfaState: "Enrolled"
};
const role = { id: 10, name: "Custom QC", description: "d", type: "Analyst", isSystemRole: false, isActive: true };
const roleDetail = { ...role, version: 1, permissionCodes: [], sodConflicts: [] };

const fail = (config: InternalAxiosRequestConfig, status = 500): never => {
  throw new AxiosError("failed", undefined, config, undefined, {
    config, data: {}, status, statusText: "x", headers: new AxiosHeaders()
  } as AxiosResponse);
};

beforeEach(() => {
  startNewLabsSession();
  log.length = 0;
  handlers = {
    "get /users": () => [userRow],
    "get /roles": () => [role],
    "get /roles/10": () => roleDetail,
    "get /permissions": () => [],
    "get /roles/sod-rules": () => ({ administrationCodes: [], gxpExecutionAndApprovalCodes: [] })
  };
  apiClient.defaults.adapter = async (config) => {
    const status = (config.params as { status?: string } | undefined)?.status;
    const key = `${config.method} ${config.url}`;
    log.push(status ? `${key}?status=${status}` : key);
    const handler = handlers[key];
    const data = handler ? await handler(config) : {};
    return { data: { data }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
});

function renderAt(page: ReactElement, permissions: string[] = ["Users.Manage"], path = "/x", route = "/x") {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_role", "SystemAdministrator");
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider><Routes><Route path={route} element={page} /></Routes></AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

describe.each([
  { name: "Re-link", trigger: "Re-link company account for janalyst", role: "dialog" as const, title: "Re-link company account: janalyst", submit: "Re-link" },
  { name: "Reset second factor", trigger: "Reset second factor for janalyst", role: "alertdialog" as const, title: "Reset second factor: janalyst", submit: "Reset second factor" }
])("$name dialog", ({ trigger, role: dialogRole, title, submit }) => {
  const open = async () => {
    const user = userEvent.setup();
    renderAt(<UsersPage />);
    await user.click(await screen.findByRole("button", { name: trigger }));
    return { user, dialog: await screen.findByRole(dialogRole, { name: title }) };
  };

  it("closes at once when nothing was typed", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole(dialogRole, { name: title })).toBeNull());
  });

  it("asks before discarding a typed reason, on Cancel and on Escape", async () => {
    const { user, dialog } = await open();
    await user.type(within(dialog).getByRole("textbox"), "Lost phone");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    let ask = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull());
    expect((within(dialog).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Lost phone");

    await user.keyboard("{Escape}");
    ask = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(ask).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole(dialogRole, { name: title })).toBeNull());
  });

  it("cannot be closed while the write runs", async () => {
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    handlers["post /admin/users/2/directory-relink"] = () => pending;
    handlers["post /admin/users/2/mfa/reset"] = () => pending;
    const { user, dialog } = await open();
    await user.type(within(dialog).getByRole("textbox"), "Lost phone");
    await user.click(within(dialog).getByRole("button", { name: submit }));
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull();
    expect(screen.getByRole(dialogRole, { name: title })).toBeTruthy();
    await act(async () => release());
  });
});

describe("member lists need Users.Manage", () => {
  it("roles list does not request users without it and says the counts are unavailable", async () => {
    renderAt(<RolesPage />, ["Roles.Manage"]);
    const row = (await screen.findByText("Custom QC")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Unavailable")).toBeTruthy();
    expect(within(row).queryByText("0")).toBeNull();
    expect(log).toEqual(["get /roles"]);
  });

  it("roles list counts members with it", async () => {
    renderAt(<RolesPage />);
    const row = (await screen.findByText("Custom QC")).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(row).getByText("1")).toBeTruthy());
    expect(log.map((entry) => entry.split("?")[0])).toEqual(["get /roles", "get /users"]);
  });

  it("role page does not request users without it and does not say nobody holds the role", async () => {
    renderAt(<RoleDetailPage />, ["Roles.Manage"], "/roles/10", "/roles/:id");
    expect(await screen.findByText("The member list is unavailable without permission to manage users.")).toBeTruthy();
    expect(screen.queryByText("No users currently hold this role.")).toBeNull();
    expect(screen.queryByText(/Assigned Users \(/)).toBeNull();
    expect(log.some((entry) => entry.startsWith("get /users"))).toBe(false);
  });

  it("role page offers Retry when the members cannot be loaded and keeps delete as it was", async () => {
    handlers["get /users"] = (config) => fail(config);
    const user = userEvent.setup();
    renderAt(<RoleDetailPage />, ["Users.Manage"], "/roles/10", "/roles/:id");
    expect(await screen.findByText("The users holding this role could not be loaded.")).toBeTruthy();
    expect(screen.queryByText("No users currently hold this role.")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Delete Role" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete role: Custom QC" });
    expect(dialog.textContent).not.toContain("assigned");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    handlers["get /users"] = () => [userRow];
    log.length = 0;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Jane Analyst")).toBeTruthy();
    expect(log).toHaveLength(1);
    expect(log[0].startsWith("get /users")).toBe(true);
  });
});

describe("failed and late loads", () => {
  it("users list shows the error with Retry, never an empty list", async () => {
    handlers["get /users"] = (config) => fail(config);
    const user = userEvent.setup();
    renderAt(<UsersPage />);
    expect(await screen.findByText("The user list could not be loaded.")).toBeTruthy();
    expect(screen.queryByText("No users to show.")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    handlers["get /users"] = () => [userRow];
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Jane Analyst")).toBeTruthy();
  });

  it("users page offers Retry for the role list", async () => {
    handlers["get /roles"] = (config) => fail(config);
    const user = userEvent.setup();
    renderAt(<UsersPage />);
    expect(await screen.findByText("The role list could not be loaded.")).toBeTruthy();
    handlers["get /roles"] = () => [role];
    log.length = 0;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText("The role list could not be loaded.")).toBeNull());
    expect(log).toEqual(["get /roles"]);
  });

  it("roles list shows the error with Retry, never an empty list", async () => {
    handlers["get /roles"] = (config) => fail(config);
    const user = userEvent.setup();
    renderAt(<RolesPage />);
    expect(await screen.findByText("The roles could not be loaded.")).toBeTruthy();
    expect(screen.queryByText(/No roles match/)).toBeNull();
    handlers["get /roles"] = () => [role];
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Custom QC")).toBeTruthy();
  });

  it("a late answer for the Active tab does not fill the Inactive tab", async () => {
    let releaseActive: (rows: unknown[]) => void = () => {};
    handlers["get /users"] = (config) =>
      (config.params as { status?: string }).status === "inactive"
        ? [{ ...userRow, id: 3, fullName: "Old Timer", username: "oldtimer", isActive: false }]
        : new Promise<unknown[]>((resolve) => { releaseActive = resolve; });
    const user = userEvent.setup();
    renderAt(<UsersPage />);
    await user.click(screen.getByRole("tab", { name: "Inactive" }));
    expect(await screen.findByText("Old Timer")).toBeTruthy();
    await act(async () => releaseActive([userRow]));
    expect(screen.queryByText("Jane Analyst")).toBeNull();
    expect(screen.getByText("Old Timer")).toBeTruthy();
  });
});
