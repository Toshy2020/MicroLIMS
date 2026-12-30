import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { apiClient } from "../../../services/apiClient";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { DocumentAuditPage } from "./DocumentAuditPage";
import { DocumentDetailPage } from "./DocumentDetailPage";
import type { DocumentAuditItemDto, DocumentMasterDto } from "../types/documentControlTypes";

vi.mock("../../../services/apiClient", () => ({
  apiClient: { get: vi.fn() }
}));

const event: DocumentAuditItemDto = {
  id: 101,
  eventUid: "evt-101",
  documentMasterId: 5,
  documentRevisionId: 12,
  entityId: "12",
  action: "Approve",
  actionCode: "DOC.APPROVE",
  actionCategory: "Workflow",
  recordType: "DocumentRevision",
  actorType: "User",
  userId: 9,
  userName: "Sami Head",
  systemProcessName: null,
  timestamp: "2026-11-17T20:30:00Z",
  reason: "Approved SOP",
  sourceContext: null,
  correlationId: null,
  changes: []
};

const document: DocumentMasterDto = {
  id: 5,
  microLimsDocumentId: "SOP-005",
  companyDocumentCode: "DOC-005",
  title: "Document audit procedure",
  documentTypeId: 1,
  documentTypeName: "Procedure",
  documentTypeCode: "SOP",
  departmentId: 1,
  departmentName: "Quality",
  sectionId: 1,
  sectionName: "Quality",
  sectionIds: [1],
  sectionNames: ["Quality"],
  documentOwnerUserId: 9,
  documentOwnerName: "Sami Head",
  confidentiality: "Internal",
  category: null,
  recordOrigin: "Native",
  recordStatus: "Active",
  currentEffectiveRevisionId: null, currentEffectiveRevisionNumber: null,
  createdAt: "2026-11-01T13:00:00Z",
  createdByUserId: 9,
  createdByName: "Sami Head",
  modifiedAt: null,
  modifiedByUserId: null,
  modifiedByName: null,
  voidedAt: null,
  voidedByUserId: null,
  voidedByName: null,
  voidReason: null,
  keywords: [],
  assignments: [],
  revisions: []
};

beforeEach(() => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  vi.mocked(apiClient.get).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Document audit UTC timestamp columns", () => {
  it("renders UTC timestamps on the audit search page in Asia/Tokyo", async () => {
    expect(formatDateTimeWithTimeZone(event.timestamp)).toBe("18 Nov 2026, 05:30 GMT+9");
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { items: [event], totalCount: 1, page: 1, pageSize: 20 } }
    });

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <DocumentAuditPage />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByRole("columnheader", { name: "Timestamp (UTC)" })).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "17 Nov 2026, 20:30 UTC" })).toBeTruthy();
  });

  // A plain "to" date makes the server include that whole UTC day; midnight UTC would leave the day out.
  it("sends the To day as a plain date", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: { items: [], totalCount: 0, page: 1, pageSize: 20 } } });
    const user = userEvent.setup();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <DocumentAuditPage />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await user.type(within(screen.getByRole("group", { name: "Date To" })).getByRole("spinbutton", { name: "Day" }), "17112026");

    await waitFor(() => expect((vi.mocked(apiClient.get).mock.calls.slice(-1)[0]?.[1]?.params as { dateTo?: string } | undefined)?.dateTo).toBe("2026-11-17"));
  });

  it("renders UTC timestamps on the document detail audit tab in Asia/Tokyo", async () => {
    expect(formatDateTimeWithTimeZone(event.timestamp)).toBe("18 Nov 2026, 05:30 GMT+9");
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (url === "/document-control/documents/5") return { data: { data: document } };
      if (url === "/document-control/documents/5/audit") return { data: { data: [event] } };
      if (url === "/document-control/periodic-reviews/masters/5/history") return { data: { data: [] } };
      throw new Error(`Unexpected GET ${url}`);
    });

    const user = userEvent.setup();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/documents/5"]}>
            <Routes>
              <Route path="/documents/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    // Approved design: the record's audit trail is the "History" tab.
    await user.click(await screen.findByRole("tab", { name: "History (1)" }));
    expect(screen.getByRole("columnheader", { name: "Timestamp (UTC)" })).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "17 Nov 2026, 20:30 UTC" })).toBeTruthy();
  });
});
