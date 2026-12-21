import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type {
  RetainedSampleSummaryDto,
  RetentionSectionOptionDto,
  StorageLocationDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SampleSummaryDialog } from "../testingWorkspace/SampleSummaryDialog";
import type { SampleSectionSummaryDetail, SampleSummary } from "../testingWorkspace/types/sampleSummaryTypes";
import { RegisterRetainedPortionDialog } from "./RegisterRetainedPortionDialog";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const sectionSummary: SampleSectionSummaryDetail = {
  sectionId: 2,
  sectionCode: "PHYS",
  sectionName: "Phys",
  status: "UnderReview",
  canView: true,
  reviewedByName: null,
  reviewedAt: null,
  approvedByName: null,
  approvedAt: null,
  approvalDecision: null,
  certificateRemarks: null,
  coaAvailable: false,
  closedByName: null,
  closedAt: null,
  closeReason: null, signatures: []
};

const sampleSummary: SampleSummary = {
  sampleId: 100,
  version: 9,
  referenceNumber: "FP-2026-0100",
  category: "FinishedProduct",
  displayName: "Paracetamol 500 mg",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "B-42",
  grade: null,
  retentionQuantity: null,
  retentionQuantityUnit: null,
  controlNumber: "CTRL-10",
  status: "UnderReview",
  statusDisplay: "Under review",
  receivedByName: "Receiver",
  receivedAt: "2026-11-01T09:00:00Z",
  sampledBy: "Analyst",
  sampleQuantity: "500 g",
  mfgDate: null,
  expDate: null,
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  reviewedByName: null,
  reviewedAt: null,
  approvedByName: null,
  approvedAt: null,
  approvalDecision: null,
  certificateRemarks: null,
  preparation: null,
  signatures: [],
  testOrders: [],
  timeline: [],
  sections: [sectionSummary],
  overallStatus: "InProgress",
  combinedCoaAvailable: false,
  allSectionsVisible: true,
  certificate: {
    sample: { matrix: null, simple: null, supportingRows: [], complies: false, conclusionText: "", resultDate: null },
    sections: []
  },
  reviewSignature: undefined,
  decisionSignatures: {}
};

const griddedBox: StorageLocationDto = {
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
  gridRows: 8,
  gridColumns: 12,
  sectionId: 2,
  sectionName: "Phys",
  isActive: true,
  notes: null,
  occupiedCount: 0,
  version: 1,
  storageCondition: null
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

function installAdapter(writableSections: RetentionSectionOptionDto[] = [{ id: 2, code: "PHYS", name: "Phys" }]) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let registeredSummary: RetainedSampleSummaryDto | null = null;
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
      if (url === "/samples/100/summary") return Promise.resolve(reply(200, { data: sampleSummary }));
      if (url === "/actions/sample/100") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/oos-investigations/for-sample/100") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/evidence-photos/sample/100") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/retention/samples/by-sample/100") return Promise.resolve(reply(200, { data: registeredSummary }));
      if (url === "/retention/samples/writable-sections/100") return Promise.resolve(reply(200, { data: writableSections }));
      if (url === "/retention/locations") return Promise.resolve(reply(200, { data: [griddedBox] }));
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
    setRegistered: (s: RetainedSampleSummaryDto | null) => {
      registeredSummary = s;
    }
  };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderDialog() {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.Move", "Retention.View"]));
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  const rendered = render(
    <PinnedLightTheme>
      <AuthProvider>
        <RegisterRetainedPortionDialog
          open
          sampleId={100}
          sampleRef="FP-2026-0100"
          sections={[sectionSummary]}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { onSuccess, onClose, ...rendered };
}

function renderConsumingSampleSummary() {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Samples.View", "Retention.Move", "Retention.View"]));
  const connection = createFakeLiveConnection();
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <LiveProvider connection={connection}>
            <SampleSummaryDialog open sampleId={100} onClose={vi.fn()} />
          </LiveProvider>
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

it("blocks registration with visible gate message when no writable sections exist; negative control enables submit", async () => {
  const blockedNet = installAdapter([]);
  const user = userEvent.setup();
  const { unmount } = renderDialog();
  const blockedDialog = within(await screen.findByRole("dialog"));
  expect(await blockedDialog.findByText(/not assigned to any laboratory section/i)).toBeTruthy();
  await user.type(blockedDialog.getByLabelText(/Quantity/i), "25");
  expect(blockedDialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", true);
  expect(blockedNet.requests).toEqual([]);
  unmount();

  const openNet = installAdapter([{ id: 2, code: "PHYS", name: "Phys" }]);
  renderDialog();
  const openDialog = within(await screen.findByRole("dialog"));
  await user.type(openDialog.getByLabelText(/Quantity/i), "25");
  await waitFor(() => expect(openDialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", false));
  expect(openNet.requests).toEqual([]);
});

it("registers via SampleSummaryDialog with exact POST (no If-Match), keeps 60s refusal, and displays refreshed retained sample identifier on screen", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderConsumingSampleSummary();

  await user.click(await screen.findByRole("button", { name: "Register retained portion" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Register retained portion" }));
  await user.type(dialog.getByLabelText(/Quantity/i), "25");
  await waitFor(() => expect((dialog.getByLabelText(/Storage location/i) as HTMLSelectElement).options.length).toBeGreaterThan(1));
  await user.selectOptions(dialog.getByLabelText(/Storage location/i), "2");
  // Gridded box requires position before Register becomes enabled
  expect(dialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Grid position/i), "  B2  ");
  expect(dialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", false);
  await user.click(dialog.getByRole("button", { name: "Register" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples",
    body: { sampleId: 100, quantity: 25, unit: "g", locationId: 2, position: "B2", sectionId: 2 },
    headers: authHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();
  expect(screen.queryByText(/RS-2031-0077/)).toBeNull();

  net.pending[0].resolve(403, { message: "Server refusal: no writable section." });
  expect(await dialog.findByText("Server refusal: no writable section.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Server refusal: no writable section."))).toBe(false);
  expect(dialog.getByLabelText(/Quantity/i)).toHaveProperty("value", "25");
  expect(dialog.getByLabelText(/Grid position/i)).toHaveProperty("value", "  B2  ");

  await user.click(dialog.getByRole("button", { name: "Register" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/samples",
    body: { sampleId: 100, quantity: 25, unit: "g", locationId: 2, position: "B2", sectionId: 2 },
    headers: authHeaders
  });
  expect(dialog.getByRole("button", { name: "Register" })).toHaveProperty("disabled", true);
  const createdSummary: RetainedSampleSummaryDto = {
    id: 10,
    number: "RS-2031-0077",
    sampleId: 100,
    sampleReferenceNumber: "FP-2026-0100",
    sampleCategory: "FinishedProduct",
    itemName: "Paracetamol 500 mg",
    batchNumber: "B-42",
    controlNumber: "CTRL-10",
    initialQuantity: 25,
    remainingQuantity: 31.25,
    unit: "g",
    locationId: 2,
    locationCode: "BX-01",
    locationName: "Box A",
    position: "B2",
    status: "InStorage",
    retentionEndDate: "2029-05-01",
    lastCheckedOutAtUtc: null,
    lastCheckedOutByUserId: null,
    lastCheckedOutByName: null,
    createdAtUtc: "2026-07-01T10:00:00Z",
    version: 1,
    sectionId: 2
  };
  net.setRegistered(createdSummary);
  net.pending[1].resolve(200, { data: { summary: createdSummary, events: [] } });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Register retained portion" })).toBeNull());
  expect(await screen.findByText("Retained: RS-2031-0077 · 31.25 g")).toBeTruthy();
});
