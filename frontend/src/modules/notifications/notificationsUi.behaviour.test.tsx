import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, MemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { AuthProvider } from "../../contexts/AuthContext";
import { ProfilePage } from "../../pages/Profile";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { NotificationMandatoryPanel } from "./NotificationMandatoryPanel";
import { NotificationPreferences } from "./NotificationPreferences";
import { NotificationsPage } from "./NotificationsPage";
import type { NotificationDto } from "./services/notificationService";

vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() }
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function notification(over: Partial<NotificationDto> = {}): NotificationDto {
  return {
    id: 1,
    type: "ReviewWaiting",
    title: "Sample awaiting review",
    message: "Sample SMP-101 is awaiting review.",
    severity: "info",
    createdAt: "2026-11-15T08:30:00Z",
    readAt: null,
    resolvedAt: null,
    target: { type: "Sample", id: 101, sampleId: 101, testOrderId: null },
    sectionName: null,
    ...over
  };
}
// No sample and no route for the type: nowhere to go.
const untargeted = (over: Partial<NotificationDto> = {}) =>
  notification({
    id: 2,
    type: "SystemNote",
    title: "Maintenance note",
    message: "Planned maintenance.",
    target: { type: null, id: null, sampleId: null, testOrderId: null },
    ...over
  });

const preference = (type: string, title: string) => ({
  type, title, emailAllowed: true, emailMode: "Digest", mandatory: false, mandatoryReason: null
});
const section = (sectionId: number, sectionName: string) => ({
  sectionId, sectionCode: sectionName, sectionName, departmentId: 1, departmentCode: "QC", departmentName: "QC"
});

let list: () => Promise<NotificationDto[]>;
const envelope = (data: unknown) => Promise.resolve({ data: { data } });
const listCalls = () => vi.mocked(apiClient.get).mock.calls.filter((c) => c[0] === "/notifications").length;

beforeEach(() => {
  list = async () => [notification()];
  vi.mocked(apiClient.get).mockImplementation(((url: string) => {
    if (url === "/notifications") {
      return list().then((items) => ({
        data: { data: { items, page: 1, pageNumber: 1, pageSize: 25, totalCount: items.length, totalPages: 1 } }
      }));
    }
    if (url === "/notification-preferences") return envelope([preference("sample.approved", "Sample approved")]);
    if (url === "/notification-preferences/mandatory") {
      return envelope([
        { type: "sample.approved", title: "Sample approved", emailAllowed: true, mandatory: false, setByUserId: null, setAt: null }
      ]);
    }
    if (url === "/org/my-sections") return envelope([section(11, "Microbiology"), section(12, "Chemistry")]);
    return Promise.reject(new Error(`unexpected GET ${url}`));
  }) as typeof apiClient.get);
  vi.mocked(apiClient.post).mockImplementation((() => envelope({})) as typeof apiClient.post);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

function Location() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}
function renderPage() {
  render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/notifications"]}>
        <NotificationsPage />
        <Location />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}
const location = () => screen.getByTestId("location").textContent;

describe("notifications page", () => {
  it("does not stamp a read time itself: it reloads and shows what the server says", async () => {
    const user = userEvent.setup();
    list = async () => [untargeted()];
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Maintenance note" }));
    await waitFor(() => expect(listCalls()).toBe(2));
    // The server still reports it unread.
    expect(screen.getByText("Unread", { selector: "span:not([role=tab])" })).toBeTruthy();
    expect(location()).toBe("/notifications");
  });

  it("stays put, stays unread and keeps the error when marking read fails", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.post).mockRejectedValue(new Error("down"));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Sample awaiting review" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Could not mark notification as read.", { duration: Infinity })
    );
    expect(location()).toBe("/notifications");
    expect(listCalls()).toBe(1);
  });

  it("marks unread rows in words, not only by weight or colour", async () => {
    list = async () => [notification(), untargeted({ readAt: "2026-11-15T09:00:00Z" })];
    renderPage();
    const unread = (await screen.findByText("Sample awaiting review")).closest("tr")!;
    const read = screen.getByText("Maintenance note").closest("tr")!;
    expect(within(unread).getByText("Unread")).toBeTruthy();
    expect(within(read).queryByText("Unread")).toBeNull();
  });

  it("opens by keyboard from a control named by the title", async () => {
    const user = userEvent.setup();
    renderPage();
    const title = await screen.findByRole("button", { name: "Sample awaiting review" });
    title.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(location()).toBe("/receiving-testing"));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

  it("gives a read row without a target no link or button", async () => {
    list = async () => [untargeted({ readAt: "2026-11-15T09:00:00Z" })];
    renderPage();
    const row = (await screen.findByText("Maintenance note")).closest("tr")!;
    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).queryByRole("link")).toBeNull();
    expect(getComputedStyle(row).cursor).toBe("default");
  });

  it("reports a failed load once, with one Retry and no empty state", async () => {
    list = () => Promise.reject(new Error("down"));
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load notifications.");
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No notifications")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the old rows after a failed refresh and says they may be out of date", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Sample awaiting review");
    list = () => Promise.reject(new Error("down"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect((await screen.findByRole("alert")).textContent).toContain("may be out of date");
    expect(screen.getByText("Sample awaiting review")).toBeTruthy();
  });

  it("drops the rows of another filter when that filter fails to load", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Sample awaiting review");
    list = () => Promise.reject(new Error("down"));
    await user.click(screen.getByRole("tab", { name: "Done" }));
    expect((await screen.findByRole("alert")).textContent).not.toContain("out of date");
    expect(screen.queryByText("Sample awaiting review")).toBeNull();
  });

  it("lets the state tabs scroll on a narrow screen", async () => {
    renderPage();
    await screen.findByText("Sample awaiting review");
    expect(screen.getByRole("tablist").parentElement?.className).toContain("MuiTabs-scrollableX");
  });
});

