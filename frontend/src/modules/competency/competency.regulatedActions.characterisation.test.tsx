import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import type {
  AnalystQualificationDto,
  CompetencyMatrixDto,
  CompetencySettingDto,
  GateImpactDto
} from "../../services/competencyService";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { GateSettingsCard } from "./GateSettingsCard";
import { MyQualificationsPage } from "./MyQualificationsPage";
import { OverrideDialog, type OverrideCandidate } from "./OverrideDialog";
import { QualificationMatrixPage } from "./QualificationMatrixPage";
import { QualifyDialog } from "./QualifyDialog";
import { WithdrawDialog } from "./WithdrawDialog";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

const standardHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function useRefusalClock(nowIso?: string) {
  vi.useFakeTimers();
  if (nowIso) vi.setSystemTime(new Date(nowIso));
  // Testing Library detects fake timers through Jest's timer API.
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advanceSixtySeconds() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

function refusal(code: string, message: string) {
  return {
    success: false,
    data: null,
    errors: null,
    message,
    errorDetails: [{ code, message }]
  };
}

function makeUser() {
  return vi.isFakeTimers()
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
}

interface CompetencyFixtures {
  meanings?: Partial<SignatureMeaningCatalogue>;
  deferMeanings?: boolean;
  settings?: CompetencySettingDto;
  impact?: GateImpactDto;
  impactError?: boolean;
  matrix?: CompetencyMatrixDto;
  onGetMatrix?: (call: number) => CompetencyMatrixDto;
  myMatrix?: CompetencyMatrixDto;
  myAssignments?: unknown[];
  sections?: { sectionId: number; sectionCode: string; sectionName: string }[];
}

function setupAdapter(fixtures: CompetencyFixtures = {}) {
  const requests: CapturedRequest[] = [];
  const writes: ((status: number, data?: object) => void)[] = [];
  const reads: { url: string; resolve: (status: number, data?: object) => void }[] = [];
  const deferredMeanings: ((meanings: Partial<SignatureMeaningCatalogue>) => void)[] = [];
  let matrixCalls = 0;

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    if (config.method === "get") {
      const url = config.url ?? "";
      if (url === "/signature-meanings") {
        if (fixtures.deferMeanings) {
          return new Promise((resolve) => {
            deferredMeanings.push((meanings) => resolve(reply(200, { data: meanings })));
          });
        }
        return Promise.resolve(reply(200, { data: fixtures.meanings ?? {} }));
      }
      if (/^\/competency\/settings\/\d+$/.test(url)) {
        return Promise.resolve(reply(200, { data: fixtures.settings }));
      }
      if (/^\/competency\/settings\/\d+\/impact$/.test(url)) {
        if (fixtures.impactError) {
          const errResp = reply(500, { success: false, data: null, errors: null, message: "An unexpected error occurred." });
          return Promise.reject(new AxiosError("Impact failed", undefined, config, undefined, errResp));
        }
        return Promise.resolve(reply(200, { data: fixtures.impact }));
      }
      if (url === "/org/my-sections") {
        return Promise.resolve(reply(200, { data: fixtures.sections ?? [] }));
      }
      if (url === "/competency/matrix/my") {
        return Promise.resolve(reply(200, { data: fixtures.myMatrix }));
      }
      if (/^\/competency\/matrix\/\d+$/.test(url)) {
        const idx = matrixCalls++;
        const data = fixtures.onGetMatrix ? fixtures.onGetMatrix(idx) : fixtures.matrix;
        return Promise.resolve(reply(200, { data }));
      }
      if (url === "/document-control/training-assignments/my-assignments") {
        return Promise.resolve(reply(200, { data: fixtures.myAssignments ?? [] }));
      }
      return new Promise((resolve, reject) => {
        reads.push({
          url,
          resolve: (status, data = {}) => {
            const response = reply(status, data);
            if (status < 400) resolve(response);
            else reject(new AxiosError("Read failed", undefined, config, undefined, response));
          }
        });
      });
    }

    const body =
      config.data instanceof FormData
        ? Array.from(config.data.entries()).map(([k, v]) => [k, v instanceof File ? `File(${v.name},${v.type})` : v])
        : config.data
          ? JSON.parse(String(config.data))
          : undefined;

    requests.push({
      method: config.method,
      url: config.url,
      headers: { ...config.headers.toJSON() },
      body
    });

    return new Promise((resolve, reject) => {
      writes.push((status, data = { data: {} }) => {
        const response = reply(status, data);
        if (status < 400) resolve(response);
        else reject(new AxiosError("Request failed", undefined, config, undefined, response));
      });
    });
  };

  return { requests, writes, reads, deferredMeanings };
}

