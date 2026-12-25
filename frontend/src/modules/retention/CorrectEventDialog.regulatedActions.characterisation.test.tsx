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
  RetainedSampleSummaryDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CorrectEventDialog } from "./CorrectEventDialog";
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

const targetEvent: RetainedSampleEventDto = {
  id: 900,
  kind: "TakenOut",
  actorUserId: 7,
  actorName: "Sam Section",
  occurredAtUtc: "2026-07-10T23:59:30Z",
  fromLocationId: 2,
  fromLocationCode: "BX-01",
  fromPosition: "A1",
  toLocationId: null,
  toLocationCode: null,
  toPosition: null,
  quantityDelta: -2,
  reason: "test",
  oosInvestigationId: null,
  oosNumber: null,
  fromUserId: null,
  toUserId: 7,
  toSectionId: null,
  purpose: "test",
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

function installAdapter() {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let currentSummary = sample;
  let currentDetail: RetainedSampleDetailDto = { summary: sample, events: [targetEvent] };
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
      if (url === "/retention/samples/out-too-long") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/org/sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      if (url === "/retention/samples/10") return Promise.resolve(reply(200, { data: currentDetail }));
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

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderDialog(overrideSample: RetainedSampleSummaryDto = sample) {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.Manage"]));
  const onSuccess = vi.fn();
  const rendered = render(
    <PinnedLightTheme>
      <AuthProvider>
        <CorrectEventDialog open sample={overrideSample} event={targetEvent} onClose={vi.fn()} onSuccess={onSuccess} />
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

it("blocks correction when disposal-locked and enforces whitespace/negative boundaries; 0 qty + reason enables submit", async () => {
  const lockedNet = installAdapter();
  const user = userEvent.setup();
  const { unmount } = renderDialog({ ...sample, status: "Disposed" });
  const lockedDialog = within(await screen.findByRole("dialog"));
  expect(await lockedDialog.findByText(/Disposal has been requested or completed/i)).toBeTruthy();
  await user.type(lockedDialog.getByLabelText(/^Reason/i), "fix typo");
  expect(lockedDialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", true);
  expect(lockedNet.requests).toEqual([]);
  unmount();

  const net = installAdapter();
  renderDialog(sample);
  const dialog = within(await screen.findByRole("dialog"));

  // Near-midnight target event timestamp renders with explicit UTC zone
  expect(dialog.getByText(/10 Jul 2026, 23:59:30 UTC/)).toBeTruthy();

  await user.type(dialog.getByLabelText(/^Reason/i), "   ");
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/^Reason/i), "count verified");
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", false);
  await user.clear(dialog.getByLabelText(/New remaining quantity/i));
  await user.type(dialog.getByLabelText(/New remaining quantity/i), "-1");
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", true);
  await user.clear(dialog.getByLabelText(/New remaining quantity/i));
  await user.type(dialog.getByLabelText(/New remaining quantity/i), "0");
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", false);
  expect(net.requests).toEqual([]);
});

it("corrects via RetainedSamplesPage with If-Match, enforces 1000/1001 trimmed reason, keeps 60s refusal, and renders refreshed server quantity", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderConsumingPage();

  await user.click(await screen.findByRole("button", { name: "Row actions for 900" }));
  await user.click(await screen.findByRole("menuitem", { name: "Correct" }));
  const dialog = within(await screen.findByRole("dialog", { name: /Correct quantity for RS-2026-00010/i }));

  await user.clear(dialog.getByLabelText(/New remaining quantity/i));
  await user.type(dialog.getByLabelText(/New remaining quantity/i), "42.75");
  const overReason = "K".repeat(1001);
  await user.click(dialog.getByLabelText(/^Reason/i));
  await user.paste(overReason);
  await user.click(dialog.getByRole("button", { name: "Record correction" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/correct",
    body: { newRemainingQuantity: 42.75, reason: overReason, correctsEventId: 900 },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Enter a reason of up to 1,000 characters." });
  expect(await dialog.findByText("Enter a reason of up to 1,000 characters.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Enter a reason of up to 1,000 characters."))).toBe(false);
  expect(dialog.getByLabelText(/New remaining quantity/i)).toHaveProperty("value", "42.75");
  expect(dialog.getByLabelText(/^Reason/i)).toHaveProperty("value", overReason);

  const exactReason = "K".repeat(1000);
  await user.clear(dialog.getByLabelText(/^Reason/i));
  await user.click(dialog.getByLabelText(/^Reason/i));
  await user.paste(`  ${exactReason}  `);
  await user.click(dialog.getByRole("button", { name: "Record correction" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/correct",
    body: { newRemainingQuantity: 42.75, reason: exactReason, correctsEventId: 900 },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record correction" })).toHaveProperty("disabled", true);

  const updatedSummary: RetainedSampleSummaryDto = { ...sample, remainingQuantity: 42.75, version: 5 };
  const correctionEvent: RetainedSampleEventDto = {
    ...targetEvent,
    id: 901,
    kind: "Corrected",
    occurredAtUtc: "2026-07-11T00:00:10Z",
    quantityDelta: 2.75,
    reason: exactReason,
    purpose: null,
    correctsEventId: 900
  };
  const updatedDetail: RetainedSampleDetailDto = { summary: updatedSummary, events: [targetEvent, correctionEvent] };
  net.setState(updatedSummary, updatedDetail);
  net.pending[1].resolve(200, { data: updatedDetail });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findAllByText("42.75 / 50 g")).length).toBeGreaterThan(0);
  expect(screen.getByText("+2.75")).toBeTruthy();
  expect(screen.getByText("11 Jul 2026, 00:00:10 UTC")).toBeTruthy();
});
