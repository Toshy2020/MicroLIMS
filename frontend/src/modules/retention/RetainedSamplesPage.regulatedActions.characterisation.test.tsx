import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { RetainedSampleDetailDto, RetainedSampleSummaryDto } from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RetainedSamplesPage } from "./RetainedSamplesPage";
import { RetainedSamplePage } from "./RetainedSamplePage";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const initialSample: RetainedSampleSummaryDto = {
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

const outTooLongSample: RetainedSampleSummaryDto = {
  ...initialSample,
  id: 11,
  number: "RS-2026-00011",
  status: "Out",
  lastCheckedOutAtUtc: "2026-07-01T23:59:30Z",
  lastCheckedOutByUserId: 9,
  lastCheckedOutByName: "Alice Analyst"
};

const initialDetail: RetainedSampleDetailDto = {
  summary: initialSample,
  events: [
    {
      id: 101,
      kind: "Registered",
      actorUserId: 7,
      actorName: "Sam Section",
      occurredAtUtc: "2026-07-01T23:59:40Z",
      fromLocationId: null,
      fromLocationCode: null,
      fromPosition: null,
      toLocationId: 2,
      toLocationCode: "BX-01",
      toPosition: "A1",
      quantityDelta: 50,
      reason: "Registered manually.",
      oosInvestigationId: null,
      oosNumber: null,
      fromUserId: null,
      toUserId: null,
      toSectionId: 2,
      purpose: null,
      correctsEventId: null
    }
  ]
};

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function installAdapter() {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let currentSummary = initialSample;
  let currentDetail = initialDetail;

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
    if (method === "post" && url === "/labels/status") {
      return Promise.resolve(reply(200, { data: [] }));
    }
    if (method === "get") {
      if (url === "/retention/samples") {
        return Promise.resolve(reply(200, { data: { items: [currentSummary], totalCount: 1, page: 1, pageSize: 25 } }));
      }
      if (url === "/retention/locations") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/retention/samples/out-too-long") return Promise.resolve(reply(200, { data: [outTooLongSample] }));
      if (url === "/org/sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      if (url === "/retention/samples/10") return Promise.resolve(reply(200, { data: currentDetail }));
      if (url === "/oos-investigations/for-sample/100") return Promise.resolve(reply(200, { data: [] }));
      throw new Error(`Unexpected GET ${url}`);
    }
    const body = config.data ? JSON.parse(config.data) : undefined;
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
    setState: (summary: RetainedSampleSummaryDto, detail: RetainedSampleDetailDto) => {
      currentSummary = summary;
      currentDetail = detail;
    }
  };
}

it("renders out-too-long and custody event timestamps with explicit UTC zone and updates quantity/dates only from server response", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-01T23:59:55Z"));
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  signInForTest(7);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.View", "Retention.Move", "Retention.Manage", "Oos.View"]));

  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/retention/samples"]}>
          <Routes>
            <Route path="/retention/samples" element={<RetainedSamplesPage />} />
            <Route path="/retention/samples/:id" element={<RetainedSamplePage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );

  // Near-midnight UTC checked-out timestamp and event timestamp keep explicit UTC suffix
  expect(await screen.findByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  await user.click((await screen.findAllByRole("link", { name: "RS-2026-00010" }))[0]);
  expect(await screen.findByText("01 Jul 2026, 23:59:40 UTC")).toBeTruthy();
  expect(screen.getAllByText("40 / 50 g").length).toBeGreaterThan(0);

  // Withdraw 5 g: action sits in record header (above custody history); quantity must NOT change optimistically while pending
  const historyRegion = within(screen.getByRole("region", { name: "Custody history" }));
  expect(historyRegion.queryByRole("button", { name: "Withdraw" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Withdraw" }));
  const dlg = within(await screen.findByRole("dialog", { name: /Withdraw from RS-2026-00010/i }));
  await user.type(dlg.getByLabelText(/Quantity to withdraw/i), "5");
  await user.type(dlg.getByLabelText(/Purpose \/ Reason/i), "Retest portion");
  await user.click(dlg.getByRole("button", { name: "Record withdrawal" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/withdraw",
    body: { quantity: 5, reason: "Retest portion", oosInvestigationId: null },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dlg.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();
  expect(screen.queryByText("31.25 / 50 g")).toBeNull();
  expect(screen.queryByText("04 Mar 2031")).toBeNull();

  // Non-derivable server values (40 - 5 would be 35; server returns 31.25, Out, 2031-03-04, -8.75)
  const updatedSummary: RetainedSampleSummaryDto = {
    ...initialSample,
    remainingQuantity: 31.25,
    status: "Out",
    retentionEndDate: "2031-03-04",
    version: 5
  };
  const updatedDetail: RetainedSampleDetailDto = {
    summary: updatedSummary,
    events: [
      ...initialDetail.events,
      {
        ...initialDetail.events[0],
        id: 102,
        kind: "Withdrawn",
        occurredAtUtc: "2026-07-02T00:00:05Z",
        quantityDelta: -8.75,
        reason: "Retest portion",
        purpose: "Retest portion"
      }
    ]
  };
  net.setState(updatedSummary, updatedDetail);
  net.pending[0].resolve(200, { data: updatedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findAllByText("31.25 / 50 g")).length).toBeGreaterThan(0);
  expect(screen.getAllByText("04 Mar 2031").length).toBeGreaterThan(0);
  expect(screen.getByText("-8.75")).toBeTruthy();
  expect(screen.getByText("02 Jul 2026, 00:00:05 UTC")).toBeTruthy();
});
