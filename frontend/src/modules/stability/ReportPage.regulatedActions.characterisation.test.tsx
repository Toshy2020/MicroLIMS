import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { StabilityReport } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ReportPage } from "./ReportPage";
import { detail, signature } from "./testFixtures";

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

function makeReport(overrides: Partial<StabilityReport> = {}): StabilityReport {
  return {
    id: null,
    version: null,
    conclusion: null,
    conclusionByUserId: null,
    issuedAtUtc: null,
    signatures: [],
    snapshot: {
      protocol: { ...detail, protocol: { ...detail.protocol, version: 19, status: "Approved" } },
      inventory: [],
      results: [],
      trends: {},
      deviations: [],
      investigations: [],
      attachments: []
    },
    ...overrides
  };
}

function installAdapter(initialReport: StabilityReport) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
  let currentReport = initialReport;

  apiClient.defaults.adapter = async (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const method = (config.method ?? "get").toLowerCase();
    const url = config.url ?? "";
    if (method === "get") {
      gets.push(url);
      if (url === "/stability/protocols/42/report") return reply(200, { data: currentReport });
      throw new Error(`Unexpected GET ${url}`);
    }
    const isForm = config.data instanceof FormData;
    const parts = isForm
      ? await Promise.all(
          Array.from((config.data as FormData).entries()).map(async ([name, value]) =>
            value instanceof File
              ? {
                  name,
                  fileName: value.name,
                  fileSize: value.size,
                  fileType: value.type,
                  content: await value.text(),
                  rawFile: value
                }
              : { name, value }
          )
        )
      : undefined;
    const body = isForm ? { isFormData: true, parts } : config.data ? JSON.parse(config.data) : undefined;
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
    setReport: (next: StabilityReport) => {
      currentReport = next;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage(permissions: string[], actorId = 12) {
  signInForTest(actorId);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies/42/report"]}>
          <Toaster />
          <Routes>
            <Route path="/stability/studies/:id/report" element={<ReportPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("blocks Sign when StabilityConclusionSigned or StabilityReportApproved meaning is missing after GET settles", async () => {
  const user = userEvent.setup();

  const missingConclusionBase = makeReport({ id: 2, version: 3 });
  const net1 = installAdapter({
    ...missingConclusionBase,
    snapshot: {
      ...missingConclusionBase.snapshot,
      protocol: {
        ...missingConclusionBase.snapshot.protocol,
        signatureMeanings: { ...detail.signatureMeanings, StabilityConclusionSigned: "" }
      }
    }
  });
  const r1 = renderPage(["Stability.View", "Stability.Manage"], 12);
  await waitFor(() => expect(net1.gets).toContain("/stability/protocols/42/report"));
  await user.click(await screen.findByRole("button", { name: "Sign conclusion" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig1.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig1.getByLabelText(/Conclusion/i), "Supports shelf life.");
  await user.type(sig1.getByLabelText(/^Password/), "secret");
  expect(sig1.getByRole("button", { name: "Sign conclusion" })).toHaveProperty("disabled", true);
  expect(net1.requests).toEqual([]);
  r1.unmount();

  const missingApproveBase = makeReport({
    id: 2,
    version: 4,
    conclusion: "Acceptable.",
    conclusionByUserId: 81,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", meaning: "StabilityConclusionSigned", meaningText: "Server conclusion statement" }]
  });
  const net2 = installAdapter({
    ...missingApproveBase,
    snapshot: {
      ...missingApproveBase.snapshot,
      protocol: {
        ...missingApproveBase.snapshot.protocol,
        signatureMeanings: { ...detail.signatureMeanings, StabilityReportApproved: "" }
      }
    }
  });
  renderPage(["Stability.View", "Stability.Approve"], 99);
  await waitFor(() => expect(net2.gets).toContain("/stability/protocols/42/report"));
  await user.click(await screen.findByRole("button", { name: "Approve report" }));
  const sig2 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig2.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(sig2.getByLabelText(/^Password/), "secret");
  expect(sig2.getByRole("button", { name: "Sign and approve report" })).toHaveProperty("disabled", true);
  expect(net2.requests).toEqual([]);
});

it("GMP DEFECT (pinned) + GMP RISK (pinned): create report refusal stays on screen after 60s; sign conclusion enforces whitespace/untrimmed/autoComplete/paste, 400 refusal, and server-returned values", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter(makeReport());
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage(["Stability.View", "Stability.Manage"], 12);

  // Create report: urlencoded empty POST with PROTOCOL If-Match -> pending -> 400 lasting message -> retry -> 200 server values
  await user.click(await screen.findByRole("button", { name: "Create report draft" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report",
    body: undefined,
    headers: { Accept: stdHeaders.Accept, "Content-Type": "application/x-www-form-urlencoded", Authorization: stdHeaders.Authorization, "If-Match": '"19"' }
  });
  expect(screen.getByRole("button", { name: "Create report draft" })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Sign conclusion" })).toBeNull();

  net.pending[0].resolve(400, { message: "Protocol must be approved or discontinued before creating a report." });
  expect(await screen.findByText("Protocol must be approved or discontinued before creating a report.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  // The refusal stays on screen until dismissed or retried
  expect(screen.getByText("Protocol must be approved or discontinued before creating a report.")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Create report draft" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(screen.getByRole("button", { name: "Create report draft" })).toHaveProperty("disabled", true);
  const created = makeReport({
    id: 2,
    version: 3,
    snapshot: {
      ...makeReport().snapshot,
      deviations: [{ id: 9, number: "DEV-2026-09", title: "Server draft deviation" }]
    }
  });
  net.setReport(created);
  net.pending[1].resolve(200, { data: created });
  expect(await screen.findByText("DEV-2026-09")).toBeTruthy();

  // Sign conclusion: whitespace-only keeps Sign disabled; untrimmed conclusion sent raw; autoComplete + paste; 400 kept 60s; retry -> 200 server text
  await user.click(await screen.findByRole("button", { name: "Sign conclusion" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig.getByText("Server conclusion statement")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("sec-pass");
  expect(sig.getByRole("button", { name: "Sign conclusion" })).toHaveProperty("disabled", true);
  await user.type(sig.getByLabelText(/Conclusion/i), "   ");
  expect(sig.getByRole("button", { name: "Sign conclusion" })).toHaveProperty("disabled", true);
  await user.type(sig.getByLabelText(/Conclusion/i), "Supports 24M shelf life.");
  expect(sig.getByRole("button", { name: "Sign conclusion" })).toHaveProperty("disabled", false);
  await user.click(sig.getByRole("button", { name: "Sign conclusion" }));

  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report/conclusion",
    body: { conclusion: "   Supports 24M shelf life.", password: "sec-pass" },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  net.pending[2].resolve(400, { message: "Invalid signing password." });
  expect(await sig.findByText("Invalid signing password.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Invalid signing password."))).toBe(false);
  expect(sig.getByLabelText(/Conclusion/i)).toHaveProperty("value", "   Supports 24M shelf life.");
  expect(net.requests).toHaveLength(3);

  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("sec-pass-2");
  await user.click(sig.getByRole("button", { name: "Sign conclusion" }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report/conclusion",
    body: { conclusion: "   Supports 24M shelf life.", password: "sec-pass-2" },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const concluded = makeReport({
    ...created,
    version: 4,
    conclusion: "Server-recorded conclusion text",
    conclusionByUserId: 12,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", signedAtUtc: "2026-07-01T23:59:30Z", meaning: "StabilityConclusionSigned", meaningText: "Server conclusion statement" }]
  });
  net.setReport(concluded);
  net.pending[3].resolve(200, { data: concluded });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server-recorded conclusion text")).toBeTruthy();
});

it("GMP RISK (pinned): report approve hides control for conclusion signer instead of server refusal", async () => {
  const selfConcluded = makeReport({
    id: 2,
    version: 4,
    conclusion: "Acceptable.",
    conclusionByUserId: 12,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", meaning: "StabilityConclusionSigned", meaningText: "Server conclusion statement" }]
  });
  const net = installAdapter(selfConcluded);
  renderPage(["Stability.View", "Stability.Approve"], 12);
  expect(await screen.findByText("A different signer must approve this record.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve report" })).toBeNull();
  expect(net.requests).toEqual([]);
});

it("uploads attachment (full FormData parts + bytes on both attempts), exercises same-actor SoD, and approves report with separate snapshot signatures", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-01T23:59:50Z"));
  const protocolSignatures = [
    { ...signature, id: 11, entityType: "StabilityProtocol", signer: "Sam ProtocolAuthor", signedAtUtc: "2026-07-01T23:59:10Z", meaning: "StabilityProtocolAuthored", meaningText: "Server author statement" },
    { ...signature, id: 12, entityType: "StabilityProtocol", signer: "Rina ProtocolApprover", signedAtUtc: "2026-07-01T23:59:20Z", meaning: "StabilityProtocolApproved", meaningText: "Server approval statement" }
  ];
  const base = makeReport();
  // Stale display shows conclusionByUserId: 81 so actor 99 can submit, while authoritative record is owned by actor 99
  const concluded = makeReport({
    id: 2,
    version: 4,
    conclusion: "Acceptable.",
    conclusionByUserId: 81,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", signedAtUtc: "2026-07-01T23:59:30Z", meaning: "StabilityConclusionSigned", meaningText: "Server conclusion statement" }],
    snapshot: {
      ...base.snapshot,
      protocol: { ...base.snapshot.protocol, signatures: protocolSignatures }
    }
  });
  const net = installAdapter(concluded);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount } = renderPage(["Stability.View", "Stability.Manage", "Stability.Approve"], 99);

  // Near-midnight UTC manifestation for report conclusion signature AND separate snapshot protocol signatures
  await screen.findByText("Sam Section");
  const reportSigUl = screen.getByRole("heading", { name: "Signatures" }).parentElement?.nextElementSibling as HTMLElement;
  const reportSigItems = within(reportSigUl).getAllByRole("listitem");
  expect(reportSigItems).toHaveLength(1);
  expect(within(reportSigItems[0]).getByText("Sam Section")).toBeTruthy();
  expect(within(reportSigItems[0]).getByText("01 Jul 2026, 23:59:30 UTC")).toBeTruthy();
  expect(within(reportSigItems[0]).getByText(/Server conclusion statement/)).toBeTruthy();

  const protoSigUl = screen.getByRole("heading", { name: "Protocol signatures" }).parentElement?.nextElementSibling as HTMLElement;
  const protoSigItems = within(protoSigUl).getAllByRole("listitem");
  expect(protoSigItems).toHaveLength(2);
  expect(within(protoSigItems[0]).getByText("Sam ProtocolAuthor")).toBeTruthy();
  expect(within(protoSigItems[0]).getByText("01 Jul 2026, 23:59:10 UTC")).toBeTruthy();
  expect(within(protoSigItems[0]).getByText(/Server author statement/)).toBeTruthy();
  expect(within(protoSigItems[1]).getByText("Rina ProtocolApprover")).toBeTruthy();
  expect(within(protoSigItems[1]).getByText("01 Jul 2026, 23:59:20 UTC")).toBeTruthy();
  expect(within(protoSigItems[1]).getByText(/Server approval statement/)).toBeTruthy();

  // Attachment upload: full FormData part list + selected File identity/bytes on both attempts
  // Note: stabilityService.ts:201 omits Content-Type so pre-transport adapter sees Axios default urlencoded header until resolveConfig clears it for browser XHR FormData (axios/lib/helpers/resolveConfig.js:78-86).
  await user.click(screen.getByRole("button", { name: "Attach file" }));
  const uploadDlg = within(await screen.findByRole("dialog", { name: "Attach file · STB-2036-042" }));
  const pdfFile = new File(["pdf-bytes"], "shelf-life.pdf", { type: "application/pdf" });
  await user.upload(uploadDlg.getByLabelText(/File/i) as HTMLInputElement, pdfFile);
  await user.click(uploadDlg.getByRole("button", { name: "Attach file" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report/attachments",
    body: {
      isFormData: true,
      parts: [{ name: "file", fileName: "shelf-life.pdf", fileSize: 9, fileType: "application/pdf", content: "pdf-bytes", rawFile: pdfFile }]
    },
    headers: { Accept: stdHeaders.Accept, "Content-Type": "application/x-www-form-urlencoded", Authorization: stdHeaders.Authorization, "If-Match": '"4"' }
  });
  expect(uploadDlg.getByRole("button", { name: "Attach file" })).toHaveProperty("disabled", true);
  expect(uploadDlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Unsupported attachment type." });
  expect(await uploadDlg.findByText("Unsupported attachment type.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(uploadDlg.getByText("Unsupported attachment type."))).toBe(false);
  expect(net.requests).toHaveLength(1);

  await user.click(uploadDlg.getByRole("button", { name: "Attach file" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(uploadDlg.getByRole("button", { name: "Attach file" })).toHaveProperty("disabled", true);

  const withAttachment = makeReport({
    ...concluded,
    version: 5,
    snapshot: {
      ...concluded.snapshot,
      attachments: [{ id: 1, fileName: "server-renamed.pdf", contentType: "application/pdf", sizeBytes: 1234, sha256: "abc", uploadedAtUtc: "2026-07-01T23:59:45Z" }]
    }
  });
  net.setReport(withAttachment);
  net.pending[1].resolve(200, { data: { attachment: withAttachment.snapshot.attachments[0], reportVersion: 5 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("server-renamed.pdf")).toBeTruthy();
  expect(screen.getByText("1234 B")).toBeTruthy();
  expect(screen.getByText("01 Jul 2026, 23:59:45 UTC")).toBeTruthy();

  // Same-actor SoD refusal (99 === 99 authoritative owner) kept 60s + password cleared + write count unchanged
  await user.click(screen.getByRole("button", { name: "Approve report" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(document.activeElement).toBe(sig.getByRole("button", { name: "Cancel" }));
  expect(sig.getByText("Server report approval statement")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.click(sig.getByLabelText(/^Password/));
  await user.paste("rd-pass");
  await user.click(sig.getByRole("button", { name: "Sign and approve report" }));
  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report/approve",
    body: { password: "rd-pass" },
    headers: { ...stdHeaders, "If-Match": '"5"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  net.pending[2].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await sig.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(net.requests).toHaveLength(3);
  unmount();

  // Independent approver (actor 105 !== 99 and 105 !== 81): wrong password 400 -> retry -> 200 issued report
  const netIndep = installAdapter(withAttachment);
  renderPage(["Stability.View", "Stability.Approve"], 105);
  await user.click(await screen.findByRole("button", { name: "Approve report" }));
  const sigIndep = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  await user.click(sigIndep.getByLabelText(/^Password/));
  await user.paste("rd-bad");
  await user.click(sigIndep.getByRole("button", { name: "Sign and approve report" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(1));
  netIndep.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await sigIndep.findByText("Invalid signing password.")).toBeTruthy();

  await user.click(sigIndep.getByLabelText(/^Password/));
  await user.paste("rd-pass-2");
  await user.click(sigIndep.getByRole("button", { name: "Sign and approve report" }));
  await waitFor(() => expect(netIndep.requests).toHaveLength(2));
  expect(netIndep.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/report/approve",
    body: { password: "rd-pass-2" },
    headers: { ...stdHeaders, "If-Match": '"5"' }
  });
  expect(sigIndep.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  const issuedReport = makeReport({
    ...withAttachment,
    version: 6,
    conclusion: "Server approved final conclusion",
    issuedAtUtc: "2026-07-02T00:00:05Z",
    signatures: [
      ...withAttachment.signatures,
      { ...signature, id: 4, signer: "Rina RD", signedAtUtc: "2026-07-02T00:00:05Z", meaning: "StabilityReportApproved", meaningText: "Server report approval statement" }
    ],
    snapshot: {
      ...withAttachment.snapshot,
      protocol: {
        ...withAttachment.snapshot.protocol,
        protocol: { ...withAttachment.snapshot.protocol.protocol, status: "Completed" }
      }
    }
  });
  netIndep.setReport(issuedReport);
  netIndep.pending[1].resolve(200, { data: issuedReport });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Issued 02 Jul 2026, 00:00:05 UTC")).toBeTruthy();
  expect(screen.getByText("Server approved final conclusion")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve report" })).toBeNull();
  const finalSigUl = screen.getByRole("heading", { name: "Signatures" }).parentElement?.nextElementSibling as HTMLElement;
  const finalSigItems = within(finalSigUl).getAllByRole("listitem");
  expect(finalSigItems).toHaveLength(2);
  expect(within(finalSigItems[1]).getByText("Rina RD")).toBeTruthy();
  expect(within(finalSigItems[1]).getByText("02 Jul 2026, 00:00:05 UTC")).toBeTruthy();
  expect(within(finalSigItems[1]).getByText(/Server report approval statement/)).toBeTruthy();
});
