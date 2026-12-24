import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { NotificationMandatoryPanel } from "./NotificationMandatoryPanel";
import { NotificationPreferences } from "./NotificationPreferences";
import { NotificationsPage } from "./NotificationsPage";

// Pins every HTTP request the notification screens send. Only the network boundary is replaced.
vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() }
}));

const row = {
  id: 1,
  type: "MediaExpiry",
  title: "Media lot expiring or expired",
  message: "TSA lot expires",
  severity: "info",
  createdAt: "2026-11-15T08:30:00Z",
  readAt: null,
  resolvedAt: null,
  target: { type: null, id: null, sampleId: null, testOrderId: null },
  sectionName: null
};

const preferenceRows = [
  { type: "sample.approved", title: "Sample approved", emailAllowed: true, emailMode: "Digest", mandatory: false, mandatoryReason: null }
];
const mandatoryRows = [
  { type: "sample.approved", title: "Sample approved", emailAllowed: true, mandatory: false, setByUserId: null, setAt: null }
];
const sections = [
  { sectionId: 11, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "Quality Control" }
];

const envelope = (data: unknown) => Promise.resolve({ data: { data } });

beforeEach(() => {
  vi.mocked(apiClient.get).mockImplementation(((url: string) => {
    if (url === "/notifications") return envelope({ items: [row], page: 1, pageNumber: 1, pageSize: 25, totalCount: 30, totalPages: 2 });
    if (url === "/notification-preferences") return envelope(preferenceRows);
    if (url === "/notification-preferences/mandatory") return envelope(mandatoryRows);
    if (url === "/org/my-sections") return envelope(sections);
    return Promise.reject(new Error(`unexpected GET ${url}`));
  }) as typeof apiClient.get);
  vi.mocked(apiClient.post).mockImplementation((() => envelope({})) as typeof apiClient.post);
  vi.mocked(apiClient.put).mockImplementation(((url: string) =>
    envelope(url === "/notification-preferences" ? preferenceRows : mandatoryRows)) as typeof apiClient.put);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const signal = expect.any(AbortSignal);

async function expectLastList(params: Record<string, unknown>) {
  await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith("/notifications", { params, signal }));
}

function renderPage() {
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

describe("notification requests", () => {
  it("lists with each state, type, search and page", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("TSA lot expires");
    await expectLastList({ state: "all", page: 1, pageSize: 25 });

    for (const [tab, state] of [["Unread", "unread"], ["Read", "read"], ["Done", "done"], ["All", "all"]]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      await expectLastList({ state, page: 1, pageSize: 25 });
    }

    await screen.findByText("TSA lot expires");
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    await expectLastList({ state: "all", page: 2, pageSize: 25 });

    await user.click(screen.getByRole("combobox", { name: "Type" }));
    await user.click(await screen.findByRole("option", { name: "Media lot expiring or expired" }));
    await expectLastList({ state: "all", type: "MediaExpiry", page: 1, pageSize: 25 });

    await user.type(screen.getByRole("textbox", { name: "Search notifications" }), "tsa");
    await expectLastList({ state: "all", type: "MediaExpiry", q: "tsa", page: 1, pageSize: 25 });

    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it("marks one read", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText("TSA lot expires"));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.post).mock.calls[0]).toEqual(["/notifications/1/read"]);
  });

  it("marks all read", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("TSA lot expires");
    await user.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiClient.post).mock.calls[0]).toEqual(["/notifications/read-all"]);
  });

  it("reads and saves preferences", async () => {
    const user = userEvent.setup();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <NotificationPreferences />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    await user.click(await screen.findByRole("combobox", { name: "Sample approved email delivery" }));
    await user.click(await screen.findByRole("option", { name: "Immediate" }));
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(1));
    expect(apiClient.get).toHaveBeenCalledWith("/notification-preferences", { signal });
    expect(vi.mocked(apiClient.put).mock.calls[0]).toEqual([
      "/notification-preferences",
      { preferences: [{ type: "sample.approved", emailMode: "Immediate" }] }
    ]);
  });

  it("reads and saves a section's mandatory types", async () => {
    const user = userEvent.setup();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.NOTIFICATIONS_CONFIGURE]));
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter>
            <NotificationMandatoryPanel />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    await user.click(await screen.findByRole("switch", { name: "Sample approved mandatory" }));
    await user.click(screen.getByRole("button", { name: "Save mandatory types" }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(1));
    expect(apiClient.get).toHaveBeenCalledWith("/org/my-sections", { signal });
    expect(apiClient.get).toHaveBeenCalledWith("/notification-preferences/mandatory", { params: { sectionId: 11 }, signal });
    expect(vi.mocked(apiClient.put).mock.calls[0]).toEqual([
      "/notification-preferences/mandatory",
      { types: ["sample.approved"] },
      { params: { sectionId: 11 } }
    ]);
  });
});
