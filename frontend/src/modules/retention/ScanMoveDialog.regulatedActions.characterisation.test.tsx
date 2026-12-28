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
  RetainedSampleDetailDto,
  RetainedSampleEventDto,
  RetainedSampleSummaryDto,
  StorageLocationDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RetainedSamplePage } from "./RetainedSamplePage";
import { type CustodyMoveKind, ScanMoveDialog } from "./ScanMoveDialog";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const sample: RetainedSampleSummaryDto = {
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

const loc: StorageLocationDto = {
  id: 2,
  code: "BX-01",
  name: "Box A",
  level: "Box",
  parentId: 1,
  parentCode: "RM-01",
  parentName: "Room 1",
  equipmentId: null,
  equipmentCode: null,
  equipmentStatus: null,
  gridRows: 2,
  gridColumns: 2,
  sectionId: 2,
  sectionName: "Phys",
  isActive: true,
  notes: null,
  occupiedCount: 0,
  version: 1,
  storageCondition: null
};

const locOther: StorageLocationDto = {
  ...loc,
  id: 3,
  code: "BX-02",
  name: "Box B",
  gridRows: null,
  gridColumns: null,
  sectionId: 3,
  sectionName: "Micro"
};

const baseEvent: RetainedSampleEventDto = {
  id: 501,
  kind: "Registered",
  actorUserId: 7,
  actorName: "Sam Section",
  occurredAtUtc: "2026-06-30T10:00:00Z",
  fromLocationId: null,
  fromLocationCode: null,
  fromPosition: null,
  toLocationId: 2,
  toLocationCode: "BX-01",
  toPosition: "A1",
  quantityDelta: 50,
  reason: "Initial",
  oosInvestigationId: null,
  oosNumber: null,
  fromUserId: null,
  toUserId: null,
  toSectionId: 2,
  purpose: null,
  correctsEventId: null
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

function installAdapter(initialSample: RetainedSampleSummaryDto = sample) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
  let currentSummary = initialSample;
  let currentDetail: RetainedSampleDetailDto = { summary: initialSample, events: [baseEvent] };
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
      gets.push(url);
      if (url === "/retention/locations") return Promise.resolve(reply(200, { data: [loc, locOther] }));
      if (url === "/org/my-sections" || url === "/org/sections") {
        return Promise.resolve(
          reply(200, {
            data: [
              { sectionId: 2, sectionCode: "PHYS", sectionName: "Phys", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
              { sectionId: 3, sectionCode: "MIC", sectionName: "Micro", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
            ]
          })
        );
      }
      if (url === "/retention/samples/10") {
        return Promise.resolve(reply(200, { data: currentDetail }));
      }
      if (url === "/retention/samples/out-too-long") {
        return Promise.resolve(reply(200, { data: [] }));
      }
      if (url.startsWith("/retention/samples")) {
        return Promise.resolve(reply(200, { data: { items: [currentSummary], totalCount: 1, page: 1, pageSize: 25 } }));
      }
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
    gets,
    setState: (summary: RetainedSampleSummaryDto, detail: RetainedSampleDetailDto) => {
      currentSummary = summary;
      currentDetail = detail;
    }
  };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderDialog(kind: CustodyMoveKind, initialSample: RetainedSampleSummaryDto | null = sample) {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.Manage", "Retention.Move"]));
  const onSuccess = vi.fn();
  const rendered = render(
    <PinnedLightTheme>
      <AuthProvider>
        <ScanMoveDialog open initialSample={initialSample} initialKind={kind} onClose={vi.fn()} onSuccess={onSuccess} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { onSuccess, ...rendered };
}

function renderConsumingPage() {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.View", "Retention.Manage", "Retention.Move"]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/retention/samples/10"]}>
          <Routes>
            <Route path="/retention/samples/:id" element={<RetainedSamplePage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("blocks custody moves with visible gate reason when DisposalRequested; negative control enables submit", async () => {
  const lockedNet = installAdapter();
  const { unmount } = renderDialog("TakenOut", { ...sample, status: "DisposalRequested" });
  const lockedDialog = within(await screen.findByRole("dialog"));
  await waitFor(() => {
    expect(lockedNet.gets).toContain("/retention/locations");
    expect(lockedNet.gets).toContain("/org/my-sections");
  });
  expect(await lockedDialog.findByText(/Disposal has been requested or completed/i)).toBeTruthy();
  expect(lockedDialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  expect(lockedNet.requests).toEqual([]);
  unmount();

  const openNet = installAdapter();
  renderDialog("TakenOut", sample);
  const openDialog = within(await screen.findByRole("dialog"));
  await waitFor(() => {
    expect(openNet.gets).toContain("/retention/locations");
    expect(openNet.gets).toContain("/org/my-sections");
  });
  expect(openDialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", false);
  expect(openNet.requests).toEqual([]);
});

it("put-away via RetainedSamplesPage sends exact POST with If-Match, keeps 60s refusal, checks retry, and renders refreshed location", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderConsumingPage();
  const history = within(await screen.findByRole("region", { name: "Custody history" }));
  expect(history.queryByRole("button", { name: "Move" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Move" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Move retained sample · RS-2026-00010" }));
  await waitFor(() =>
    expect((dialog.getByLabelText(/Or select destination location/i) as HTMLSelectElement).options.length).toBeGreaterThan(1)
  );
  await user.selectOptions(dialog.getByLabelText(/Or select destination location/i), "2");
  await user.clear(dialog.getByLabelText(/Grid position/i));
  await user.type(dialog.getByLabelText(/Grid position/i), "  B2  ");
  await user.type(dialog.getByLabelText(/Reason/i), "  shelf  ");
  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/put-away",
    body: { toLocationId: 2, toPosition: "B2", toSectionId: null, reason: "shelf" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Server refusal: grid slot occupied." });
  expect(await dialog.findByText("Server refusal: grid slot occupied.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Server refusal: grid slot occupied."))).toBe(false);
  expect(dialog.getByLabelText(/Grid position/i)).toHaveProperty("value", "  B2  ");
  expect(dialog.getByLabelText(/Reason/i)).toHaveProperty("value", "  shelf  ");

  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  const putAwaySummary: RetainedSampleSummaryDto = { ...sample, locationCode: "BX-99", position: "C4", version: 5 };
  const putAwayDetail: RetainedSampleDetailDto = {
    summary: putAwaySummary,
    events: [...[baseEvent], { ...baseEvent, id: 502, kind: "PutAway", toLocationCode: "BX-99", toPosition: "C4" }]
  };
  net.setState(putAwaySummary, putAwayDetail);
  net.pending[1].resolve(200, { data: putAwayDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findAllByText(/BX-99 \(C4\)/)).length).toBeGreaterThan(0);
});

it("take-out via RetainedSamplesPage sends exact POST with If-Match, keeps 60s refusal, checks retry, and renders refreshed Out status", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderConsumingPage();
  const history = within(await screen.findByRole("region", { name: "Custody history" }));
  expect(history.queryByRole("button", { name: "Move" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Move" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Move retained sample · RS-2026-00010" }));
  await waitFor(() => {
    expect(net.gets).toContain("/retention/locations");
    expect(net.gets).toContain("/org/my-sections");
  });
  await user.selectOptions(dialog.getByLabelText(/Custody movement/i), "TakenOut");
  await user.type(dialog.getByLabelText(/Reason/i), "  testing  ");
  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/take-out",
    body: { toLocationId: null, toPosition: null, toSectionId: null, reason: "testing" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(403, { message: "Server refusal: wrong section." });
  expect(await dialog.findByText("Server refusal: wrong section.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Server refusal: wrong section."))).toBe(false);
  expect(dialog.getByLabelText(/Reason/i)).toHaveProperty("value", "  testing  ");

  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  const outSummary: RetainedSampleSummaryDto = { ...sample, status: "Out", locationCode: "LAB-OUT", position: null, version: 5 };
  const outDetail: RetainedSampleDetailDto = {
    summary: outSummary,
    events: [baseEvent, { ...baseEvent, id: 503, kind: "TakenOut", toLocationCode: null, toPosition: null, reason: "testing" }]
  };
  net.setState(outSummary, outDetail);
  net.pending[1].resolve(200, { data: outDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Taken out")).toBeTruthy();
  expect(screen.getByText("LAB-OUT")).toBeTruthy();
});

it("return via RetainedSamplesPage sends exact POST with If-Match, checks retry + refreshed location; resolveScan sends read-like POST without If-Match", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter({ ...sample, status: "Out" });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderConsumingPage();
  const history = within(await screen.findByRole("region", { name: "Custody history" }));
  expect(history.queryByRole("button", { name: "Move" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Move" }));
  const returnDlg = within(await screen.findByRole("dialog", { name: "Move retained sample · RS-2026-00010" }));
  await waitFor(() => {
    expect(net.gets).toContain("/retention/locations");
    expect(net.gets).toContain("/org/my-sections");
  });
  await user.type(returnDlg.getByLabelText(/Reason/i), "back in box");
  await user.click(returnDlg.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/return",
    body: { toLocationId: 2, toPosition: "A1", toSectionId: null, reason: "back in box" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(returnDlg.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  expect(returnDlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Server refusal: sample not checked out." });
  expect(await returnDlg.findByText("Server refusal: sample not checked out.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(returnDlg.getByText("Server refusal: sample not checked out."))).toBe(false);
  expect(returnDlg.getByLabelText(/Reason/i)).toHaveProperty("value", "back in box");

  await user.click(returnDlg.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(returnDlg.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  const returnedSummary: RetainedSampleSummaryDto = { ...sample, status: "InStorage", locationCode: "BX-88", position: "D1", version: 5 };
  const returnedDetail: RetainedSampleDetailDto = {
    summary: returnedSummary,
    events: [baseEvent, { ...baseEvent, id: 504, kind: "Returned", toLocationCode: "BX-88", toPosition: "D1", reason: "back in box" }]
  };
  net.setState(returnedSummary, returnedDetail);
  net.pending[1].resolve(200, { data: returnedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findAllByText(/BX-88 \(D1\)/)).length).toBeGreaterThan(0);
  unmount();

  const net2 = installAdapter();
  renderDialog("Transferred", null);
  const transferDlg = within(await screen.findByRole("dialog"));
  await waitFor(() => {
    expect(net2.gets).toContain("/retention/locations");
    expect(net2.gets).toContain("/org/my-sections");
  });
  await user.type(transferDlg.getByLabelText(/Scan retained sample label/i), "RS:RS-2026-00010");
  await user.click(transferDlg.getAllByRole("button", { name: "Scan" })[0]);
  await waitFor(() => expect(net2.requests).toHaveLength(1));
  expect(net2.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/scan/resolve",
    body: { value: "RS:RS-2026-00010" },
    headers: authHeaders
  });
  expect(net2.requests[0].headers["If-Match"]).toBeUndefined();
  net2.pending[0].resolve(200, {
    data: {
      entityType: "RetainedSample",
      id: 10,
      code: "RS-2026-00010",
      displayName: "Paracetamol 500 mg",
      status: "InStorage",
      usable: true,
      blockedReason: null,
      navigationTarget: null
    }
  });
  await waitFor(() => expect(net2.gets).toContain("/retention/samples/10"));
  expect(await transferDlg.findByText("RS-2026-00010")).toBeTruthy();
});

it("transfer via RetainedSamplesPage sends exact POST with If-Match, checks retry, and renders refreshed destination section/location", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderConsumingPage();
  const history = within(await screen.findByRole("region", { name: "Custody history" }));
  expect(history.queryByRole("button", { name: "Move" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Move" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Move retained sample · RS-2026-00010" }));
  await user.selectOptions(dialog.getByLabelText(/Custody movement/i), "Transferred");
  await waitFor(() => expect((dialog.getByLabelText(/Destination laboratory/i) as HTMLSelectElement).options.length).toBeGreaterThan(1));
  await user.selectOptions(dialog.getByLabelText(/Destination laboratory/i), "3");
  await waitFor(() =>
    expect((dialog.getByLabelText(/Or select destination location/i) as HTMLSelectElement).options.length).toBeGreaterThan(1)
  );
  await user.selectOptions(dialog.getByLabelText(/Or select destination location/i), "3");
  await user.type(dialog.getByLabelText(/Reason/i), "cross section");
  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/transfer",
    body: { toLocationId: 3, toPosition: null, toSectionId: 3, reason: "cross section" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Server refusal: destination section inactive." });
  expect(await dialog.findByText("Server refusal: destination section inactive.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Server refusal: destination section inactive."))).toBe(false);
  expect(dialog.getByLabelText(/Reason/i)).toHaveProperty("value", "cross section");

  await user.click(dialog.getByRole("button", { name: "Record move" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Record move" })).toHaveProperty("disabled", true);
  const transferredSummary: RetainedSampleSummaryDto = { ...sample, sectionId: 3, locationId: 3, locationCode: "BX-77", position: null, version: 5 };
  const transferredDetail: RetainedSampleDetailDto = {
    summary: transferredSummary,
    events: [baseEvent, { ...baseEvent, id: 505, kind: "Transferred", toSectionId: 3, toLocationId: 3, toLocationCode: "BX-77", toPosition: null, reason: "cross section" }]
  };
  net.setState(transferredSummary, transferredDetail);
  net.pending[1].resolve(200, { data: transferredDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText(/Micro · BX-77/)).toBeTruthy();
  expect(screen.getByText("Transferred")).toBeTruthy();
});
