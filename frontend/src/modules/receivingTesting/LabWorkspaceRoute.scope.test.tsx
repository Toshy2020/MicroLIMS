import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { tableViewService } from "../../components/lab/table/services/tableViewService";
import { clientSettingsService } from "../../services/clientSettingsService";
import { resetSharedMyLabsRequests } from "../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../hooks/myLabsCache";
import { FirstLabWorkspaceRedirect, LabWorkspaceRoute } from "./LabWorkspaceRoute";

vi.mock("../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getMySections: vi.fn(),
    getSections: vi.fn()
  }
}));
vi.mock("../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("../../services/clientSettingsService", () => ({
  clientSettingsService: { get: vi.fn() }
}));
vi.mock("../receiving/services/ReceiveService", () => ({
  ReceiveService: {
    getSample: vi.fn(),
    getRecordsPaged: vi.fn().mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 }),
    getWorkloadCounts: vi.fn().mockResolvedValue({ needsPreparation: 0, readyToRead: 0, awaitingReview: 0, overdue: 0, mine: 0, unassigned: 0 })
  }
}));

function seedToken(role = "CustomLabRole", permissions: string[] = []) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "custom.user");
  localStorage.setItem("microlims_user_id", "91");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};

function renderRoute(url = "/microbiology/workspace") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/microbiology/workspace" element={<LabWorkspaceRoute code="MICRO" />} />
            <Route path="/receiving-testing" element={<FirstLabWorkspaceRedirect />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  startNewLabsSession();
  seedToken();
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(clientSettingsService.get).mockResolvedValue({ benchDraftRetentionHours: 24, features: [] });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
});

describe("LabWorkspaceRoute failed lookup handling", () => {
  it("shows an error with Retry instead of Access not available when getMySections fails and shows the workspace after Retry (items 9, 10, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);

    renderRoute();

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    expect(await screen.findByText(/Laboratory:\s*Microbiology Lab/i)).toBeTruthy();
    expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2);
    const heading = await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("retries BOTH failed lookups with one Retry click when getMySections and getSections both fail (item 15)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockRejectedValueOnce(new Error("503"));

    renderRoute();

    const retry = await screen.findByRole("button", { name: /retry/i });

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    expect(await screen.findByText(/Laboratory:\s*Microbiology Lab/i)).toBeTruthy();
    expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2);
    expect(laboratorySectionService.getSections).toHaveBeenCalledTimes(2);
  });

  it("shows a Retry button when getSections fails and recovers the workspace on retry (items 10, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockRejectedValueOnce(new Error("503"));

    renderRoute();

    const retry = await screen.findByRole("button", { name: /retry/i });
    vi.mocked(laboratorySectionService.getSections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    expect(await screen.findByText(/Laboratory:\s*Microbiology Lab/i)).toBeTruthy();
    expect(laboratorySectionService.getSections).toHaveBeenCalledTimes(2);
  });

  it("FirstLabWorkspaceRedirect shows error notice with Retry on lookup failure and redirects after Retry (item 15)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);

    renderRoute("/receiving-testing");

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    expect(await screen.findByText(/Laboratory:\s*Microbiology Lab/i)).toBeTruthy();
  });
});
