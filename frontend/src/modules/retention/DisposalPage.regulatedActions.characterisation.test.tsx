import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type {
  DisposalRequestDetailDto,
  DisposalRequestSummaryDto,
  RetainedSampleSummaryDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { DisposalPage } from "./DisposalPage";
import { DisposalRequestPage } from "./DisposalRequestPage";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const dueSample: RetainedSampleSummaryDto = {
  id: 10,
  number: "RS-2026-00010",
  sampleId: 100,
  sampleReferenceNumber: "FP-2026-0100",
  sampleCategory: "FinishedProduct",
  itemName: "Paracetamol 500 mg",
  batchNumber: "B-42",
  controlNumber: "CTRL-10",
  initialQuantity: 50,
  remainingQuantity: 40,
  unit: "g",
  locationId: 2,
  locationCode: "BX-01",
  locationName: "Box A",
  position: "A1",
  status: "InStorage",
  retentionEndDate: "2027-06-30",
  lastCheckedOutAtUtc: null,
  lastCheckedOutByUserId: null,
  lastCheckedOutByName: null,
  createdAtUtc: "2026-06-30T10:00:00Z",
  version: 4,
  sectionId: 2
};

const draftSummary: DisposalRequestSummaryDto = {
  id: 30,
  number: "DR-2026-0001",
  sectionId: 2,
  status: "Draft",
  requestedByUserId: null,
  approvedByUserId: null,
  version: 1
};
const requestedSummary: DisposalRequestSummaryDto = {
  ...draftSummary,
  status: "Requested",
  requestedByUserId: 77,
  version: 2
};
const approvedSummary: DisposalRequestSummaryDto = {
  ...requestedSummary,
  status: "Approved",
  approvedByUserId: 88,
  version: 3
};

function makeDetail(
  summary: DisposalRequestSummaryDto,
  meanings: Record<string, string> = {
    DisposalRequested: "Disposal requested (server)",
    DisposalApproved: "Disposal approved (server)"
  }
): DisposalRequestDetailDto {
  return {
    summary,
    items: [
      {
        retainedSampleId: 10,
        sampleReferenceNumber: "FP-2026-0100",
        itemName: "Paracetamol 500 mg",
        batchNumber: "B-42",
        remainingQuantity: 40,
        unit: "g",
        retentionEndDate: "2027-06-30",
        locationCode: "BX-01",
        position: "A1",
        number: "RS-2026-00010",
        removedReason: null,
        disposedAtUtc: null,
        disposedByUserId: null,
        method: null
      }
    ],
    signatures:
      summary.status === "Draft"
        ? []
        : [
            {
              id: 1,
              signer: "Req User",
              signedAtUtc: "2026-07-01T23:59:30Z",
              meaning: "DisposalRequested",
              meaningText: "Disposal requested (server)",
              comment: "req reason"
            },
            ...(summary.status === "Approved" || summary.status === "Closed"
              ? [
                  {
                    id: 2,
                    signer: "QA User",
                    signedAtUtc: "2026-07-02T00:05:00Z",
                    meaning: "DisposalApproved" as const,
                    meaningText: "Disposal approved (server)",
                    comment: "app reason"
                  }
                ]
              : [])
          ],
    signatureMeanings: meanings
  };
}

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

function installAdapter(opts: {
  detail: DisposalRequestDetailDto | null;
  due?: RetainedSampleSummaryDto[];
  requests?: DisposalRequestSummaryDto[];
}) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let currentDetail = opts.detail;
  let currentDue = opts.due ?? [dueSample];
  let currentList = opts.requests ?? (currentDetail ? [currentDetail.summary] : []);

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    if (method === "get") {
      if (url === "/retention/disposal/due") return Promise.resolve(reply(200, { data: currentDue }));
      if (url.startsWith("/retention/disposal/requests/")) return Promise.resolve(reply(200, { data: currentDetail }));
      if (url === "/retention/disposal/requests") {
        return Promise.resolve(reply(200, { data: { items: currentList, totalCount: currentList.length, page: 1, pageSize: 25 } }));
      }
      if (url === "/org/sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "PHYS", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      throw new Error(`Unexpected GET ${url}`);
    }
    const body = config.data ? JSON.parse(config.data) : undefined;
    if (url === "/retention/scan/resolve") {
      requests.push({ method, url, body, headers: { ...config.headers.toJSON() } });
      return Promise.resolve(
        reply(200, {
          data: {
            entityType: "RetainedSample",
            id: 10,
            code: "RS-2026-00010",
            displayName: "RS-2026-00010 — Paracetamol",
            status: "DisposalRequested",
            usable: true,
            blockedReason: null,
            navigationTarget: "/retention/samples?id=10"
          }
        })
      );
    }
    requests.push({ method, url, body, headers: { ...config.headers.toJSON() } });
    return new Promise((resolve, reject) => {
      pending.push({
        resolve: (status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        }
      });
    });
  };
  return {
    requests,
    pending,
    setDetail: (d: DisposalRequestDetailDto | null) => {
      currentDetail = d;
    },
    setDue: (d: RetainedSampleSummaryDto[]) => {
      currentDue = d;
    },
    setList: (l: DisposalRequestSummaryDto[]) => {
      currentList = l;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage(
  path = "/retention/disposal?requestId=30",
  permissions: string[] = ["Retention.View", "Retention.Manage", "Retention.ApproveDisposal", "Retention.Move"],
  actorId = 7
) {
  signInForTest(actorId);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/retention/disposal" element={<DisposalPage />} />
            <Route path="/retention/disposal/:requestId" element={<DisposalRequestPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("create disposal request sends POST without If-Match, stays pending until resolved, displays retentionEndDate and server-returned number", async () => {
  const net = installAdapter({ detail: null, due: [dueSample], requests: [] });
  const user = userEvent.setup();
  renderPage("/retention/disposal");
  expect(await screen.findByText("30 Jun 2027")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "New disposal request" }));
  const dialog = within(await screen.findByRole("dialog", { name: "New disposal request" }));
  expect(dialog.getByRole("button", { name: "Create disposal request" })).toHaveProperty("disabled", true);
  await waitFor(() => expect((dialog.getByLabelText(/Laboratory section/i) as HTMLSelectElement).options.length).toBeGreaterThan(1));
  await user.selectOptions(dialog.getByLabelText(/Laboratory section/i), "2");
  expect(dialog.getByRole("button", { name: "Create disposal request" })).toHaveProperty("disabled", false);
  await user.click(dialog.getByRole("button", { name: "Create disposal request" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests",
    body: { sectionId: 2, retainedSampleIds: null },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dialog.getByRole("button", { name: "Create disposal request" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "DR-2031-0099" })).toBeNull();

  const serverCreated = makeDetail({ ...draftSummary, id: 99, number: "DR-2031-0099" });
  net.setDetail(serverCreated);
  net.setList([serverCreated.summary]);
  net.pending[0].resolve(200, { data: serverCreated });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New disposal request" })).toBeNull());
  expect(await screen.findByRole("heading", { name: "DR-2031-0099" })).toBeTruthy();
});

it("add selected due items and remove draft item send exact If-Match writes, keep 60s refusals, enforce pending, and wait for post-resolve state", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter({
    detail: makeDetail(draftSummary),
    requests: [draftSummary],
    due: [{ ...dueSample, id: 12, number: "RS-2026-00012" }]
  });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });

  await user.click(screen.getByRole("button", { name: "Add samples" }));
  await user.click(await screen.findByRole("checkbox", { name: /Select RS-2026-00012 for disposal/i }));
  await user.click(screen.getByRole("button", { name: "Add selected to DR-2026-0001" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/items",
    body: { retainedSampleIds: [12] },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(screen.getByRole("button", { name: "Add selected to DR-2026-0001" })).toHaveProperty("disabled", true);

  // Refusal kept 60s with checkbox still checked
  net.pending[0].resolve(400, { message: "Sample is no longer due." });
  expect(await screen.findByText("Sample is no longer due.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(screen.getByText("Sample is no longer due."))).toBe(false);
  expect(screen.getByRole("checkbox", { name: /Select RS-2026-00012 for disposal/i })).toHaveProperty("checked", true);

  // Retry add -> full request check -> pending -> 200 closes the window and refreshes detail with server item
  await user.click(screen.getByRole("button", { name: "Add selected to DR-2026-0001" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/items",
    body: { retainedSampleIds: [12] },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(screen.getByRole("button", { name: "Add selected to DR-2026-0001" })).toHaveProperty("disabled", true);
  const updatedAfterAdd: DisposalRequestDetailDto = {
    ...makeDetail({ ...draftSummary, version: 2 }),
    items: [
      ...makeDetail({ ...draftSummary, version: 2 }).items,
      {
        retainedSampleId: 12,
        sampleReferenceNumber: "FP-2026-0100",
        itemName: "Paracetamol 500 mg",
        batchNumber: "B-42",
        remainingQuantity: 40,
        unit: "g",
        retentionEndDate: "2027-06-30",
        locationCode: "BX-01",
        position: "A1",
        number: "RS-2026-00012",
        removedReason: null,
        disposedAtUtc: null,
        disposedByUserId: null,
        method: null
      }
    ]
  };
  net.setDetail(updatedAfterAdd);
  net.pending[1].resolve(200, { data: updatedAfterAdd });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("RS-2026-00012")).toBeTruthy();

  // Remove item -> pending -> 400 refusal kept 60s -> retry -> 200 refreshes items
  await user.click(await screen.findByRole("button", { name: /Row actions for 10/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Remove item" }));
  const confirm1 = within(await screen.findByRole("alertdialog", { name: "Remove item" }));
  await user.click(confirm1.getByRole("button", { name: /Confirm/i }));
  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "delete",
    url: "/retention/disposal/requests/30/items/10",
    body: undefined,
    headers: { Accept: stdHeaders.Accept, Authorization: stdHeaders.Authorization, "If-Match": '"2"' }
  });
  expect(confirm1.getByRole("button", { name: /Confirm/i })).toHaveProperty("disabled", true);
  expect(confirm1.getByRole("progressbar")).toBeTruthy();

  net.pending[2].resolve(400, { message: "Cannot remove item from locked draft." });
  expect(await screen.findByText("Cannot remove item from locked draft.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(screen.getByText("Cannot remove item from locked draft."))).toBe(false);

  await user.click(await screen.findByRole("button", { name: /Row actions for 10/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Remove item" }));
  const confirm2 = within(await screen.findByRole("alertdialog", { name: "Remove item" }));
  await user.click(confirm2.getByRole("button", { name: /Confirm/i }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual({
    method: "delete",
    url: "/retention/disposal/requests/30/items/10",
    body: undefined,
    headers: { Accept: stdHeaders.Accept, Authorization: stdHeaders.Authorization, "If-Match": '"2"' }
  });
  expect(confirm2.getByRole("button", { name: /Confirm/i })).toHaveProperty("disabled", true);
  const afterRemove = { ...updatedAfterAdd, items: [], summary: { ...draftSummary, version: 3 } };
  net.setDetail(afterRemove);
  net.pending[3].resolve(200, { data: afterRemove });
  await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Remove item" })).toBeNull());
  expect(await screen.findByText("No retained samples in this disposal request.")).toBeTruthy();
});

it("request disposal enforces required reason, checks server meaning & password paste, keeps 60s 400 refusal, and shows server signature on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-01T23:59:30Z"));
  const net = installAdapter({ detail: makeDetail(draftSummary), requests: [draftSummary] });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });

  expect(screen.getByRole("button", { name: "Sign disposal request" })).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/Request reason/i), "   ");
  expect(screen.getByRole("button", { name: "Sign disposal request" })).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/Request reason/i), "ready now  ");
  expect(screen.getByRole("button", { name: "Sign disposal request" })).toHaveProperty("disabled", false);
  await user.click(screen.getByRole("button", { name: "Sign disposal request" }));

  const sig = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(sig.getByText("Disposal requested (server)")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("pasted-pass");
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "pasted-pass");
  await user.click(sig.getByRole("button", { name: /^Sign and (request|approve) \(/ }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/request",
    body: { password: "pasted-pass", reason: "ready now" },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  net.pending[0].resolve(400, { message: "Server refusal: wrong password." });
  expect(await sig.findByText("Server refusal: wrong password.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Server refusal: wrong password."))).toBe(false);
  expect(screen.getByLabelText(/Request reason/i)).toHaveProperty("value", "   ready now  ");
  expect(net.requests).toHaveLength(1);

  await user.type(sig.getByLabelText(/^Password/), "good-pass");
  await user.click(sig.getByRole("button", { name: /^Sign and (request|approve) \(/ }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/request",
    body: { password: "good-pass", reason: "ready now" },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const requestedDetail = makeDetail({ ...requestedSummary, requestedByUserId: 7 });
  net.setDetail(requestedDetail);
  net.pending[1].resolve(200, { data: requestedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull());
  expect(await screen.findByText("Req User")).toBeTruthy();
  expect(screen.getByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal requested (server)")).toBeTruthy();
});

it("request disposal and approve disposal block Sign when server signature meaning is missing", async () => {
  const net1 = installAdapter({ detail: makeDetail(draftSummary, {}), requests: [draftSummary] });
  const user = userEvent.setup();
  const { unmount } = renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  await user.type(screen.getByLabelText(/Request reason/i), "ready");
  await user.click(screen.getByRole("button", { name: "Sign disposal request" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(sig1.getByText("The recorded signature statement is unavailable. Close and reload before signing.")).toBeTruthy();
  await user.type(sig1.getByLabelText(/^Password/), "secret");
  expect(sig1.getByRole("button", { name: /^Sign and (request|approve) \(/ })).toHaveProperty("disabled", true);
  expect(net1.requests).toHaveLength(0);
  unmount();

  const net2 = installAdapter({
    detail: makeDetail(requestedSummary, { DisposalRequested: "Disposal requested (server)" }),
    requests: [requestedSummary]
  });
  renderPage("/retention/disposal?requestId=30", ["Retention.View", "Retention.ApproveDisposal"], 7);
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  await user.type(screen.getByLabelText(/Approval reason/i), "ok");
  await user.click(screen.getByRole("button", { name: /^Approve disposal/u }));
  const sig2 = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(sig2.getByText("The recorded signature statement is unavailable. Close and reload before signing.")).toBeTruthy();
  await user.type(sig2.getByLabelText(/^Password/), "secret");
  expect(sig2.getByRole("button", { name: /^Sign and (request|approve) \(/ })).toHaveProperty("disabled", true);
  expect(net2.requests).toHaveLength(0);
});

it("GMP RISK (pinned): approve disposal hides control when requestedByUserId matches signed-in actor", async () => {
  const selfRequested = makeDetail({ ...requestedSummary, requestedByUserId: 7 });
  const net = installAdapter({ detail: selfRequested, requests: [selfRequested.summary] });
  renderPage("/retention/disposal?requestId=30", ["Retention.View", "Retention.ApproveDisposal"], 7);
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  expect(screen.getByText(/requester cannot approve this disposal request/i)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Approve disposal/u })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /Mark RS-2026-00010 for removal/i })).toBeNull();
  expect(net.requests).toEqual([]);
});

it("approve disposal exercises same-actor SoD via stale display + authoritative record, then independent actor 200 manifestation and UTC", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-02T00:00:30Z"));
  // Stale display shows requestedByUserId: 77 so actor 7 can submit, while authoritative record is owned by actor 7
  const staleDisplay = makeDetail({ ...requestedSummary, requestedByUserId: 77 });
  const net = installAdapter({ detail: staleDisplay, requests: [staleDisplay.summary] });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderPage("/retention/disposal?requestId=30", ["Retention.View", "Retention.ApproveDisposal"], 7);
  await screen.findByRole("heading", { name: "DR-2026-0001" });

  // Signature manifestation for existing request signature shows signer, UTC time with zone, and meaning
  expect(screen.getByText("Req User")).toBeTruthy();
  expect(screen.getByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal requested (server)")).toBeTruthy();

  expect(screen.getByRole("button", { name: /^Approve disposal/u })).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/Approval reason/i), "  ok to dispose  ");
  expect(screen.getByRole("button", { name: /^Approve disposal/u })).toHaveProperty("disabled", false);

  await user.click(await screen.findByRole("checkbox", { name: /Mark RS-2026-00010 for removal/i }));
  // Removal reason required once checked
  expect(screen.getByRole("button", { name: /^Approve disposal/u })).toHaveProperty("disabled", true);
  await user.type(await screen.findByLabelText(/Removal reason for RS-2026-00010/i), "   ");
  expect(screen.getByRole("button", { name: /^Approve disposal/u })).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/Removal reason for RS-2026-00010/i), "damaged  ");
  expect(screen.getByRole("button", { name: /^Approve disposal/u })).toHaveProperty("disabled", false);

  await user.click(screen.getByRole("button", { name: /^Approve disposal/u }));
  const sig = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(document.activeElement).toBe(sig.getByRole("button", { name: "Cancel" }));
  expect(sig.getByText("Disposal approved (server)")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("qa-pass");
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "qa-pass");
  await user.click(sig.getByRole("button", { name: /^Sign and (request|approve) \(/ }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/approve",
    body: { password: "qa-pass", reason: "ok to dispose", removals: [{ retainedSampleId: 10, reason: "damaged" }] },
    headers: { ...stdHeaders, "If-Match": '"2"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  // Authoritative same-actor (7 === 7) SoD refusal maps BusinessRuleException to 400
  net.pending[0].resolve(400, { message: "The requester cannot approve this disposal request." });
  expect(await sig.findByText("The requester cannot approve this disposal request.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("The requester cannot approve this disposal request."))).toBe(false);
  expect(screen.getByLabelText(/Approval reason/i)).toHaveProperty("value", "  ok to dispose  ");
  expect(screen.getByLabelText(/Removal reason for RS-2026-00010/i)).toHaveProperty("value", "   damaged  ");
  expect(net.requests).toHaveLength(1);
  unmount();

  // Independent approver (actor 88 !== requester 77): wrong-password 400 refusal, then full-request retry -> 200 manifestation
  const netIndep = installAdapter({ detail: staleDisplay, requests: [staleDisplay.summary] });
  renderPage("/retention/disposal?requestId=30", ["Retention.View", "Retention.ApproveDisposal"], 88);
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  await user.type(screen.getByLabelText(/Approval reason/i), "  ok to dispose  ");
  await user.click(await screen.findByRole("checkbox", { name: /Mark RS-2026-00010 for removal/i }));
  await user.type(await screen.findByLabelText(/Removal reason for RS-2026-00010/i), "damaged  ");
  await user.click(screen.getByRole("button", { name: /^Approve disposal/u }));
  const sigIndep = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  await user.type(sigIndep.getByLabelText(/^Password/), "qa-bad");
  await user.click(sigIndep.getByRole("button", { name: /^Sign and (request|approve) \(/ }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(1));
  netIndep.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await sigIndep.findByText("Invalid signing password.")).toBeTruthy();

  await user.type(sigIndep.getByLabelText(/^Password/), "qa-pass-2");
  await user.click(sigIndep.getByRole("button", { name: /^Sign and (request|approve) \(/ }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(2));
  expect(netIndep.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/approve",
    body: { password: "qa-pass-2", reason: "ok to dispose", removals: [{ retainedSampleId: 10, reason: "damaged" }] },
    headers: { ...stdHeaders, "If-Match": '"2"' }
  });
  expect(sigIndep.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const approvedWithRemoval: DisposalRequestDetailDto = {
    ...makeDetail({ ...approvedSummary, status: "Closed", version: 3 }),
    items: [
      {
        retainedSampleId: 10,
        sampleReferenceNumber: "FP-2026-0100",
        itemName: "Paracetamol 500 mg",
        batchNumber: "B-42",
        remainingQuantity: 40,
        unit: "g",
        retentionEndDate: "2027-06-30",
        locationCode: "BX-01",
        position: "A1",
        number: "RS-2026-00010",
        removedReason: "damaged",
        disposedAtUtc: null,
        disposedByUserId: null,
        method: null
      }
    ]
  };
  netIndep.setDetail(approvedWithRemoval);
  netIndep.pending[1].resolve(200, { data: approvedWithRemoval });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull());
  expect(await screen.findByText("QA User")).toBeTruthy();
  expect(screen.getByText("02 Jul 2026, 00:05:00 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal approved (server)")).toBeTruthy();
  expect(screen.getByText("Removed")).toBeTruthy();
});

it("dispose item enforces method <= 1000 & 60s refusal, supports B1 scan and retainedSampleId fallback, shows full manifestations and UTC", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-02T23:59:50Z"));
  const net = installAdapter({ detail: makeDetail(approvedSummary), requests: [approvedSummary] });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  expect(screen.getByText("30 Jun 2027")).toBeTruthy();
  expect(screen.queryByText("2027-06-30")).toBeNull();

  // Approved view shows both signature manifestations (signer + UTC + meaning)
  expect(screen.getByText("Req User")).toBeTruthy();
  expect(screen.getByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal requested (server)")).toBeTruthy();
  expect(screen.getByText("QA User")).toBeTruthy();
  expect(screen.getByText("02 Jul 2026, 00:05:00 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal approved (server)")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: /^Dispose samples/u }));
  const dlg = within(await screen.findByRole("dialog", { name: "Dispose sample · DR-2026-0001" }));

  await user.type(dlg.getByLabelText(/Scan retained sample label/i), "RS:RS-2026-00010");
  await user.click(dlg.getByRole("button", { name: "Scan" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/scan/resolve",
    body: { value: "RS:RS-2026-00010" },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(await dlg.findByText(/Resolved: RS-2026-00010/)).toBeTruthy();

  expect(dlg.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);
  await user.type(dlg.getByLabelText(/Disposal method/i), "   ");
  expect(dlg.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);

  // Method > 1000 chars sent to server and refused with 400 kept 60s
  const overLimit = "M".repeat(1001);
  await user.clear(dlg.getByLabelText(/Disposal method/i));
  await user.click(dlg.getByLabelText(/Disposal method/i));
  await user.paste(overLimit);
  expect(dlg.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", false);
  await user.click(dlg.getByRole("button", { name: "Dispose sample" }));

  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/dispose-item",
    body: { method: overLimit, scan: "RS:RS-2026-00010", retainedSampleId: null },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();
  net.pending[0].resolve(400, { message: "Enter a disposal method of up to 1,000 characters." });
  expect(await dlg.findByText("Enter a disposal method of up to 1,000 characters.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Enter a disposal method of up to 1,000 characters."))).toBe(false);
  expect(dlg.getByLabelText(/Disposal method/i)).toHaveProperty("value", overLimit);

  const exactMethod = "M".repeat(1000);
  await user.clear(dlg.getByLabelText(/Disposal method/i));
  await user.click(dlg.getByLabelText(/Disposal method/i));
  await user.paste(`  ${exactMethod}  `);
  await user.click(dlg.getByRole("button", { name: "Dispose sample" }));

  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/dispose-item",
    body: { method: exactMethod, scan: "RS:RS-2026-00010", retainedSampleId: null },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  const closedDetail: DisposalRequestDetailDto = {
    ...makeDetail({ ...approvedSummary, status: "Closed", version: 4 }),
    items: [
      {
        retainedSampleId: 10,
        sampleReferenceNumber: "FP-2026-0100",
        itemName: "Paracetamol 500 mg",
        batchNumber: "B-42",
        remainingQuantity: 40,
        unit: "g",
        retentionEndDate: "2027-06-30",
        locationCode: "BX-01",
        position: "A1",
        number: "RS-2026-00010",
        removedReason: null,
        disposedAtUtc: "2026-07-02T23:59:45Z",
        disposedByUserId: 7,
        method: exactMethod
      }
    ]
  };
  net.setDetail(closedDetail);
  net.pending[1].resolve(200, { data: closedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Dispose sample · DR-2026-0001" })).toBeNull());
  expect(await screen.findByText("02 Jul 2026, 23:59:45 UTC")).toBeTruthy();
  expect(screen.getByText(/All items in this request are disposed or removed/i)).toBeTruthy();
  unmount();

  // Fallback select by retainedSampleId sends scan: null, retainedSampleId: 10
  const net2 = installAdapter({ detail: makeDetail(approvedSummary), requests: [approvedSummary] });
  renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  await user.click(screen.getByRole("button", { name: /^Dispose samples/u }));
  const dlg2 = within(await screen.findByRole("dialog", { name: "Dispose sample · DR-2026-0001" }));
  await user.selectOptions(dlg2.getByLabelText(/Or select approved sample/i), "10");
  await user.type(dlg2.getByLabelText(/Disposal method/i), "Autoclave");
  await user.click(dlg2.getByRole("button", { name: "Dispose sample" }));
  await waitFor(() => expect(net2.requests).toHaveLength(1));
  expect(net2.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/dispose-item",
    body: { method: "Autoclave", scan: null, retainedSampleId: 10 },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(dlg2.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);
  net2.setDetail(closedDetail);
  net2.pending[0].resolve(200, { data: closedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Dispose sample · DR-2026-0001" })).toBeNull());
  expect(await screen.findByText("02 Jul 2026, 23:59:45 UTC")).toBeTruthy();
});

it("cancel disposal enforces 1000/1001 trimmed reason, sends If-Match, enforces pending, keeps 60s refusal, and updates on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter({ detail: makeDetail(draftSummary), requests: [draftSummary] });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await screen.findByRole("heading", { name: "DR-2026-0001" });
  await user.click(screen.getByRole("button", { name: "Cancel request" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Cancel request" }));
  expect(dlg.getByRole("button", { name: "Cancel request" })).toHaveProperty("disabled", true);
  await user.type(dlg.getByLabelText(/^Reason/i), "   ");
  expect(dlg.getByRole("button", { name: "Cancel request" })).toHaveProperty("disabled", true);
  const overReason = "C".repeat(1001);
  await user.clear(dlg.getByLabelText(/^Reason/i));
  await user.click(dlg.getByLabelText(/^Reason/i));
  await user.paste(overReason);
  await user.click(dlg.getByRole("button", { name: "Cancel request" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/cancel",
    body: { reason: overReason },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(dlg.getByRole("button", { name: "Cancel request" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();
  net.pending[0].resolve(400, { message: "Enter a reason of up to 1,000 characters." });
  expect(await dlg.findByText("Enter a reason of up to 1,000 characters.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Enter a reason of up to 1,000 characters."))).toBe(false);
  expect(dlg.getByLabelText(/^Reason/i)).toHaveProperty("value", overReason);

  const exactReason = "C".repeat(1000);
  await user.clear(dlg.getByLabelText(/^Reason/i));
  await user.click(dlg.getByLabelText(/^Reason/i));
  await user.paste(`  ${exactReason}  `);
  await user.click(dlg.getByRole("button", { name: "Cancel request" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/disposal/requests/30/cancel",
    body: { reason: exactReason },
    headers: { ...stdHeaders, "If-Match": '"1"' }
  });
  expect(dlg.getByRole("button", { name: "Cancel request" })).toHaveProperty("disabled", true);
  const cancelledDetail = makeDetail({ ...draftSummary, status: "Cancelled", version: 2 });
  net.setDetail(cancelledDetail);
  net.setList([cancelledDetail.summary]);
  net.pending[1].resolve(200, { data: cancelledDetail });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cancel request" })).toBeNull());
  expect((await screen.findAllByText("Cancelled")).length).toBeGreaterThan(0);
});
