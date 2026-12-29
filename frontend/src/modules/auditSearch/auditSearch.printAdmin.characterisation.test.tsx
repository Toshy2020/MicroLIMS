import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditHistoryDialog } from "../../components/AuditHistoryDialog";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuditSearchPage } from "./AuditSearchPage";
import type { AuditLogItem, AuditSearchPageResult, CursorPage, LoginHistoryItem, SecurityEventItem } from "./types/auditTypes";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const JSON_BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  Authorization: "Bearer h.e30=.s"
};

const SAMPLE_AUDIT_ITEM: AuditLogItem = {
  id: 501,
  entityName: "Sample",
  entityId: "77",
  action: "Update",
  previousValue: JSON.stringify({ Status: "InTesting" }),
  newValue: JSON.stringify({ Status: "UnderReview" }),
  userId: 5,
  userName: "Rana Reviewer",
  userCurrentRole: "Reviewer",
  userUsername: "rana",
  timestamp: "2026-11-10T11:20:00Z",
  batchNumber: "B-77",
  controlNumber: "C-77",
  sampleReferenceNumber: "SMP-77",
  mediaLotNumber: null,
  referenceStrainCode: null,
  cryovialCode: null,
  sampleId: 77,
  testOrderId: null,
  actionCategory: "Review",
  actorType: "User",
  correlationId: "11111111-1111-1111-1111-111111111111",
  reason: "corrected",
  entityIdNegative: false,
  correctedByAuditLogId: null
};

interface CapturedRequest {
  method: string;
  url: string;
  params: unknown;
  headers: Record<string, string>;
  body: unknown;
  responseType?: string;
}

function mountAuditPage(options: {
  permissions: string[];
  deferAll?: boolean;
  searchResult?: AuditSearchPageResult;
}) {
  const requests: CapturedRequest[] = [];
  const pending: Array<{ url: string; resolve: (status: number, data: unknown) => void }> = [];
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();

  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const req: CapturedRequest = {
      method,
      url,
      params: config.params,
      headers: { ...config.headers.toJSON() } as Record<string, string>,
      body: config.data ? JSON.parse(config.data as string) : undefined,
      responseType: config.responseType
    };
    requests.push(req);

    const reply = (status: number, data: unknown): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    if (options.deferAll) {
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pending.push({
          url,
          resolve: (status, data) => {
            const response = reply(status, data);
            if (status < 400) resolve(response);
            else reject(new AxiosError("Request failed", undefined, config, undefined, response));
          }
        });
      });
    }

    if (method === "post" && url === "/admin/audit/search") {
      return reply(200, {
        data: options.searchResult ?? { items: [SAMPLE_AUDIT_ITEM], nextCursor: 500, hasMore: true }
      });
    }
    throw new Error(`Unexpected ${method.toUpperCase()} ${url}`);
  };

  signInForTest(1);
  localStorage.setItem("microlims_permissions", JSON.stringify(options.permissions));

  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <AuditSearchPage />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, requests, pending };
}

