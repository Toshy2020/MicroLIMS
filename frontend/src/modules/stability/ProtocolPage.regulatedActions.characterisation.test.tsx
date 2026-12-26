import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { Amendment, ProtocolDetail, ResultGrid, StudyRow } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProtocolPage } from "./ProtocolPage";
import { StudiesPage } from "./StudiesPage";
import { detail, storage } from "./testFixtures";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

function installAdapter(
  initialDetail: ProtocolDetail,
  results: ResultGrid[] = [],
  studyRows: StudyRow[] = []
) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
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
    if (method === "get") {
      gets.push(url);
      if (url === "/stability/protocols") {
        return Promise.resolve(
          reply(200, { data: { items: studyRows, page: 1, pageNumber: 1, pageSize: 25, totalPages: 1, totalCount: studyRows.length } })
        );
      }
      if (url === "/stability/protocols/42") return Promise.resolve(reply(200, { data: currentDetail }));
      if (url === "/stability/protocols/42/inventory") return Promise.resolve(reply(200, { data: [] }));
      if (url === "/stability/storage-conditions") return Promise.resolve(reply(200, { data: [storage] }));
      if (url === "/stability/protocols/42/results") return Promise.resolve(reply(200, { data: results }));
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
    setDetail: (d: ProtocolDetail) => {
      currentDetail = d;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage(permissions: string[] = ["Stability.View", "Stability.Manage", "Stability.Approve"], actorId = 12) {
  signInForTest(actorId);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies/42"]}>
          <Routes>
            <Route path="/stability/studies/:id" element={<ProtocolPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const draftAmendment: Amendment = {
  id: 9,
  protocolId: 42,
  number: 1,
  reason: "Update limit",
  change: { discontinueConditions: [31] },
  status: "Draft",
  authoredByUserId: null,
  authoredAtUtc: null,
  authorSignatureId: null,
  approvedByUserId: null,
  approvedAtUtc: null,
  approvalSignatureId: null,
  version: 7
};

// Sections of the study page are tabs; each check opens the one that holds its content.
const openTab = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("tab", { name }));

it("protocol author signs with server meaning, paste, pending state, keeps 60s 400 refusal, and updates status on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter(detail);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage(["Stability.View", "Stability.Manage"]);
  await user.click(await screen.findByRole("button", { name: "Sign as author" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig.getByText("Server author statement")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("auth-secret");
  await user.click(sig.getByRole("button", { name: "Sign as author" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/author",
    body: { password: "auth-secret" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await sig.findByText("Invalid signing password.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Invalid signing password."))).toBe(false);
  expect(net.requests).toHaveLength(1);

  await user.type(sig.getByLabelText(/^Password/), "auth-secret-2");
  await user.click(sig.getByRole("button", { name: "Sign as author" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/author",
    body: { password: "auth-secret-2" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.setDetail({ ...detail, protocol: { ...detail.protocol, title: "Server authored study", status: "Authored", authoredByUserId: 12, version: 20 } });
  net.pending[1].resolve(200, { data: { ...detail.protocol, title: "Server authored study", status: "Authored", authoredByUserId: 12, version: 20 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Authored")).toBeTruthy();
  expect(screen.getByText(/Server authored study/)).toBeTruthy();
});

it("blocks protocol and amendment Sign when server meaning is missing after GET settles", async () => {
  const user = userEvent.setup();

  // 1) StabilityProtocolAuthored
  const net1 = installAdapter({ ...detail, signatureMeanings: { ...detail.signatureMeanings, StabilityProtocolAuthored: "" } });
  const r1 = renderPage(["Stability.View", "Stability.Manage"]);
  await waitFor(() => expect(net1.gets).toContain("/stability/protocols/42"));
  await user.click(await screen.findByRole("button", { name: "Sign as author" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig1.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig1.getByLabelText(/^Password/), "secret");
  expect(sig1.getByRole("button", { name: "Sign as author" })).toHaveProperty("disabled", true);
  expect(net1.requests).toEqual([]);
  r1.unmount();

  // 2) StabilityProtocolApproved
  const authoredMissingApp: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Authored", authoredByUserId: 81 },
    signatureMeanings: { ...detail.signatureMeanings, StabilityProtocolApproved: "" }
  };
  const net2 = installAdapter(authoredMissingApp);
  const r2 = renderPage(["Stability.View", "Stability.Approve"], 12);
  await waitFor(() => expect(net2.gets).toContain("/stability/protocols/42"));
  await user.click(await screen.findByRole("button", { name: "Approve protocol" }));
  const sig2 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig2.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig2.getByLabelText(/^Password/), "secret");
  expect(sig2.getByRole("button", { name: "Sign and approve" })).toHaveProperty("disabled", true);
  expect(net2.requests).toEqual([]);
  r2.unmount();

  // 3) StabilityAmendmentAuthored
  const amendMissingAuth: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Approved", authoredByUserId: 81, approvedByUserId: 99 },
    amendments: [draftAmendment],
    signatureMeanings: { ...detail.signatureMeanings, StabilityAmendmentAuthored: "" }
  };
  const net3 = installAdapter(amendMissingAuth);
  const r3 = renderPage(["Stability.View", "Stability.Manage"], 12);
  await waitFor(() => expect(net3.gets).toContain("/stability/protocols/42"));
  await openTab(user, "Amendments and signatures");
  await user.click(await screen.findByRole("button", { name: "Sign amendment as author" }));
  const sig3 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig3.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig3.getByLabelText(/^Password/), "secret");
  expect(sig3.getByRole("button", { name: "Sign as author" })).toHaveProperty("disabled", true);
  expect(net3.requests).toEqual([]);
  r3.unmount();

  // 4) StabilityAmendmentApproved
  const amendMissingApp: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Approved", authoredByUserId: 81, approvedByUserId: 99 },
    amendments: [{ ...draftAmendment, status: "Authored", authoredByUserId: 81, version: 8 }],
    signatureMeanings: { ...detail.signatureMeanings, StabilityAmendmentApproved: "" }
  };
  const net4 = installAdapter(amendMissingApp);
  renderPage(["Stability.View", "Stability.Approve"], 12);
  await waitFor(() => expect(net4.gets).toContain("/stability/protocols/42"));
  await openTab(user, "Amendments and signatures");
  await user.click(await screen.findByRole("button", { name: "Approve amendment" }));
  const sig4 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig4.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig4.getByLabelText(/^Password/), "secret");
  expect(sig4.getByRole("button", { name: "Sign and approve" })).toHaveProperty("disabled", true);
  expect(net4.requests).toEqual([]);
});

it("GMP RISK (pinned): UI hides protocol & amendment approve/return for same author instead of server refusal", async () => {
  const selfProtocol: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Authored", authoredByUserId: 12 },
    amendments: [{ ...draftAmendment, status: "Authored", authoredByUserId: 12 }]
  };
  const net = installAdapter(selfProtocol);
  renderPage(["Stability.View", "Stability.Approve"], 12);
  await openTab(userEvent.setup(), "Amendments and signatures");
  const notices = await screen.findAllByText("A different signer must approve this record.");
  expect(notices).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Approve protocol" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve amendment" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Return for changes" })).toBeNull();
  expect(net.requests).toEqual([]);
});

it("GMP RISK (pinned): protocol approve and return enforce same-actor SoD via stale display + authoritative owner (kept 60s), then independent actor returns Draft", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Stale display shows authoredByUserId: 81 so actor 12 can submit, while authoritative record is owned by actor 12
  const staleAuthored: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Authored", authoredByUserId: 81 }
  };
  const net = installAdapter(staleAuthored);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderPage(["Stability.View", "Stability.Approve"], 12);

  await user.click(await screen.findByRole("button", { name: "Approve protocol" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig.getByText("Server approval statement")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("rd-pass");
  await user.click(sig.getByRole("button", { name: "Sign and approve" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/approve",
    body: { password: "rd-pass" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  // Authoritative same-actor (12 === 12) SoD refusal
  net.pending[0].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await sig.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(net.requests).toHaveLength(1);
  await user.click(sig.getByRole("button", { name: "Cancel" }));

  // Same-actor return refusal (12 === 12) kept 60s with untrimmed input kept
  await user.click(screen.getByRole("button", { name: "Return for changes" }));
  const retDlg = within(await screen.findByRole("dialog", { name: "Return STB-2036-042 for changes" }));
  await user.type(retDlg.getByLabelText(/^Reason/i), "  Add 12M time point");
  await user.click(retDlg.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/return",
    body: { comment: "  Add 12M time point" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(retDlg.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  expect(retDlg.getByRole("progressbar")).toBeTruthy();

  net.pending[1].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await retDlg.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(retDlg.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(retDlg.getByLabelText(/^Reason/i)).toHaveProperty("value", "  Add 12M time point");
  expect(net.requests).toHaveLength(2);
  unmount();

  // Independent actor (99 !== author 81) returns protocol: wrong-reason 400 refusal, then full-request retry -> 200 Draft
  const netIndep = installAdapter(staleAuthored);
  renderPage(["Stability.View", "Stability.Approve"], 99);
  await user.click(await screen.findByRole("button", { name: "Return for changes" }));
  const retIndep = within(await screen.findByRole("dialog", { name: "Return STB-2036-042 for changes" }));
  await user.type(retIndep.getByLabelText(/^Reason/i), "  Add 12M time point");
  await user.click(retIndep.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(1));
  netIndep.pending[0].resolve(400, { message: "Provide a valid return comment." });
  expect(await retIndep.findByText("Provide a valid return comment.")).toBeTruthy();

  await user.click(retIndep.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(2));
  expect(netIndep.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/return",
    body: { comment: "  Add 12M time point" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(retIndep.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  expect(retIndep.getByRole("progressbar")).toBeTruthy();
  netIndep.setDetail({ ...staleAuthored, protocol: { ...staleAuthored.protocol, title: "Server returned draft", status: "Draft", version: 20 } });
  netIndep.pending[1].resolve(200, { data: { ...staleAuthored.protocol, title: "Server returned draft", status: "Draft", version: 20 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Draft")).toBeTruthy();
  expect(screen.getByText(/Server returned draft/)).toBeTruthy();
});

it("protocol approve keeps 60s 400 wrong-password refusal, retries with full request check, and displays server-returned Approved state", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const authored: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Authored", authoredByUserId: 81 }
  };
  const net = installAdapter(authored);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage(["Stability.View", "Stability.Approve"], 12);

  await user.click(await screen.findByRole("button", { name: "Approve protocol" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig.getByText("Server approval statement")).toBeTruthy();
  await user.type(sig.getByLabelText(/^Password/), "bad-pass");
  await user.click(sig.getByRole("button", { name: "Sign and approve" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/approve",
    body: { password: "bad-pass" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await sig.findByText("Invalid signing password.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Invalid signing password."))).toBe(false);

  await user.type(sig.getByLabelText(/^Password/), "good-pass");
  await user.click(sig.getByRole("button", { name: "Sign and approve" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/approve",
    body: { password: "good-pass" },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.setDetail({
    ...authored,
    protocol: { ...authored.protocol, title: "Server approved protocol", status: "Approved", approvedByUserId: 12, version: 20 }
  });
  net.pending[1].resolve(200, {
    data: { ...authored.protocol, title: "Server approved protocol", status: "Approved", approvedByUserId: 12, version: 20 }
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Approved")).toBeTruthy();
  expect(screen.getByText(/Server approved protocol/)).toBeTruthy();
});

it("GMP RISK (pinned): amendment edit/author/approve/return enforce signed refusal, preserved attribution, same-actor SoD, distinct signatures, and per-column Rule 3.1", async () => {
  const approvedLimitAmend: Amendment = {
    ...draftAmendment,
    id: 8,
    number: 1,
    reason: "Widen 6M assay limit",
    change: {},
    status: "Approved",
    authoredByUserId: 81,
    approvedByUserId: 99,
    version: 5
  };
  const amend9Draft: Amendment = { ...draftAmendment, id: 9, number: 2 };
  const amend10Authored: Amendment = { ...draftAmendment, id: 10, number: 3, status: "Authored", authoredByUserId: 81, version: 8 };
  const withAmendments: ProtocolDetail = {
    ...detail,
    protocol: { ...detail.protocol, status: "Approved", authoredByUserId: 81, approvedByUserId: 99 },
    amendments: [approvedLimitAmend, amend9Draft, amend10Authored],
    signatures: [
      {
        id: 51,
        entityType: "StabilityProtocol",
        entityId: 42,
        signer: "Sam Author",
        signedAtUtc: "2026-07-01T23:59:10Z",
        meaning: "StabilityProtocolAuthored",
        meaningText: "Server author statement",
        comment: null
      },
      {
        id: 52,
        entityType: "StabilityProtocol",
        entityId: 42,
        signer: "Rina Approver",
        signedAtUtc: "2026-07-01T23:59:20Z",
        meaning: "StabilityProtocolApproved",
        meaningText: "Server approval statement",
        comment: null
      },
      {
        id: 53,
        entityType: "StabilityAmendment",
        entityId: 8,
        signer: "Alex AmendAuthor",
        signedAtUtc: "2026-07-01T23:59:30Z",
        meaning: "StabilityAmendmentAuthored",
        meaningText: "Server amendment author statement",
        comment: null
      },
      {
        id: 54,
        entityType: "StabilityAmendment",
        entityId: 8,
        signer: "Pat AmendApprover",
        signedAtUtc: "2026-07-02T00:00:10Z",
        meaning: "StabilityAmendmentApproved",
        meaningText: "Server amendment approval statement",
        comment: null
      }
    ],
    discontinuations: [
      { id: 1, protocolId: 42, batchId: null, studyConditionId: null, reason: "Batch recalled", signatureId: 55, stoppedAtUtc: "2026-07-01T23:59:45Z" }
    ],
    limitSets: [
      { id: 1, sequence: 1, createdByAmendmentId: null, effectiveFromUtc: "2026-01-01T00:00:00Z" },
      { id: 2, sequence: 2, createdByAmendmentId: 8, effectiveFromUtc: "2026-06-01T00:00:00Z" }
    ],
    limits: [
      {
        limitSetId: 1,
        specification: {
          id: 101, version: 1, itemId: 3, testCode: "ASSAY", alertLimit: "", actionLimit: "", specLimit: "95.0-105.0 %",
          unit: "%", dilutionFactor: null, parameterName: "Assay", displayOrder: 1, limitType: "Range", referenceStandard: null,
          lowerLimit: 95, upperLimit: 105, lowerInclusive: true, upperInclusive: true, target: null, tolerance: null, toleranceMode: null,
          expectedResultText: null, expectedState: null, sampleQuantity: null, sampleQuantityUnit: null, resultBasis: null,
          labelClaim: null, labelClaimUnit: null, dosageForm: null, hplcMethodAnalyteId: null, icpTestElementId: null,
          hplcMethodImpurityId: null, productionStageRole: "Stability", grade: null, relatedSubstanceRow: null,
          isRetired: false, retiredAt: null, retiredByUserId: null, stages: []
        }
      },
      {
        limitSetId: 2,
        specification: {
          id: 102, version: 1, itemId: 3, testCode: "ASSAY", alertLimit: "", actionLimit: "", specLimit: "90.0-110.0 %",
          unit: "%", dilutionFactor: null, parameterName: "Assay", displayOrder: 1, limitType: "Range", referenceStandard: null,
          lowerLimit: 90, upperLimit: 110, lowerInclusive: true, upperInclusive: true, target: null, tolerance: null, toleranceMode: null,
          expectedResultText: null, expectedState: null, sampleQuantity: null, sampleQuantityUnit: null, resultBasis: null,
          labelClaim: null, labelClaimUnit: null, dosageForm: null, hplcMethodAnalyteId: null, icpTestElementId: null,
          hplcMethodImpurityId: null, productionStageRole: "Stability", grade: null, relatedSubstanceRow: null,
          isRetired: false, retiredAt: null, retiredByUserId: null, stages: []
        }
      }
    ]
  };
  const resultsWithTwoLimitSets: ResultGrid[] = [
    {
      batchId: 1,
      batch: "LOT-01",
      studyConditionId: 2,
      condition: "25 C / 60% RH / Blister",
      columns: [
        { timePointId: 10, months: 0, pullId: 101, pullStatus: "Pulled" },
        { timePointId: 11, months: 3, pullId: 102, pullStatus: "Pulled" },
        { timePointId: 12, months: 6, pullId: 103, pullStatus: "Pulled" }
      ],
      rows: [
        {
          testCode: "ASSAY",
          testName: "Assay",
          cells: [
            {
              timePointId: 10,
              pullId: 101,
              pullStatus: "Pulled",
              sampleId: 501,
              limitSetId: 1,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "98.5", unit: "%", limitText: "95.0–105.0 %", resultStatus: "WithinLimits", numericValue: 98.5 }]
            },
            {
              timePointId: 11,
              pullId: 102,
              pullStatus: "Pulled",
              sampleId: 502,
              limitSetId: 1,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "97.2", unit: "%", limitText: "95.0–105.0 %", resultStatus: "WithinLimits", numericValue: 97.2 }]
            },
            {
              timePointId: 12,
              pullId: 103,
              pullStatus: "Pulled",
              sampleId: 503,
              limitSetId: 2,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "92.1", unit: "%", limitText: "90.0–110.0 %", resultStatus: "WithinLimits", numericValue: 92.1 }]
            }
          ]
        }
      ]
    }
  ];

  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-01T23:59:50Z"));
  const net = installAdapter(withAmendments, resultsWithTwoLimitSets);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderPage(["Stability.View", "Stability.Manage", "Stability.Approve"], 12);

  // Near-midnight UTC recorded signatures: assert signer, UTC time, and meaning together per entry
  await openTab(user, "Amendments and signatures");
  await screen.findByText("Sam Author");
  const sigSection = screen.getByRole("heading", { name: "Signatures" }).parentElement?.nextElementSibling;
  expect(sigSection).toBeTruthy();
  const sigEntries = within(sigSection as HTMLElement).getAllByRole("listitem");
  expect(sigEntries).toHaveLength(4);
  expect(within(sigEntries[0]).getByText("Sam Author")).toBeTruthy();
  expect(within(sigEntries[0]).getByText("01 Jul 2026, 23:59:10 UTC")).toBeTruthy();
  expect(within(sigEntries[0]).getByText(/Server author statement/)).toBeTruthy();
  expect(within(sigEntries[1]).getByText("Rina Approver")).toBeTruthy();
  expect(within(sigEntries[1]).getByText("01 Jul 2026, 23:59:20 UTC")).toBeTruthy();
  expect(within(sigEntries[1]).getByText(/Server approval statement/)).toBeTruthy();
  expect(within(sigEntries[2]).getByText("Alex AmendAuthor")).toBeTruthy();
  expect(within(sigEntries[2]).getByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  expect(within(sigEntries[2]).getByText(/Server amendment author statement/)).toBeTruthy();
  expect(within(sigEntries[3]).getByText("Pat AmendApprover")).toBeTruthy();
  expect(within(sigEntries[3]).getByText("02 Jul 2026, 00:00:10 UTC")).toBeTruthy();
  expect(within(sigEntries[3]).getByText(/Server amendment approval statement/)).toBeTruthy();
  await openTab(user, "Study design");
  expect(screen.getByText(/Batch recalled · 01 Jul 2026, 23:59:45 UTC/)).toBeTruthy();

  await openTab(user, "Study design");
  // Rule 3.1: ProtocolOverview sequence columns + per-column ResultsGrid cells (0 months vs 6 months)
  expect(screen.getByRole("row", { name: /1 ASSAY Assay 95\.0-105\.0 % %/i })).toBeTruthy();
  expect(screen.getByRole("row", { name: /2 ASSAY Assay 90\.0-110\.0 % %/i })).toBeTruthy();
  await openTab(user, "Results and trends");
  const gridSection = await screen.findByRole("region", { name: "LOT-01 / 25 C / 60% RH / Blister" });
  const gridHeaders = within(gridSection).getAllByRole("columnheader").map((h) => h.textContent);
  expect(gridHeaders).toEqual(["Test", "0 M", "3 M", "6 M"]);
  const gridRow = await within(gridSection).findByRole("row", { name: /Assay/i });
  const gridCells = within(gridRow).getAllByRole("cell");
  expect(within(gridCells[1]).getByText(/98\.5 %/)).toBeTruthy();
  expect(within(gridCells[1]).getByText("Limit: 95.0–105.0 %")).toBeTruthy();
  expect(within(gridCells[2]).getByText(/97\.2 %/)).toBeTruthy();
  expect(within(gridCells[2]).getByText("Limit: 95.0–105.0 %")).toBeTruthy();
  expect(within(gridCells[3]).getByText(/92\.1 %/)).toBeTruthy();
  expect(within(gridCells[3]).getByText("Limit: 90.0–110.0 %")).toBeTruthy();

  await openTab(user, "Amendments and signatures");
  // Edit existing draft amendment 9 (ProtocolPage.tsx:234) -> PUT only, refreshes server version & reason
  await user.click(screen.getByRole("button", { name: "Edit amendment" }));
  const editAmendDlg = within(await screen.findByRole("dialog", { name: "Edit amendment 2 · STB-2036-042" }));
  await user.selectOptions(editAmendDlg.getByRole("combobox", { name: "Change" }), "discontinueConditions");
  await user.click(editAmendDlg.getByRole("button", { name: "Save amendment" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/amendments/9/draft",
    body: { discontinueConditions: [31] },
    headers: { ...stdHeaders, "If-Match": '"7"' }
  });
  expect(editAmendDlg.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  expect(editAmendDlg.getByRole("progressbar")).toBeTruthy();
  const editedAmend9: Amendment = { ...amend9Draft, reason: "Server updated amendment 9", version: 8 };
  net.setDetail({ ...withAmendments, amendments: [approvedLimitAmend, editedAmend9, amend10Authored] });
  net.pending[0].resolve(200, { data: editedAmend9 });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit amendment 2 · STB-2036-042" })).toBeNull());
  expect(await screen.findByText("Server updated amendment 9")).toBeTruthy();

  // Author amendment 9 (version 8): signed 400 refusal kept 60s -> retry -> 200 preserving authoredByUserId: 12
  await openTab(user, "Amendments and signatures");
  await user.click(await screen.findByRole("button", { name: "Sign amendment as author" }));
  const sigAuth = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sigAuth.getByText("Server amendment author statement")).toBeTruthy();
  expect(sigAuth.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sigAuth.getByLabelText(/^Password/));
  await user.paste("am-bad");
  await user.click(sigAuth.getByRole("button", { name: "Sign as author" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/9/author",
    body: { password: "am-bad" },
    headers: { ...stdHeaders, "If-Match": '"8"' }
  });
  expect(sigAuth.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.pending[1].resolve(400, { message: "Invalid signing password." });
  expect(await sigAuth.findByText("Invalid signing password.")).toBeTruthy();
  expect(sigAuth.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sigAuth.getByText("Invalid signing password."))).toBe(false);
  expect(net.requests).toHaveLength(2);

  await user.click(sigAuth.getByLabelText(/^Password/));
  await user.paste("am-auth-2");
  await user.click(sigAuth.getByRole("button", { name: "Sign as author" }));
  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/9/author",
    body: { password: "am-auth-2" },
    headers: { ...stdHeaders, "If-Match": '"8"' }
  });
  expect(sigAuth.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const authoredAmend9Self: Amendment = { ...editedAmend9, status: "Authored", authoredByUserId: 12, version: 9 };
  net.setDetail({ ...withAmendments, amendments: [approvedLimitAmend, authoredAmend9Self, amend10Authored] });
  net.pending[2].resolve(200, { data: authoredAmend9Self });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const row9AfterAuthor = await screen.findByRole("row", { name: /2 Server updated amendment 9/i });
  expect(within(row9AfterAuthor).getByText("Authored")).toBeTruthy();
  expect(within(row9AfterAuthor).getByText("A different signer must approve this record.")).toBeTruthy();

  // Same-actor SoD on amendment 10 (stale display authoredByUserId: 81, authoritative owner actor 12): approve + return 403 kept 60s
  const row10 = screen.getByRole("row", { name: /3 Update limit/i });
  await user.click(within(row10).getByRole("button", { name: "Approve amendment" }));
  const sigApp = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sigApp.getByText("Server amendment approval statement")).toBeTruthy();
  expect(sigApp.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sigApp.getByLabelText(/^Password/));
  await user.paste("am-app");
  await user.click(sigApp.getByRole("button", { name: "Sign and approve" }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/10/approve",
    body: { password: "am-app" },
    headers: { ...stdHeaders, "If-Match": '"8"' }
  });
  expect(sigApp.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.pending[3].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await sigApp.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  expect(sigApp.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sigApp.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(net.requests).toHaveLength(4);
  await user.click(sigApp.getByRole("button", { name: "Cancel" }));

  await user.click(within(row10).getByRole("button", { name: "Return for changes" }));
  const retSelf = within(await screen.findByRole("dialog", { name: "Return STB-2036-042 · amendment 3 for changes" }));
  await user.type(retSelf.getByLabelText(/^Reason/i), "  Clarify justification");
  await user.click(retSelf.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(net.requests).toHaveLength(5));
  expect(net.requests[4]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/10/return",
    body: { comment: "  Clarify justification" },
    headers: { ...stdHeaders, "If-Match": '"8"' }
  });
  expect(retSelf.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  expect(retSelf.getByRole("progressbar")).toBeTruthy();
  net.pending[4].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await retSelf.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(retSelf.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(retSelf.getByLabelText(/^Reason/i)).toHaveProperty("value", "  Clarify justification");
  expect(net.requests).toHaveLength(5);
  unmount();

  // Independent actor (99 !== 12 and 99 !== 81): approve amendment 10 and return amendment 9 -> 200
  const netIndep = installAdapter({ ...withAmendments, amendments: [approvedLimitAmend, authoredAmend9Self, amend10Authored] }, resultsWithTwoLimitSets);
  renderPage(["Stability.View", "Stability.Manage", "Stability.Approve"], 99);
  await openTab(user, "Amendments and signatures");
  const indepRow10 = await screen.findByRole("row", { name: /3 Update limit/i });
  await user.click(within(indepRow10).getByRole("button", { name: "Approve amendment" }));
  const sigIndepApp = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  await user.type(sigIndepApp.getByLabelText(/^Password/), "am-app-2");
  await user.click(sigIndepApp.getByRole("button", { name: "Sign and approve" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(1));
  expect(netIndep.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/10/approve",
    body: { password: "am-app-2" },
    headers: { ...stdHeaders, "If-Match": '"8"' }
  });
  expect(sigIndepApp.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const approvedAmend10: Amendment = { ...amend10Authored, reason: "Server approved amendment 10", status: "Approved", approvedByUserId: 99, version: 9 };
  netIndep.setDetail({ ...withAmendments, amendments: [approvedLimitAmend, authoredAmend9Self, approvedAmend10] });
  netIndep.pending[0].resolve(200, { data: approvedAmend10 });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server approved amendment 10")).toBeTruthy();

  const indepRow9 = await screen.findByRole("row", { name: /2 Server updated amendment 9/i });
  await user.click(within(indepRow9).getByRole("button", { name: "Return for changes" }));
  const retIndep = within(await screen.findByRole("dialog", { name: "Return STB-2036-042 · amendment 2 for changes" }));
  await user.type(retIndep.getByLabelText(/^Reason/i), "  Clarify justification");
  await user.click(retIndep.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(2));
  expect(netIndep.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/amendments/9/return",
    body: { comment: "  Clarify justification" },
    headers: { ...stdHeaders, "If-Match": '"9"' }
  });
  expect(retIndep.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  expect(retIndep.getByRole("progressbar")).toBeTruthy();
  const returnedAmend9: Amendment = { ...authoredAmend9Self, reason: "Server returned amendment 9", status: "Draft", authoredByUserId: null, version: 10 };
  netIndep.setDetail({ ...withAmendments, amendments: [approvedLimitAmend, returnedAmend9, approvedAmend10] });
  netIndep.pending[1].resolve(200, { data: returnedAmend9 });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server returned amendment 9")).toBeTruthy();
  expect(within(screen.getByRole("row", { name: /2 Server returned amendment 9/i })).getByText("Draft")).toBeTruthy();
});

it("StudiesPage renders bare DateOnly nextDuePullDate under near-midnight UTC", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2036-09-08T23:59:50Z"));
  const row: StudyRow = {
    id: 42,
    number: "STB-2036-042",
    title: "Ongoing study",
    itemId: 3,
    itemName: "Paracetamol Tablets",
    sectionId: 2,
    sectionName: "Physicochemical",
    status: "Approved",
    batchesCount: 1,
    conditions: ["25/60"],
    nextDuePullDate: "2036-09-08",
    openPulls: 1,
    missedPulls: 0
  };
  installAdapter(detail, [], [row]);
  signInForTest(12);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View"]));
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies"]}>
          <Routes>
            <Route path="/stability/studies" element={<StudiesPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
  expect(await screen.findByText("08 Sept 2036")).toBeTruthy();
});
