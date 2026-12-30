import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosHeaders, type AxiosResponse } from "axios";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { DocumentAuditPage } from "./DocumentAuditPage";
import { DocumentControlDashboardPage } from "./DocumentControlDashboardPage";

// The real pages and services; only the HTTP boundary is replaced.

const adapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = adapter;
  localStorage.clear();
  vi.unstubAllGlobals();
});

function open(page: React.ReactNode, answer: (url: string, params: Record<string, unknown>) => Promise<unknown>) {
  apiClient.defaults.adapter = async (config) => {
    const value = await answer(config.url ?? "", (config.params ?? {}) as Record<string, unknown>);
    const response: AxiosResponse = { config, status: 200, statusText: "200", headers: new AxiosHeaders(), data: { data: value } };
    return response;
  };
  signInForTest(44);
  localStorage.setItem("microlims_role", "SectionHead");
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>{page}</AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
  return userEvent.setup();
}

const event = (id: number, reason: string) => ({
  id, timestamp: "2026-12-01T10:00:00Z", actorType: "User", userName: "Omar TEST", actionCode: "DocumentMasterVoided",
  action: "DocumentMasterVoided", actionCategory: "Document", recordType: "DocumentMaster", entityId: "5", reason, changes: []
});
const list = (reason: string) => ({ items: [event(1, reason)], totalCount: 1, page: 1, pageSize: 20 });

describe("document control screens", () => {
  it("keeps the audit rows of the filters on screen when an earlier search answers late", async () => {
    let release: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      release = resolve;
    });
    const user = open(<DocumentAuditPage />, (url, params) => (params.searchTerm ? Promise.resolve(list("Filtered rows")) : first));
    await user.type(screen.getByRole("textbox", { name: "Search Event UID, Action, Reason, Entity" }), "v");
    expect(await screen.findByText("Filtered rows")).toBeTruthy();
    await act(async () => release(list("Unfiltered rows")));
    expect(screen.getByText("Filtered rows")).toBeTruthy();
    expect(screen.queryByText("Unfiltered rows")).toBeNull();
    // Plain words, with the recorded code beside them.
    const row = within(screen.getByRole("row", { name: /Filtered rows/ }));
    expect(row.getByText("Document voided")).toBeTruthy();
    expect(row.getAllByText("DocumentMasterVoided").length).toBeGreaterThan(0);
  });

  it("shows that numbers and recent documents are loading on a phone", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false
    }));
    open(<DocumentControlDashboardPage />, () => new Promise(() => {}));
    expect(screen.getByRole("region", { name: "Numbers" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("heading", { name: "Recently registered documents" })).toBeTruthy();
  });
});