describe("Row 57 — Security trail visibility (Audit.View vs System.ViewSecurityAudit)", () => {
  it("with Audit.View alone, hides Security Events & Login History tabs, sends neither request, and allows general Security category search", async () => {
    const ctx = mountAuditPage({ permissions: ["Audit.View"] });
    await screen.findByText("Rana Reviewer");

    expect(screen.queryByRole("tab", { name: "Security Events" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Login History" })).toBeNull();
    expect(ctx.requests.some((r) => r.url.includes("security-events") || r.url.includes("login-history"))).toBe(false);

    // General search's Security category is only a filter on /admin/audit/search
    await ctx.user.click(screen.getByRole("button", { name: /More Laboratory Identifiers/ }));
    await ctx.user.click(screen.getByRole("combobox", { name: "Action Category" }));
    await ctx.user.click(await screen.findByRole("option", { name: "Security" }));
    await ctx.user.click(screen.getByRole("button", { name: "Search Audit Trail" }));

    await waitFor(() => expect(ctx.requests.filter((r) => r.url === "/admin/audit/search")).toHaveLength(2));
    expect(ctx.requests[1]).toStrictEqual({
      method: "post",
      url: "/admin/audit/search",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: { Take: 25, ActionCategory: "Security" },
      responseType: undefined
    });
    expect(ctx.requests.some((r) => r.url.includes("security-events") || r.url.includes("login-history"))).toBe(false);
  });

  it("with System.ViewSecurityAudit, opens Security Events & Login History tabs, captures exact requests, and surfaces server 403 independently", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
    const ctx = mountAuditPage({ permissions: ["Audit.View", "System.ViewSecurityAudit"], deferAll: true });
    await waitFor(() => expect(ctx.pending).toHaveLength(1));
    ctx.pending[0].resolve(200, { data: { items: [SAMPLE_AUDIT_ITEM], nextCursor: null, hasMore: false } });
    await screen.findByText("Rana Reviewer");

    // Open Security Events tab -> GET /admin/audit/security-events
    await ctx.user.click(screen.getByRole("tab", { name: "Security Events" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(2));
    expect(ctx.requests[1]).toStrictEqual({
      method: "get",
      url: "/admin/audit/security-events",
      params: { take: 100, beforeId: null },
      headers: BEARER_HEADERS,
      body: undefined,
      responseType: undefined
    });
    const secPage: CursorPage<SecurityEventItem> = {
      items: [
        {
          id: 88,
          occurredAtUtc: "2026-11-10T10:00:00Z",
          eventCode: "RoleChanged",
          outcome: "Success",
          actorUserId: 1,
          actorIsSystem: false,
          targetUserId: 2,
          targetUsername: "janalyst",
          correlationId: null,
          ipAddress: "10.0.0.1",
          requestPath: "/api/users/2/role",
          source: "UserService",
          reason: "Promotion"
        }
      ],
      nextCursor: 87,
      hasMore: false
    };
    ctx.pending[1].resolve(200, { data: secPage });
    expect(await screen.findByText("RoleChanged")).toBeTruthy();

    // Open Login History tab -> GET /admin/audit/login-history; simulate server 403 denial
    await ctx.user.click(screen.getByRole("tab", { name: "Login History" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(3));
    expect(ctx.requests[2]).toStrictEqual({
      method: "get",
      url: "/admin/audit/login-history",
      params: { take: 100, beforeId: null },
      headers: BEARER_HEADERS,
      body: undefined,
      responseType: undefined
    });
    ctx.pending[2].resolve(403, { message: "Forbidden" });
    expect(
      await screen.findByText("Failed to load the security audit trail. You may not hold the System.ViewSecurityAudit permission.")
    ).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(
      screen.getByText("Failed to load the security audit trail. You may not hold the System.ViewSecurityAudit permission.")
    ).toBeTruthy();

    // Verify Login History also renders rows when server allows
    await ctx.user.click(screen.getByRole("tab", { name: "Security Events" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(4));
    ctx.pending[3].resolve(200, { data: secPage });
    await ctx.user.click(screen.getByRole("tab", { name: "Login History" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(5));
    const loginPage: CursorPage<LoginHistoryItem> = {
      items: [{ id: 12, userId: 2, username: "janalyst", success: false, failureReason: "InvalidCredentials", ipAddress: "10.0.0.9", timestamp: "2026-11-10T09:00:00Z" }],
      nextCursor: null,
      hasMore: false
    };
    ctx.pending[4].resolve(200, { data: loginPage });
    expect(await screen.findByText("InvalidCredentials")).toBeTruthy();
  });
});

describe("Row 57 — AuditSearchPage search, paging, export, empty & error states", () => {
  it("sends initial Take:25, applied PascalCase filters, BeforeId from nextCursor, exports last APPLIED filters without Take/BeforeId, cleans up URL, and skips download on refusal", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
    const ctx = mountAuditPage({ permissions: ["Audit.View"], deferAll: true });

    const createUrlSpy = vi.fn(() => "blob:audit-csv-1");
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: createUrlSpy, revokeObjectURL: revokeUrlSpy });
    const downloads: Array<{ href: string; download: string }> = [];
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options);
      if (tagName.toLowerCase() === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {
          downloads.push({
            href: (el as HTMLAnchorElement).getAttribute("href") ?? "",
            download: (el as HTMLAnchorElement).getAttribute("download") ?? ""
          });
        });
      }
      return el;
    }) as typeof document.createElement);

    // 1. Initial mount search: Take: 25
    await waitFor(() => expect(ctx.pending).toHaveLength(1));
    expect(ctx.requests[0]).toStrictEqual({
      method: "post",
      url: "/admin/audit/search",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: { Take: 25 },
      responseType: undefined
    });
    ctx.pending[0].resolve(200, { data: { items: [SAMPLE_AUDIT_ITEM], nextCursor: 500, hasMore: true } });
    await screen.findByText("Rana Reviewer");

    // 2. Apply filters and click Search
    await ctx.user.click(screen.getByRole("button", { name: /More Laboratory Identifiers/ }));
    await ctx.user.type(screen.getByRole("textbox", { name: "Sample Reference" }), "  SMP-77  ");
    await ctx.user.type(screen.getByRole("textbox", { name: "Reason contains" }), "  corrected  ");
    await ctx.user.click(screen.getByRole("button", { name: "Search Audit Trail" }));

    await waitFor(() => expect(ctx.pending).toHaveLength(2));
    expect(ctx.requests[1]).toStrictEqual({
      method: "post",
      url: "/admin/audit/search",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: {
        Take: 25,
        SampleReferenceNumber: "SMP-77",
        Reason: "corrected"
      },
      responseType: undefined
    });
    ctx.pending[1].resolve(200, { data: { items: [SAMPLE_AUDIT_ITEM], nextCursor: 500, hasMore: true } });
    await screen.findByText("Rana Reviewer");

    // 3. Page forward -> BeforeId: 500 from nextCursor
    await ctx.user.click(screen.getByRole("button", { name: "Go to next page" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(3));
    expect(ctx.requests[2]).toStrictEqual({
      method: "post",
      url: "/admin/audit/search",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: {
        Take: 25,
        BeforeId: 500,
        SampleReferenceNumber: "SMP-77",
        Reason: "corrected"
      },
      responseType: undefined
    });
    ctx.pending[2].resolve(200, {
      data: { items: [{ ...SAMPLE_AUDIT_ITEM, id: 499, userName: "Page Two Actor" }], nextCursor: null, hasMore: false }
    });
    await screen.findByText("Page Two Actor");

    // 4. Edit a filter WITHOUT applying it, then Export -> export must use LAST APPLIED filters and omit Take/BeforeId
    const reasonField = screen.getByRole("textbox", { name: "Reason contains" });
    await ctx.user.clear(reasonField);
    await ctx.user.type(reasonField, "UNAPPLIED-DRAFT");

    const exportBtn = screen.getByRole("button", { name: "Export CSV (max 50,000 rows)" });
    await ctx.user.click(exportBtn);

    await waitFor(() => expect(ctx.pending).toHaveLength(4));
    const expectedExportRequest = {
      method: "post",
      url: "/admin/audit/export",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: {
        SampleReferenceNumber: "SMP-77",
        Reason: "corrected"
      },
      responseType: "blob"
    };
    expect(ctx.requests[3]).toStrictEqual(expectedExportRequest);
    // Pending export state disables button and does not download yet
    expect(screen.getByRole("button", { name: "Exporting..." })).toHaveProperty("disabled", true);
    expect(createUrlSpy).not.toHaveBeenCalled();

    ctx.pending[3].resolve(200, "id,action\n501,Update\n");
    await waitFor(() => expect(revokeUrlSpy).toHaveBeenCalledWith("blob:audit-csv-1"));
    expect(downloads).toHaveLength(1);
    expect(downloads[0].href).toBe("blob:audit-csv-1");
    expect(downloads[0].download).toMatch(/^microlims-audit-trail-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(await screen.findByRole("button", { name: "Export CSV (max 50,000 rows)" })).toHaveProperty("disabled", false);

    // 5. Export refusal: full request + bearer, pending disabled, error persists and button re-enables with zero downloads
    await ctx.user.click(screen.getByRole("button", { name: "Export CSV (max 50,000 rows)" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(5));
    expect(ctx.requests[4]).toStrictEqual(expectedExportRequest);
    expect(screen.getByRole("button", { name: "Exporting..." })).toHaveProperty("disabled", true);

    ctx.pending[4].resolve(403, { message: "Forbidden" });
    expect(await screen.findByText("Failed to export the audit trail.")).toBeTruthy();
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Failed to export the audit trail.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export CSV (max 50,000 rows)" })).toHaveProperty("disabled", false);
  });

  it("renders empty state on empty items and error alert when search fails", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
    const ctx = mountAuditPage({ permissions: ["Audit.View"], deferAll: true });
    await waitFor(() => expect(ctx.pending).toHaveLength(1));
    ctx.pending[0].resolve(200, { data: { items: [], nextCursor: null, hasMore: false } });
    expect(await screen.findByText("No audit events found")).toBeTruthy();

    await ctx.user.click(screen.getByRole("button", { name: "Search Audit Trail" }));
    await waitFor(() => expect(ctx.pending).toHaveLength(2));
    expect(ctx.requests[1]).toStrictEqual({
      method: "post",
      url: "/admin/audit/search",
      params: undefined,
      headers: JSON_BEARER_HEADERS,
      body: { Take: 25 },
      responseType: undefined
    });
    ctx.pending[1].resolve(500, { message: "Database down" });
    expect(await screen.findByText("Failed to fetch audit records from the server.")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Failed to fetch audit records from the server.")).toBeTruthy();
  });
});

describe("Row 57 — AuditHistoryDialog", () => {
  it("defers GET /admin/audit with entityName & entityId, shows loading skeleton, distinguishes exact error + Retry from empty state, and checks retry headers", async () => {
    const requests: CapturedRequest[] = [];
    const pendingReads: Array<(status: number, data: unknown) => void> = [];
    const user = userEvent.setup();

    apiClient.defaults.adapter = async (config) => {
      requests.push({
        method: (config.method ?? "get").toLowerCase(),
        url: config.url ?? "",
        params: config.params,
        headers: { ...config.headers.toJSON() } as Record<string, string>,
        body: undefined
      });
      const reply = (status: number, data: unknown): AxiosResponse => ({
        config,
        data,
        status,
        statusText: String(status),
        headers: new AxiosHeaders()
      });
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pendingReads.push((status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Failed", undefined, config, undefined, response));
        });
      });
    };

    signInForTest(1);
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuditHistoryDialog open entityName="Sample" entityId={77} onClose={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findByRole("dialog");
    await waitFor(() => expect(requests).toHaveLength(1));
    const expectedAuditGet = {
      method: "get",
      url: "/admin/audit",
      params: { entityName: "Sample", entityId: 77 },
      headers: BEARER_HEADERS,
      body: undefined
    };
    expect(requests[0]).toStrictEqual(expectedAuditGet);
    // Loading skeleton shown while deferred read is pending; neither empty state nor entries shown
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: "Loading…" })).toBeTruthy();
    expect(within(screen.getByRole("dialog")).queryByText(/No audit log entries/i)).toBeNull();

    // Load failure shows exact server error + Retry, never "No audit log entries recorded"
    pendingReads[0](500, { message: "Audit service unavailable" });
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("Audit service unavailable");
    expect(within(screen.getByRole("dialog")).queryByText(/No audit log entries/i)).toBeNull();

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual(expectedAuditGet);
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: "Loading…" })).toBeTruthy();

    pendingReads[1](200, { data: [SAMPLE_AUDIT_ITEM] });
    expect(await within(screen.getByRole("dialog")).findByText("Rana Reviewer")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("Changed")).toBeTruthy();
  });
});
