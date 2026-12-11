import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { ThemeModeProvider } from "../../../theme/ThemeModeContext";
import { BenchModeProvider } from "../../../theme/BenchModeContext";
import { apiClient } from "../../../services/apiClient";
import { MyReportsPage } from "./MyReportsPage";

vi.mock("../../../services/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../../services/apiClient")>(),
  apiClient: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }
}));

const owner = { id: 7, version: 11, name: "My template", ownerName: "Me", isMine: true, canShare: true, shares: [] };
const shared = { ...owner, id: 9, name: "Shared template", ownerName: "Another user", isMine: false, canShare: false };
const list = { mine: [owner], sharedWithMe: [shared] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async path => ({ data: { data: path === "/reports/saved" ? list : [] } }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

function openReports(permissions: string[]) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  render(<BenchModeProvider><ThemeModeProvider><AuthProvider><MemoryRouter><MyReportsPage /></MemoryRouter></AuthProvider></ThemeModeProvider></BenchModeProvider>);
}

it("links to both report types, copies a shared report, and hides owner and share actions as appropriate", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build"]);
  const link = await screen.findByRole("link", { name: shared.name });
  expect(link.getAttribute("href")).toBe("/reports/saved/9");
  expect(screen.getByRole("link", { name: owner.name }).getAttribute("href")).toBe("/reports/saved/7");
  const sharedRow = screen.getByRole("row", { name: /Shared template/ });
  expect(within(sharedRow).queryByRole("button", { name: /delete|schedules|share/i })).toBeNull();
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { ...owner, id: 10 } } });
  await user.click(within(sharedRow).getByRole("button", { name: "Copy to my reports" }));
  expect(apiClient.post).toHaveBeenCalledWith("/reports/saved/9/copy", undefined, { signal: expect.any(AbortSignal) });
});

it("focuses Cancel before deleting and sends the loaded version on confirmation", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build"]);
  await user.click(await screen.findByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete saved report?" });
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
  expect(apiClient.delete).not.toHaveBeenCalled();
  vi.mocked(apiClient.delete).mockResolvedValueOnce({ data: {} });
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(apiClient.delete).toHaveBeenCalledWith("/reports/saved/7", { headers: { "If-Match": '"11"' } });
});

it("uses the confirmed version to unshare a target after sharing", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build", "Reports.Share", "Sections.ViewAll"]);
  const everyone = { id: 1, sectionId: null, sectionName: null };
  vi.mocked(apiClient.post)
    .mockResolvedValueOnce({ data: { data: { ...owner, version: 12, shares: [everyone] } } })
    .mockResolvedValueOnce({ data: { data: { ...owner, version: 13 } } });
  await user.click(await screen.findByRole("button", { name: "Share" }));
  await user.click(screen.getByRole("checkbox", { name: "Everyone" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Share" }));
  expect(apiClient.post).toHaveBeenCalledWith("/reports/saved/7/share", { everyone: true, sectionIds: [] }, { headers: { "If-Match": '"11"' } });
  await user.click(await screen.findByRole("button", { name: "Unshare from Everyone" }));
  expect(apiClient.post).toHaveBeenCalledWith("/reports/saved/7/unshare", { everyone: true }, { headers: { "If-Match": '"12"' } });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Unshare from Everyone" })).toBeNull());
});

it("announces the server-returned name after a copy succeeds", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build"]);
  expect(await screen.findByRole("link", { name: shared.name })).toBeTruthy();
  const status = screen.getAllByRole("status")[0];
  expect(status.textContent).toBe("");
  vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { ...owner, id: 10, name: "Shared template (copy)" } } });
  await user.click(within(screen.getByRole("row", { name: /Shared template/ })).getByRole("button", { name: "Copy to my reports" }));
  await waitFor(() => expect(status.textContent).toBe("Copied as Shared template (copy)."));
});

it("keeps the list and shows a persistent error when a copy is refused", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build"]);
  vi.mocked(apiClient.post).mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { message: "Copy limit reached." } } });
  await user.click(within(await screen.findByRole("row", { name: /Shared template/ })).getByRole("button", { name: "Copy to my reports" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Copy limit reached.");
  expect(screen.getByRole("link", { name: owner.name })).toBeTruthy();
  expect(screen.getByRole("link", { name: shared.name })).toBeTruthy();
  await user.hover(screen.getByRole("link", { name: owner.name }));
  expect(screen.getByRole("alert").textContent).toBe("Copy limit reached.");
});

it("lets the owner unshare an already shared report without Reports.Share, but not add shares", async () => {
  const user = userEvent.setup();
  const everyone = { id: 1, sectionId: null, sectionName: null };
  vi.mocked(apiClient.get).mockImplementation(async path => ({ data: { data:
    path === "/reports/saved" ? { mine: [{ ...owner, canShare: false, shares: [everyone] }], sharedWithMe: [] } : [] } }));
  vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { ...owner, version: 12, shares: [] } } });
  openReports(["Reports.Build"]);
  await user.click(await screen.findByRole("button", { name: "Share" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByRole("combobox")).toBeNull();
  expect(dialog.queryByRole("checkbox", { name: "Everyone" })).toBeNull();
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Share" }).disabled).toBe(true);
  await user.click(dialog.getByRole("button", { name: "Unshare from Everyone" }));
  expect(apiClient.post).toHaveBeenCalledWith("/reports/saved/7/unshare", { everyone: true }, { headers: { "If-Match": '"11"' } });
});

it("keeps the dialog open with the server error on a stale share, and asks before discarding picked targets", async () => {
  const user = userEvent.setup();
  openReports(["Reports.Build", "Reports.Share", "Sections.ViewAll"]);
  vi.mocked(apiClient.post).mockRejectedValue({
    isAxiosError: true, response: { status: 409, data: { message: "The saved report changed. Reload it." } }
  });
  await user.click(await screen.findByRole("button", { name: "Share" }));
  const dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("checkbox", { name: "Everyone" }));
  await user.click(within(dialog).getByRole("button", { name: "Share" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain("The saved report changed. Reload it.");
  expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "Everyone" }).checked).toBe(true);
  await user.keyboard("{Escape}");
  const confirm = await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" });
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(within(screen.getByRole("dialog")).getByRole<HTMLInputElement>("checkbox", { name: "Everyone" }).checked).toBe(true);
  await user.keyboard("{Escape}");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
