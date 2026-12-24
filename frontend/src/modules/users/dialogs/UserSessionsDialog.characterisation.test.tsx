import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../../theme";
import { UserSessionsDialog } from "./UserSessionsDialog";
import { UserService, type UserRecord, type UserSession } from "../services/UserService";

vi.mock("../services/UserService", () => ({
  UserService: {
    getSessions: vi.fn(),
    revokeSessions: vi.fn(),
    getTrustedDevices: vi.fn(),
    revokeTrustedDevice: vi.fn()
  }
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}));

const user = { id: 7, username: "janalyst" } as UserRecord;
const sessions: UserSession[] = [
  {
    id: 1,
    createdAt: "2026-01-01T00:00:00Z",
    createdIp: "10.0.0.5",
    userAgent: "TestBrowser/1.0",
    lastUsedAt: "2026-01-02T12:30:00Z",
    expiresAt: "2026-01-08T00:00:00Z",
    mfaVerified: true
  },
  {
    id: 2,
    createdAt: "2026-01-03T08:00:00Z",
    createdIp: null,
    userAgent: null,
    lastUsedAt: null,
    expiresAt: "2026-01-10T08:00:00Z",
    mfaVerified: false
  }
];

function renderDialog() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <UserSessionsDialog open onClose={vi.fn()} user={user} onRevoked={vi.fn()} />
    </ThemeProvider>
  );
}

describe("UserSessionsDialog characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders all columns and scoped values including missing dashes", async () => {
    vi.mocked(UserService.getSessions).mockResolvedValue(sessions);
    vi.mocked(UserService.getTrustedDevices).mockResolvedValue([]);
    renderDialog();

    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Signed in",
      "IP address",
      "Device",
      "Second factor",
      "Last used",
      "Expires"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1[0].textContent).toMatch(/01 Jan 2026/);
    expect(r1[1].textContent).toBe("10.0.0.5");
    expect(r1[2].textContent).toBe("TestBrowser/1.0");
    expect(r1[3].textContent).toBe("Second factor: Yes");
    expect(r1[4].textContent).toMatch(/02 Jan 2026/);
    expect(r1[5].textContent).toMatch(/08 Jan 2026/);

    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toMatch(/03 Jan 2026/);
    expect(r2[1].textContent).toBe("-");
    expect(r2[2].textContent).toBe("-");
    expect(r2[3].textContent).toBe("Second factor: No");
    expect(r2[4].textContent).toBe("-");
    expect(r2[5].textContent).toMatch(/10 Jan 2026/);

    expect(
      screen.getByText(/Revoking ends refresh immediately\./)
    ).toBeTruthy();
  });

  it("renders empty state when there are no active sessions", async () => {
    vi.mocked(UserService.getSessions).mockResolvedValue([]);
    vi.mocked(UserService.getTrustedDevices).mockResolvedValue([]);
    renderDialog();
    expect(await screen.findByText("No active sessions.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders error alert when loading sessions fails", async () => {
    vi.mocked(UserService.getSessions).mockRejectedValue(new Error("Sessions unavailable"));
    vi.mocked(UserService.getTrustedDevices).mockResolvedValue([]);
    renderDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("Failed to load sessions.");
  });

  it("renders loading spinner while sessions request is pending", () => {
    vi.mocked(UserService.getSessions).mockReturnValue(new Promise(() => {}));
    vi.mocked(UserService.getTrustedDevices).mockReturnValue(new Promise(() => {}));
    renderDialog();
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThanOrEqual(1);
  });
});
