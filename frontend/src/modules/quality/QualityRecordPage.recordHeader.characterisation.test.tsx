import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { getBadgeTexts, getMetaPairText } from "../../components/lab/recordHeaderTestUtils";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { recordDetail } from "./testFixtures";
import type { QualityCommentDto, QualityExtensionDto, QualityRecordDetailDto } from "../../services/qualityService";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn()
}));
vi.mock("../../services/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/apiClient")>();
  return { ...actual, apiClient: http };
});

import { QualityRecordPage } from "./QualityRecordPage";

const ok = <T,>(data: T) => Promise.resolve({ data: { success: true, data } });

function serve(detail: QualityRecordDetailDto) {
  http.get.mockImplementation((url: string) => {
    if (url === "/quality/records/1") return ok(detail);
    if (url === "/quality/1/links") return ok({ items: [], totalCount: 0, page: 1, pageSize: 100 });
    if (url === "/quality/1/comments") return ok<QualityCommentDto[]>([]);
    if (url === "/quality/1/extensions") return ok<QualityExtensionDto[]>([]);
    if (url === "/quality/records/1/pdf") return Promise.resolve({ data: new Blob(["%PDF"]) });
    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
}

function setAuth(permissions: string[], userId = 8) {
  localStorage.setItem("microlims_username", "shead");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_full_name", "Sam Head");
  localStorage.setItem("microlims_user_id", String(userId));
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function renderPage() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/quality/1"]}>
          <Routes>
            <Route path="/quality/:id" element={<QualityRecordPage />} />
            <Route path="/quality" element={<p>Register page</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("QualityRecordPage record header characterisation", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:quality");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("renders h1 identifier, subtitle, ordered badges, all metadata pairs with timezone, and navigation/export actions", async () => {
    const detail = recordDetail({ isOverdue: true });
    serve(detail);
    setAuth(["Quality.View"]);
    const user = userEvent.setup();
    renderPage();

    const heading = await screen.findByRole("heading", { level: 1, name: "DEV-2026-0001" });
    expect(heading.textContent).toBe("DEV-2026-0001");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Incubator temperature drift")).toBeTruthy();

    const summary = screen.getByRole("region", { name: "Record summary" });
    expect(getBadgeTexts(summary)).toEqual(["Deviation", "Investigation", "Major", "Overdue"]);

    expect(getMetaPairText(summary, "Section")).toBe("Microbiology");
    expect(getMetaPairText(summary, "Raised by")).toBe(
      `Ann Analyst · ${formatDateTimeWithTimeZone(detail.raisedAtUtc)}`
    );
    expect(getMetaPairText(summary, "Owner")).toBe("Sam Head");
    expect(getMetaPairText(summary, "Due date")).toBe("2026-12-01");

    const backLink = screen.getByRole("link", { name: "Back to Quality Events" });
    expect(backLink.getAttribute("href")).toBe("/quality");

    const exportBtn = screen.getByRole("button", { name: "Export PDF" });
    expect((exportBtn as HTMLButtonElement).disabled).toBe(false);
    // Back link precedes Export PDF in reading order.
    expect(backLink.compareDocumentPosition(exportBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Read-only banner visible for View-only user.
    expect(screen.getByText(/Read-only view/)).toBeTruthy();

    // History/signatures timeline is inline on the page; no header jump button exists today.
    expect(screen.getByRole("region", { name: "Signed Timeline" })).toBeTruthy();
    expect(within(summary).queryByRole("button", { name: /history|signature/i })).toBeNull();
    expect(within(summary).queryByRole("link", { name: /history|signature/i })).toBeNull();

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await user.click(exportBtn);
    await waitFor(() => expect(http.get).toHaveBeenCalledWith("/quality/records/1/pdf", { responseType: "blob" }));
    clickSpy.mockRestore();
  });

  it("shows 'Not set' / 'System process' for missing metadata values and cancelled banner when cancelled", async () => {
    const detail = recordDetail({
      sectionName: null,
      raisedByName: null,
      ownerName: null,
      dueDate: null,
      classificationName: null,
      isCancelled: true,
      cancelReason: "Duplicate entry"
    });
    serve(detail);
    setAuth(["Quality.View", "Quality.Raise"]);
    renderPage();

    await screen.findByRole("heading", { level: 1, name: "DEV-2026-0001" });
    const summary = screen.getByRole("region", { name: "Record summary" });
    expect(getBadgeTexts(summary)).toEqual(["Deviation", "Cancelled"]);
    expect(getMetaPairText(summary, "Section")).toBe("Not set");
    expect(getMetaPairText(summary, "Raised by")).toBe(
      `System process · ${formatDateTimeWithTimeZone(detail.raisedAtUtc)}`
    );
    expect(getMetaPairText(summary, "Owner")).toBe("Not set");
    expect(getMetaPairText(summary, "Due date")).toBe("Not set");
    const notice = screen.getByText("This record was cancelled. Reason: Duplicate entry");
    // The notice stands under title and status, before the details, so it is seen first on a phone.
    expect(screen.getByRole("heading", { level: 1 }).compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(within(summary).getByText("Section")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/Read-only view/)).toBeNull();
  });
});