function renderPreferences(refreshKey: number) {
  return (
    <PinnedLightTheme>
      <MemoryRouter>
        <NotificationPreferences refreshKey={refreshKey} />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}
async function choose(user: ReturnType<typeof userEvent.setup>, combobox: string, option: string) {
  await user.click(await screen.findByRole("combobox", { name: combobox }));
  await user.click(await screen.findByRole("option", { name: option }));
}
const saveButton = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("notification preferences", () => {
  it("enables Save only while something differs from what is saved", async () => {
    const user = userEvent.setup();
    render(renderPreferences(0));
    await screen.findByRole("table", { name: "Notification preferences" });
    expect(saveButton("Save preferences").disabled).toBe(true);
    await choose(user, "Sample approved email delivery", "Off");
    expect(saveButton("Save preferences").disabled).toBe(false);
    await choose(user, "Sample approved email delivery", "Digest");
    expect(saveButton("Save preferences").disabled).toBe(true);
  });

  it("keeps unsaved choices when the list is reloaded", async () => {
    const user = userEvent.setup();
    const view = render(renderPreferences(0));
    await choose(user, "Sample approved email delivery", "Off");
    view.rerender(renderPreferences(1));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
    const select = await screen.findByRole("combobox", { name: "Sample approved email delivery" });
    expect(select.textContent).toBe("Off");
    expect(saveButton("Save preferences").disabled).toBe(false);
  });

  it("keeps a save error on screen until the choice is changed", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.put).mockRejectedValue(
      new AxiosError("bad", "ERR_BAD_REQUEST", undefined, undefined, {
        data: { message: "Refused by the server." }, status: 400, statusText: "", headers: {}, config: { headers: new AxiosHeaders() }
      })
    );
    render(renderPreferences(0));
    await choose(user, "Sample approved email delivery", "Off");
    await user.click(saveButton("Save preferences"));
    expect((await screen.findByRole("alert")).textContent).toContain("Refused by the server.");
    await choose(user, "Sample approved email delivery", "Immediate");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("section mandatory notifications", () => {
  async function renderPanel() {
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
    await screen.findByRole("switch", { name: "Sample approved mandatory" });
  }
  const toggle = () => screen.getByRole("switch", { name: "Sample approved mandatory" }) as HTMLInputElement;
  const sectionField = () => screen.getByRole("combobox", { name: "Laboratory section" });

  it("enables Save only while a switch differs from what is saved", async () => {
    const user = userEvent.setup();
    await renderPanel();
    expect(screen.getByRole("table", { name: "Section mandatory notification types" })).toBeTruthy();
    expect(saveButton("Save mandatory types").disabled).toBe(true);
    await user.click(toggle());
    expect(saveButton("Save mandatory types").disabled).toBe(false);
    await user.click(toggle());
    expect(saveButton("Save mandatory types").disabled).toBe(true);
  });

  it("asks before unsaved choices are dropped by changing section", async () => {
    const user = userEvent.setup();
    await renderPanel();
    await user.click(toggle());
    await choose(user, "Laboratory section", "Chemistry");

    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(sectionField().textContent).toBe("Microbiology");
    expect(toggle().checked).toBe(true);

    await choose(user, "Laboratory section", "Chemistry");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(sectionField().textContent).toBe("Chemistry"));
    await waitFor(() => expect(toggle().checked).toBe(false));
  });

  it("changes section without asking when nothing is unsaved", async () => {
    const user = userEvent.setup();
    await renderPanel();
    await choose(user, "Laboratory section", "Chemistry");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(sectionField().textContent).toBe("Chemistry"));
  });
});

describe("leaving the profile page", () => {
  async function renderProfile() {
    const original = vi.mocked(apiClient.get).getMockImplementation()!;
    vi.mocked(apiClient.get).mockImplementation(((url: string) => {
      if (url.startsWith("/notification-preferences") || url === "/org/my-sections") return original(url);
      if (url.includes("mfa")) return envelope({ enrolled: false, required: false, recoveryCodesRemaining: 0, trustedDevices: [] });
      return envelope({ fullName: "Test User", username: "tester", role: "Analyst", roleName: "Analyst", lastLoginAt: null, passwordChangedAt: null });
    }) as typeof apiClient.get);
    const router = createMemoryRouter(
      [
        { path: "/profile", element: <><Link to="/elsewhere">Away</Link><ProfilePage /></> },
        { path: "/elsewhere", element: <div>Elsewhere</div> }
      ],
      { initialEntries: ["/profile"] }
    );
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    );
  }
  async function expectAsked(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("link", { name: "Away" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeTruthy();
    expect(screen.queryByText("Elsewhere")).toBeNull();
  }

  it("asks first while a preference is unsaved", async () => {
    const user = userEvent.setup();
    await renderProfile();
    await choose(user, "Sample approved email delivery", "Off");
    await expectAsked(user);
  });

  it("asks first while a mandatory switch is unsaved", async () => {
    const user = userEvent.setup();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.NOTIFICATIONS_CONFIGURE]));
    await renderProfile();
    await user.click(await screen.findByRole("switch", { name: "Sample approved mandatory" }));
    await expectAsked(user);
  });
});