function signInActor(userId: number, username: string, permissions: string[]) {
  signInForTest(userId);
  localStorage.setItem("microlims_username", username);
  localStorage.setItem("microlims_full_name", "Hana Head");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_role_name", "Section Head");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function mountTree(ui: React.ReactElement, userId = 7, username = "hana.head", permissions = [PERMISSIONS.COMPETENCY_MANAGE, PERMISSIONS.COMPETENCY_OVERRIDE]) {
  signInActor(userId, username, permissions);
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          {ui}
          <Toaster />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

const candidates: OverrideCandidate[] = [
  { userId: 7, fullName: "Hana Head", reason: "Self candidate in list" },
  { userId: 14, fullName: "Omar Saleh", reason: "Omar Saleh is not qualified for TAMC." }
];

describe("Competency regulated actions characterization", () => {
  it("override uses /signature-meanings (blocks Sign until loaded), sends exact payload and displays self-override refusal after 60s", async () => {
    useRefusalClock();
    const { requests, writes, deferredMeanings } = setupAdapter({
      deferMeanings: true
    });
    const onGranted = vi.fn();
    const onClose = vi.fn();
    const user = makeUser();

    mountTree(
      <OverrideDialog
        open
        testOrderId={501}
        testLabel="TAMC — Total Aerobic Microbial Count"
        candidates={candidates}
        defaultAnalystUserId={7}
        onClose={onClose}
        onGranted={onGranted}
      />
    );

    // Blank / whitespace reason blocks advancing to signature
    const reasonInput = screen.getByRole("textbox", { name: /Reason for override/i });
    await user.type(reasonInput, "   ");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    expect(await screen.findByText("Override reason is required.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();

    await user.clear(reasonInput);
    await user.type(reasonInput, "  Self override check  ");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() => expect(deferredMeanings).toHaveLength(1));

    const passInput = sigDialog.getByLabelText(/^Password/) as HTMLInputElement;
    expect(passInput.getAttribute("autocomplete")).toBe("current-password");
    await user.click(passInput);
    await user.paste("head-pass");
    expect(passInput.value).toBe("head-pass");
    // Sign stays disabled while the server sentence has not loaded.
    expect(sigDialog.getByRole("button", { name: "Sign and grant override" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);

    await act(async () => {
      deferredMeanings[0]({ CompetencyOverride: "I grant a one-time competency override for this test order, for the reason stated." });
    });
    expect(await sigDialog.findByText("I grant a one-time competency override for this test order, for the reason stated.")).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: "Sign and grant override" })).toHaveProperty("disabled", false);
    await user.click(sigDialog.getByRole("button", { name: "Sign and grant override" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/test-orders/501/override",
      headers: standardHeaders,
      body: {
        analystUserId: 7,
        reason: "Self override check",
        password: "head-pass"
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sigDialog.queryByText("You cannot override your own competency.")).toBeNull();
    expect(onGranted).not.toHaveBeenCalled();

    // Server enforcement is covered by CompetencyOverridePostgresTests.cs:86.
    const sodText = "You cannot override your own competency.";
    writes[0](400, refusal("Competency.OverrideSelf", sodText));

    expect(await sigDialog.findByText(sodText)).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sigDialog.getByText(sodText)).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(onGranted).not.toHaveBeenCalled();
  });

  it.each([
    ["Competency.OverrideReasonRequired", "Enter an override reason of 1 to 2000 characters."],
    ["Competency.OverrideAlreadySignedOff", "You already reviewed or decided approval for this sample, so you cannot grant a competency override."],
    ["Competency.OverrideOrderClosed", "This test order is not open for a competency override."],
    ["Competency.OverrideAnalystIneligible", "This analyst is not eligible for assignment to the test order."],
    ["Competency.OverrideAlreadyActive", "This test order already has an active competency override."],
    ["Competency.OverrideNotNeeded", "A competency override is not needed."],
    ["Competency.OverridePasswordFailed", "Signature password verification failed."],
    ["Competency.OverrideConcurrencyConflict", "The test changed. Refresh and try again."]
  ])("override pins server refusal %s after 60s with password cleared and zero retry", async (code, message) => {
    useRefusalClock();
    const { requests, writes } = setupAdapter({
      meanings: { CompetencyOverride: "I grant a one-time competency override for this test order, for the reason stated." }
    });
    const onGranted = vi.fn();
    const user = makeUser();

    mountTree(
      <OverrideDialog
        open
        testOrderId={502}
        testLabel="TAMC"
        candidates={candidates}
        defaultAnalystUserId={14}
        onClose={vi.fn()}
        onGranted={onGranted}
      />
    );

    await user.type(screen.getByRole("textbox", { name: /Reason for override/i }), "Valid reason");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await sigDialog.findByText("I grant a one-time competency override for this test order, for the reason stated.");
    await user.type(sigDialog.getByLabelText(/^Password/), "secret-123");
    await user.click(sigDialog.getByRole("button", { name: "Sign and grant override" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/test-orders/502/override",
      headers: standardHeaders,
      body: { analystUserId: 14, reason: "Valid reason", password: "secret-123" }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sigDialog.queryByText(message)).toBeNull();
    expect(onGranted).not.toHaveBeenCalled();

    writes[0](400, refusal(code, message));

    expect(await sigDialog.findByText(message)).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sigDialog.getByText(message)).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(onGranted).not.toHaveBeenCalled();
  });

  it("override pins 2000/2001-char reason boundary: 2000 succeeds and 2001 is sent to server and refused with OverrideReasonRequired", async () => {
    useRefusalClock();
    const { requests, writes } = setupAdapter({
      meanings: { CompetencyOverride: "I grant a one-time competency override for this test order, for the reason stated." }
    });
    const onGranted = vi.fn();
    const onClose = vi.fn();
    const user = makeUser();
    const reason2000 = "x".repeat(2000);

    mountTree(
      <OverrideDialog
        open
        testOrderId={504}
        testLabel="TAMC"
        candidates={candidates}
        defaultAnalystUserId={14}
        onClose={onClose}
        onGranted={onGranted}
      />
    );

    const reasonInput = screen.getByRole("textbox", { name: /Reason for override/i });
    await user.click(reasonInput);
    await user.paste(reason2000);
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    const sig2000 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await sig2000.findByText("I grant a one-time competency override for this test order, for the reason stated.");
    await user.type(sig2000.getByLabelText(/^Password/), "head-pass");
    await user.click(sig2000.getByRole("button", { name: "Sign and grant override" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/test-orders/504/override",
      headers: standardHeaders,
      body: { analystUserId: 14, reason: reason2000, password: "head-pass" }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    writes[0](200, { data: 890 });
    await waitFor(() => expect(onGranted).toHaveBeenCalledWith(890));

    cleanup();
    startNewLabsSession();

    const over = setupAdapter({
      meanings: { CompetencyOverride: "I grant a one-time competency override for this test order, for the reason stated." }
    });
    const onGrantedOver = vi.fn();
    const reason2001 = "y".repeat(2001);
    mountTree(
      <OverrideDialog
        open
        testOrderId={505}
        testLabel="TAMC"
        candidates={candidates}
        defaultAnalystUserId={14}
        onClose={vi.fn()}
        onGranted={onGrantedOver}
      />
    );

    const overInput = screen.getByRole("textbox", { name: /Reason for override/i });
    await user.click(overInput);
    await user.paste(reason2001);
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    const sig2001 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await sig2001.findByText("I grant a one-time competency override for this test order, for the reason stated.");
    await user.type(sig2001.getByLabelText(/^Password/), "head-pass");
    await user.click(sig2001.getByRole("button", { name: "Sign and grant override" }));

    await waitFor(() => expect(over.requests).toHaveLength(1));
    expect(over.requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/test-orders/505/override",
      headers: standardHeaders,
      body: { analystUserId: 14, reason: reason2001, password: "head-pass" }
    });
    const refusalText = "Enter an override reason of 1 to 2000 characters.";
    over.writes[0](400, refusal("Competency.OverrideReasonRequired", refusalText));
    expect(await sig2001.findByText(refusalText)).toBeTruthy();
    expect(sig2001.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sig2001.getByText(refusalText)).toBeTruthy();
    expect(over.requests).toHaveLength(1);
    expect(onGrantedOver).not.toHaveBeenCalled();
  });

  it("override resolves server-returned overrideId and closes only after response", async () => {
    const { requests, writes } = setupAdapter({
      meanings: { CompetencyOverride: "I grant a one-time competency override for this test order, for the reason stated." }
    });
    const onGranted = vi.fn();
    const onClose = vi.fn();
    const user = makeUser();

    mountTree(
      <OverrideDialog
        open
        testOrderId={503}
        testLabel="TAMC"
        candidates={candidates}
        defaultAnalystUserId={14}
        onClose={onClose}
        onGranted={onGranted}
      />
    );

    await user.type(screen.getByRole("textbox", { name: /Reason for override/i }), "Supervised bench run");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await sigDialog.findByText("I grant a one-time competency override for this test order, for the reason stated.");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and grant override" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/test-orders/503/override",
      headers: standardHeaders,
      body: { analystUserId: 14, reason: "Supervised bench run", password: "head-pass" }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onGranted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    writes[0](200, { data: 889 });
    await waitFor(() => expect(onGranted).toHaveBeenCalledWith(889));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    { zone: "America/New_York", localDay: "2026-11-30", rejectedDay: "2026-12-01" },
    { zone: "Asia/Tokyo", localDay: "2026-12-01", rejectedDay: "2026-12-02" }
  ])("GMP DEFECT (pinned): qualify uses the $zone browser day for default, max and validation; displays the self-qualification refusal", async ({ zone, localDay, rejectedDay }) => {
    // Africa/Cairo LabToday is December 1 at this instant (QualificationService.cs:47, LabClock.cs:41).
    vi.stubEnv("TZ", zone);
    useRefusalClock("2026-11-30T23:30:00Z");

    const { requests, writes } = setupAdapter({
      meanings: { AnalystQualified: "Analyst qualified (server)" }
    });
    const onQualified = vi.fn();
    const user = makeUser();

    mountTree(
      <QualifyDialog
        open
        userId={7}
        analystName="Hana Head"
        testDefinitionId={10}
        testLabel="TAMC"
        onClose={vi.fn()}
        onQualified={onQualified}
      />,
      7
    );

    const dateInput = screen.getByLabelText(/Qualified On/i) as HTMLInputElement;
    expect(dateInput.value).toBe(localDay);
    expect(dateInput.max).toBe(localDay);

    // Blank evidence blocks Continue to Sign
    await user.type(screen.getByRole("textbox", { name: /Evidence/i }), "   ");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    expect(await screen.findByText("Evidence is required.")).toBeTruthy();

    await user.clear(screen.getByRole("textbox", { name: /Evidence/i }));
    await user.type(screen.getByRole("textbox", { name: /Evidence/i }), "  Observed 3 plate counts  ");
    await user.clear(dateInput);
    await user.type(dateInput, rejectedDay);
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));
    expect(await screen.findByText("Qualified-on date cannot be in the future.")).toBeInstanceOf(HTMLElement);
    expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
    expect(requests).toEqual([]);
    await user.clear(dateInput);
    await user.type(dateInput, localDay);
    await user.type(screen.getByRole("spinbutton", { name: /Evidence Sample ID/i }), "91");
    const file = new File(["cert"], "cert.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/Attachments/i), file);
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() => expect(sigDialog.getByText("Analyst qualified (server)")).toBeTruthy());
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and qualify" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].method).toBe("post");
    expect(requests[0].url).toBe("/competency/qualifications");
    expect(requests[0].headers.Authorization).toBe("Bearer h.e30=.s");
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(requests[0].body).toStrictEqual([
      ["UserId", "7"],
      ["TestDefinitionId", "10"],
      ["Basis", "ObservedPractice"],
      ["Evidence", "Observed 3 plate counts"],
      ["EvidenceSampleId", "91"],
      ["QualifiedOn", localDay],
      ["Password", "head-pass"],
      ["Attachments", "File(cert.pdf,application/pdf)"]
    ]);
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onQualified).not.toHaveBeenCalled();

    // Server enforcement is covered by AnalystQualificationPostgresTests.cs:203.
    const sodMessage = "You cannot qualify yourself.";
    writes[0](400, refusal("Competency.QualificationSelfSign", sodMessage));

    expect(await sigDialog.findByText(sodMessage)).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sigDialog.getByText(sodMessage)).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(onQualified).not.toHaveBeenCalled();
  });

  it("qualify resolves server-returned qualification, closes only after response, and shows success toast", async () => {
    const { requests, writes } = setupAdapter({
      meanings: { AnalystQualified: "Analyst qualified (server)" }
    });
    const onQualified = vi.fn();
    const onClose = vi.fn();
    const user = makeUser();

    mountTree(
      <QualifyDialog
        open
        userId={101}
        analystName="Mona Ali"
        testDefinitionId={10}
        testLabel="TAMC"
        onClose={onClose}
        onQualified={onQualified}
      />
    );

    await user.type(screen.getByRole("textbox", { name: /Evidence/i }), "Observed 3 plate counts");
    const dateInput = screen.getByLabelText(/Qualified On/i) as HTMLInputElement;
    await user.clear(dateInput);
    await user.type(dateInput, "2026-11-15");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() => expect(sigDialog.getByText("Analyst qualified (server)")).toBeTruthy());
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and qualify" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].method).toBe("post");
    expect(requests[0].url).toBe("/competency/qualifications");
    expect(requests[0].headers.Authorization).toBe("Bearer h.e30=.s");
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(requests[0].body).toStrictEqual([
      ["UserId", "101"],
      ["TestDefinitionId", "10"],
      ["Basis", "ObservedPractice"],
      ["Evidence", "Observed 3 plate counts"],
      ["QualifiedOn", "2026-11-15"],
      ["Password", "head-pass"]
    ]);
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onQualified).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const createdQual: AnalystQualificationDto = {
      id: 777,
      version: 1,
      userId: 101,
      testDefinitionId: 10,
      basis: "ObservedPractice",
      evidence: "Observed 3 plate counts",
      evidenceSampleId: null,
      qualifiedOn: "2026-11-15",
      expiresOn: "2027-11-15",
      signature: {
        userFullName: "Hana Head",
        username: "hana.head",
        roleName: "Section Head",
        meaningOfSignature: "Analyst qualified (server)",
        signedAt: "2026-11-30T10:00:00Z",
        comment: null
      },
      withdrawnOn: null,
      withdrawnReason: null,
      withdrawalSignature: null,
      attachments: []
    };
    writes[0](200, { data: createdQual });

    await waitFor(() => expect(onQualified).toHaveBeenCalledWith(createdQual));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Analyst qualification recorded.")).toBeTruthy();
  });

  it("qualify blocks Sign when AnalystQualified meaning settles blank from deferred GET /signature-meanings", async () => {
    const { requests, deferredMeanings } = setupAdapter({ deferMeanings: true });
    const user = makeUser();

    mountTree(
      <QualifyDialog
        open
        userId={101}
        analystName="Mona Ali"
        testDefinitionId={10}
        testLabel="TAMC"
        onClose={vi.fn()}
        onQualified={vi.fn()}
      />
    );

    await user.type(screen.getByRole("textbox", { name: /Evidence/i }), "Observed run");
    await user.click(screen.getByRole("button", { name: "Continue to Sign" }));

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() => expect(deferredMeanings).toHaveLength(1));

    await act(async () => {
      deferredMeanings[0]({ AnalystQualified: "  " });
    });

    await waitFor(() =>
      expect(sigDialog.getByRole("alert").textContent).toBe(
        "The recorded signature statement is unavailable. Close and reload before signing."
      )
    );
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.getByRole("button", { name: "Sign and qualify" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });

  it.each(["AnalystQualificationWithdrawn", "CompetencyGateChanged"] as const)(
    "%s blocks Sign when its catalogue entry settles blank",
    async (meaning) => {
      const { requests, deferredMeanings } = setupAdapter({
        deferMeanings: true,
        settings: { sectionId: 1, gateEnabled: false, reminderDaysBeforeExpiry: 30, changedAt: null, changedByName: null, version: 2 },
        impact: { sectionId: 1, totalRefusedOrders: 0, analysts: [] }
      });
      const user = makeUser();
      const withdraw = meaning === "AnalystQualificationWithdrawn";
      if (withdraw) {
        mountTree(<WithdrawDialog open qualificationId={57} version={5} analystName="Mona Ali"
          testLabel="TAMC" onClose={vi.fn()} onWithdrawn={vi.fn()} />);
      } else {
        mountTree(<GateSettingsCard sectionId={1} />);
        await user.click(await screen.findByRole("button", { name: "Turn Gate On" }));
      }

      const signature = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
      await waitFor(() => expect(deferredMeanings).toHaveLength(1));
      await act(async () => deferredMeanings[0]({ [meaning]: "  " }));
      await user.type(signature.getByRole("textbox", {
        name: withdraw ? /Reason for withdrawal/i : /Reason for changing gate/i
      }), "Approved change");
      await user.type(signature.getByLabelText(/^Password/), "head-pass");
      expect(signature.getByRole("alert").textContent).toContain(
        "The recorded signature statement is unavailable. Close and reload before signing."
      );
      expect(signature.getByRole("button", { name: withdraw ? "Sign and withdraw" : "Sign and turn on" })).toHaveProperty("disabled", true);
      expect(requests).toEqual([]);
    }
  );

  it("GMP QUESTION: withdraw sends QUOTED If-Match header, uses /signature-meanings, blocks blank reason, and persists server refusal after 60s", async () => {
    useRefusalClock();
    const { requests, writes } = setupAdapter({
      meanings: { AnalystQualificationWithdrawn: "Analyst qualification withdrawn (server)" }
    });
    const onWithdrawn = vi.fn();
    const user = makeUser();

    mountTree(
      <WithdrawDialog
        open
        qualificationId={55}
        version={9}
        analystName="Mona Ali"
        testLabel="TAMC"
        onClose={vi.fn()}
        onWithdrawn={onWithdrawn}
      />
    );

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() =>
      expect(sigDialog.getByText("Analyst qualification withdrawn (server)")).toBeTruthy()
    );
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for withdrawal/i }), "   ");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.getByRole("button", { name: "Sign and withdraw" })).toHaveProperty("disabled", true);

    await user.clear(sigDialog.getByRole("textbox", { name: /Reason for withdrawal/i }));
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for withdrawal/i }), "  SOP revised  ");
    await user.click(sigDialog.getByRole("button", { name: "Sign and withdraw" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/qualifications/55/withdraw",
      headers: { ...standardHeaders, "If-Match": '"9"' },
      body: { reason: "SOP revised", password: "head-pass" }
    });
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sigDialog.queryByText("The qualification has already been withdrawn.")).toBeNull();
    expect(onWithdrawn).not.toHaveBeenCalled();

    writes[0](400, refusal("Competency.QualificationAlreadyWithdrawn", "The qualification has already been withdrawn."));
    expect(await sigDialog.findByText("The qualification has already been withdrawn.")).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    expect(sigDialog.getByRole("textbox", { name: /Reason for withdrawal/i })).toHaveProperty("value", "  SOP revised  ");

    await advanceSixtySeconds();
    expect(sigDialog.getByText("The qualification has already been withdrawn.")).toBeTruthy();
    expect(requests).toHaveLength(1);
    expect(onWithdrawn).not.toHaveBeenCalled();
  });

  it("withdraw resolves server-returned qualification, closes only after response, and shows success toast", async () => {
    const { requests, writes } = setupAdapter({
      meanings: { AnalystQualificationWithdrawn: "Analyst qualification withdrawn (server)" }
    });
    const onWithdrawn = vi.fn();
    const onClose = vi.fn();
    const user = makeUser();

    mountTree(
      <WithdrawDialog
        open
        qualificationId={58}
        version={12}
        analystName="Mona Ali"
        testLabel="TAMC"
        onClose={onClose}
        onWithdrawn={onWithdrawn}
      />
    );

    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() =>
      expect(sigDialog.getByText("Analyst qualification withdrawn (server)")).toBeTruthy()
    );
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for withdrawal/i }), "  Analyst transferred  ");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and withdraw" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/qualifications/58/withdraw",
      headers: { ...standardHeaders, "If-Match": '"12"' },
      body: { reason: "Analyst transferred", password: "head-pass" }
    });
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onWithdrawn).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const withdrawnQual: AnalystQualificationDto = {
      id: 58,
      version: 13,
      userId: 101,
      testDefinitionId: 10,
      basis: "ObservedPractice",
      evidence: "Observed 3 plate counts",
      evidenceSampleId: null,
      qualifiedOn: "2026-10-01",
      expiresOn: "2027-10-01",
      signature: {
        userFullName: "Hana Head",
        username: "hana.head",
        roleName: "Section Head",
        meaningOfSignature: "Analyst qualified (server)",
        signedAt: "2026-10-01T10:00:00Z",
        comment: null
      },
      withdrawnOn: "2026-11-30T11:00:00Z",
      withdrawnReason: "Analyst transferred",
      withdrawalSignature: {
        userFullName: "Hana Head",
        username: "hana.head",
        roleName: "Section Head",
        meaningOfSignature: "Analyst qualification withdrawn (server)",
        signedAt: "2026-11-30T11:00:00Z",
        comment: "Analyst transferred"
      },
      attachments: []
    };
    writes[0](200, { data: withdrawnQual });

    await waitFor(() => expect(onWithdrawn).toHaveBeenCalledWith(withdrawnQual));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Qualification withdrawn.")).toBeTruthy();
  });

  it("gate settings & reminder days: setGate sends signed payload with expectedVersion (no If-Match), blocks when impact fails, renders server changedAt with TZ; reminderDays is unsigned (GMP RISK)", async () => {
    vi.stubEnv("TZ", "UTC");
    const initialSetting: CompetencySettingDto = {
      sectionId: 1,
      gateEnabled: false,
      reminderDaysBeforeExpiry: 30,
      changedAt: null,
      changedByName: null,
      version: 2
    };
    const updatedGate: CompetencySettingDto = {
      sectionId: 1,
      gateEnabled: true,
      reminderDaysBeforeExpiry: 30,
      changedAt: "2026-11-30T23:30:00Z",
      changedByName: "Hana Head",
      version: 3
    };
    const updatedReminder: CompetencySettingDto = {
      ...updatedGate,
      reminderDaysBeforeExpiry: 365,
      version: 4
    };

    const { requests, writes } = setupAdapter({
      meanings: { CompetencyGateChanged: "Competency gate changed (server)" },
      settings: initialSetting,
      impact: { sectionId: 1, totalRefusedOrders: 0, analysts: [] }
    });
    const user = makeUser();

    mountTree(<GateSettingsCard sectionId={1} />);
    expect(await screen.findByText("Gate Disabled")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Turn Gate On" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() =>
      expect(sigDialog.getByText("Competency gate changed (server)")).toBeTruthy()
    );
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i }), "   ");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.getByRole("button", { name: "Sign and turn on" })).toHaveProperty("disabled", true);

    await user.clear(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i }));
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i }), " Go-live enforcement ");
    await user.click(sigDialog.getByRole("button", { name: "Sign and turn on" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/settings/1/gate",
      headers: standardHeaders,
      body: { enabled: true, reason: "Go-live enforcement", password: "head-pass", expectedVersion: 2 }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.getByText("Gate Disabled")).toBeTruthy();
    expect(screen.queryByText("Gate Enabled")).toBeNull();

    writes[0](200, { data: updatedGate });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull()
    );
    expect(await screen.findByText("Gate Enabled")).toBeTruthy();
    expect(screen.getByText("Last changed by Hana Head on 30 Nov 2026, 23:30 UTC")).toBeInstanceOf(HTMLElement);

    // Reminder days boundary (unsigned, no reason - GMP RISK)
    const reminderInput = screen.getByRole("spinbutton", { name: /Expiry reminder window/i });
    await user.clear(reminderInput);
    await user.type(reminderInput, "366");
    await user.click(screen.getByRole("button", { name: "Save reminder" }));
    expect(await screen.findByText("Enter a whole number between 1 and 365, or leave empty.")).toBeTruthy();
    expect(requests).toHaveLength(1);

    await user.clear(reminderInput);
    await user.type(reminderInput, "365");
    await user.click(screen.getByRole("button", { name: "Save reminder" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "put",
      url: "/competency/settings/1/reminder-days",
      headers: standardHeaders,
      body: { reminderDaysBeforeExpiry: 365, expectedVersion: 3 }
    });
    expect(requests[1].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Save reminder" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("Expiry reminder window: 365 days")).toBeNull();
    writes[1](200, { data: updatedReminder });
    expect(await screen.findByText("Expiry reminder window: 365 days")).toBeTruthy();
  });

  it("gate settings signed refusal keeps refusal text and reason after 60s with password cleared and zero extra writes", async () => {
    useRefusalClock();
    const initialSetting: CompetencySettingDto = {
      sectionId: 1,
      gateEnabled: false,
      reminderDaysBeforeExpiry: 30,
      changedAt: null,
      changedByName: null,
      version: 2
    };
    const { requests, writes } = setupAdapter({
      meanings: { CompetencyGateChanged: "Competency gate changed (server)" },
      settings: initialSetting,
      impact: { sectionId: 1, totalRefusedOrders: 0, analysts: [] }
    });
    const onChanged = vi.fn();
    const user = makeUser();

    mountTree(<GateSettingsCard sectionId={1} onChanged={onChanged} />);
    expect(await screen.findByText("Gate Disabled")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Turn Gate On" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
    await waitFor(() =>
      expect(sigDialog.getByText("Competency gate changed (server)")).toBeTruthy()
    );
    await user.type(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i }), "Go-live enforcement");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and turn on" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/competency/settings/1/gate",
      headers: standardHeaders,
      body: { enabled: true, reason: "Go-live enforcement", password: "head-pass", expectedVersion: 2 }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Electronic signature/i })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onChanged).not.toHaveBeenCalled();

    const refusalMsg = "The competency settings changed after they were loaded. Reload and try again.";
    writes[0](400, refusal("Competency.GateVersionStale", refusalMsg));
    expect(await sigDialog.findByText(refusalMsg)).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    expect(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i })).toHaveProperty("value", "Go-live enforcement");

    await advanceSixtySeconds();
    expect(sigDialog.getByText(refusalMsg)).toBeTruthy();
    expect(sigDialog.getByRole("textbox", { name: /Reason for changing gate/i })).toHaveProperty("value", "Go-live enforcement");
    expect(requests).toHaveLength(1);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("GMP QUESTION: the matrix shows Withdrawn and expiry, but no withdrawal timestamp; plain expiry dates stay unshifted", async () => {
    useRefusalClock("2026-11-30T23:30:00Z");

    vi.stubEnv("TZ", "UTC");
    // The matrix DTO omits withdrawnOn. Even if supplied on the wire, the cell does not render it.
    const withdrawnCell = {
      userId: 21, testDefinitionId: 10, status: "Withdrawn" as const,
      expiresOn: "2027-06-01", qualificationId: 55, version: 4, withdrawnOn: "2026-11-30T11:00:00Z"
    };
    const matrix: CompetencyMatrixDto = {
      sectionId: 1,
      page: 1,
      pageSize: 25,
      totalCount: 1,
      tests: [
        { testDefinitionId: 10, code: "TAMC", displayName: "Total Aerobic Microbial Count", sop: { documentCode: "SOP-01", revisionNumber: "2" } },
        { testDefinitionId: 11, code: "TYMC", displayName: "Yeast & Mold", sop: null }
      ],
      analysts: [
        {
          userId: 21,
          analystName: "Mona Ali",
          cells: [
            withdrawnCell,
            { userId: 21, testDefinitionId: 11, status: "Qualified", expiresOn: "2026-11-30", qualificationId: 56, version: 2 }
          ]
        }
      ]
    };

    setupAdapter({
      sections: [{ sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology" }],
      settings: { sectionId: 1, gateEnabled: true, reminderDaysBeforeExpiry: 30, changedAt: null, changedByName: null, version: 1 },
      matrix
    });

    mountTree(<QualificationMatrixPage />);
    const withdrawnStatus = await screen.findByText("Withdrawn");
    expect(withdrawnStatus).toBeInstanceOf(HTMLElement);
    const withdrawnCellElement = withdrawnStatus.closest("td");
    expect(withdrawnCellElement?.textContent).toContain("Expires 01 Jun 2027");
    expect(withdrawnCellElement?.textContent).not.toMatch(/30 Nov 2026|11:00|2026-11-30/);
    expect(screen.getByText("Qualified")).toBeTruthy();
    expect(screen.getByText("Expires 30 Nov 2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw qualification for Mona Ali on TAMC — Total Aerobic Microbial Count" })).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw qualification for Mona Ali on TYMC — Yeast & Mold" })).toBeTruthy();

    cleanup();
    startNewLabsSession();

    setupAdapter({
      myMatrix: matrix,
      myAssignments: []
    });
    mountTree(<MyQualificationsPage />, 21, "mona.ali", []);
    expect(await screen.findByText("30 Nov 2026")).toBeTruthy();
    expect(screen.getByText("Withdrawn")).toBeTruthy();
  });

  it("gate settings blocks Turn Gate On when impact read fails and keeps zero writes", async () => {
    const { requests } = setupAdapter({
      settings: {
        sectionId: 1,
        gateEnabled: false,
        reminderDaysBeforeExpiry: null,
        changedAt: null,
        changedByName: null,
        version: 1
      },
      impactError: true
    });
    mountTree(<GateSettingsCard sectionId={1} />);
    expect(await screen.findByText("An unexpected error occurred.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn Gate On" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });
});

// Keep QualificationDto referenced for type-check clarity in test file
export type { AnalystQualificationDto };
