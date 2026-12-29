import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { AuditSearchPage } from "./AuditSearchPage";
import type { AuditLogItem } from "./types/auditTypes";

vi.mock("../../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn()
  }
}));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "Reviewer", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

const sampleEvent: AuditLogItem = {
  id: 412,
  entityName: "Sample",
  entityId: "55",
  action: "Update",
  previousValue: "{\"Status\":\"UnderReview\"}",
  newValue: "{\"Status\":\"Approved\"}",
  userId: 7,
  userName: "Rana Reviewer",
  userCurrentRole: "Reviewer",
  userUsername: "rana",
  timestamp: "2026-11-17T20:30:00Z",
  batchNumber: null,
  controlNumber: null,
  sampleReferenceNumber: "FP1126055",
  mediaLotNumber: null,
  referenceStrainCode: null,
  cryovialCode: null,
  sampleId: 55,
  testOrderId: null,
  actionCategory: "Workflow",
  actorType: "User",
  correlationId: "corr-412",
  reason: "Reviewed",
  entityIdNegative: false,
  correctedByAuditLogId: null
};

function renderPage() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <AuditSearchPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  localStorage.clear();
  seedPermissions(["Audit.View"]);
  vi.mocked(apiClient.post).mockReset();
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.post).mockResolvedValue({
    data: { data: { items: [sampleEvent], nextCursor: null, hasMore: false } }
  });
  vi.mocked(apiClient.get).mockResolvedValue({
    data: { data: { rootEntity: "Sample", rootEntityId: "55", nodes: [] } }
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("AuditSearchPage UTC timestamp labels under non-UTC time zone", () => {
  it("renders 17 Nov 2026, 20:30:00 UTC in both the table row and the detail drawer under Asia/Tokyo", async () => {
    expect(formatDateTimeWithTimeZone("2026-11-17T20:30:00Z")).toBe("18 Nov 2026, 05:30 GMT+9");

    const user = userEvent.setup();
    renderPage();

    const inspect = await screen.findByRole("button", { name: "Inspect Event & Traceability Chain" });
    const row = screen.getByRole("row", { name: /17 Nov 2026/ });
    expect(within(row).getByRole("cell", { name: "17 Nov 2026, 20:30:00 UTC" })).toBeTruthy();
    expect(within(row).queryByText(/^UTC$/)).toBeNull();

    await user.click(inspect);

    expect(await screen.findByText("Timestamp: 17 Nov 2026, 20:30:00 UTC")).toBeTruthy();
    expect(screen.queryByText(/05:30/)).toBeNull();
  });
});
