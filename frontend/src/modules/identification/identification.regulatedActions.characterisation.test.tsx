import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type {
  AttemptDto,
  IdentificationQueueItem,
  IsolateDetails,
  IsolateDto,
  MappingDto,
  SimpleTestType,
  ThresholdDto
} from "../../services/identificationService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { IsolatesPanel } from "./IsolatesPanel";
import { SectionHeadQueuesPage } from "./SectionHeadQueuesPage";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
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

function useRefusalClock() {
  vi.useFakeTimers();
  // Testing Library detects fake timers through Jest's timer API.
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advanceSixtySeconds() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

function refusal(code: string, message: string, params?: Record<string, string>) {
  return {
    success: false,
    data: null,
    errors: null,
    message,
    errorDetails: [{ code, message, ...(params ? { params } : {}) }]
  };
}

function makeUser() {
  return vi.isFakeTimers()
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
}

function makeIsolate(overrides: Partial<IsolateDto> = {}): IsolateDto {
  return {
    id: 101,
    number: "ISO-2026-00101",
    testOrderId: 12,
    workflowStepResultId: null,
    sampleLocationId: 44,
    parentIsolateId: null,
    medium: "TSA",
    plateRef: "P-1",
    colonyDescription: "Creamy convex colony",
    pickedByUserId: 3,
    pickedByName: "Pat Picker",
    pickedAtUtc: "2026-11-30T23:30:00Z",
    voidedAtUtc: null,
    voidedByUserId: null,
    voidReason: null,
    finalAttemptId: null,
    finalIdentity: null,
    finalIdentitySignatures: null,
    version: 42,
    ...overrides
  };
}

function makeAttempt(overrides: Partial<AttemptDto> = {}): AttemptDto {
  return {
    signatures: null,
    recordedByName: "Pat Picker",
    chosenByName: "Ana Chooser",
    id: 201,
    isolateId: 101,
    method: "ManualKit",
    reportedName: "Bacillus subtilis",
    organismId: 5,
    genusOnly: null,
    confidence: 96,
    confidenceText: null,
    status: "AwaitingConfirmation",
    analystChoice: "Accept",
    choiceReason: "Consistent colony morphology",
    confirmedByUserId: null,
    confirmedAtUtc: null,
    recordedByUserId: 3,
    recordedAtUtc: "2026-11-30T23:30:00Z",
    rawSha256: null,
    ingestVersionId: null,
    entryReason: null,
    kit: null,
    vitek: null,
    simpleTests: [],
    appliedMinConfidence: 85,
    chosenByUserId: 4,
    chosenGenus: null,
    version: 24,
    ...overrides
  };
}

interface AdapterFixtures {
  queue?: IdentificationQueueItem[];
  thresholds?: ThresholdDto[];
  mappings?: MappingDto[];
  locationIsolates?: IsolateDto[];
  isolateDetails?: IsolateDetails;
  allowedSimpleTests?: SimpleTestType[];
  organisms?: { id: number; scientificName: string; atccNumber: string | null; commonName: string | null; description: string | null }[];
  onGetIsolate?: (callIndex: number) => IsolateDetails;
  onGetLocationIsolates?: (callIndex: number) => IsolateDto[];
}

function setupAdapter(fixtures: AdapterFixtures) {
  const requests: CapturedRequest[] = [];
  const writes: ((status: number, data?: object) => void)[] = [];
  let isolateCalls = 0;
  let locationCalls = 0;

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
      if (url === "/identification/queue") {
        return Promise.resolve(reply(200, { data: fixtures.queue ?? [] }));
      }
      if (url === "/identification/thresholds") {
        return Promise.resolve(reply(200, { data: fixtures.thresholds ?? [] }));
      }
      if (url === "/identification/mappings") {
        return Promise.resolve(reply(200, { data: fixtures.mappings ?? [] }));
      }
      if (url === "/masterdata/organisms") {
        return Promise.resolve(reply(200, { data: fixtures.organisms ?? [] }));
      }
      if (/^\/identification\/sample-locations\/\d+\/isolates$/.test(url)) {
        const idx = locationCalls++;
        const rows = fixtures.onGetLocationIsolates
          ? fixtures.onGetLocationIsolates(idx)
          : (fixtures.locationIsolates ?? []);
        return Promise.resolve(reply(200, { data: rows }));
      }
      if (/^\/identification\/isolates\/\d+\/allowed-simple-tests$/.test(url)) {
        return Promise.resolve(reply(200, { data: fixtures.allowedSimpleTests ?? [] }));
      }
      if (/^\/identification\/isolates\/\d+$/.test(url)) {
        const idx = isolateCalls++;
        const detail = fixtures.onGetIsolate ? fixtures.onGetIsolate(idx) : fixtures.isolateDetails;
        if (!detail) throw new Error(`Missing isolateDetails fixture for GET ${url}`);
        return Promise.resolve(reply(200, { data: detail }));
      }
      throw new Error(`Unexpected GET ${url}`);
    }

    requests.push({
      method: config.method,
      url: config.url,
      headers: { ...config.headers.toJSON() },
      body: config.data ? JSON.parse(String(config.data)) : undefined
    });

    return new Promise((resolve, reject) => {
      writes.push((status, data = { data: {} }) => {
        const response = reply(status, data);
        if (status < 400) resolve(response);
        else reject(new AxiosError("Request failed", undefined, config, undefined, response));
      });
    });
  };

  return { requests, writes };
}

function signInActor(userId: number, username: string, permissions: string[]) {
  signInForTest(userId);
  localStorage.setItem("microlims_username", username);
  localStorage.setItem("microlims_full_name", "Jordan SectionHead");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_role_name", "Section Head");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function mountQueues(userId = 7, username = "head.jordan", permissions: string[] = [PERMISSIONS.IDENTIFICATION_CONFIRM]) {
  signInActor(userId, username, permissions);
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <SectionHeadQueuesPage />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

function mountLocationIsolates(
  sampleLocationId: number,
  entered: boolean,
  permissions: string[] = [PERMISSIONS.TEST_WORKFLOW_EXECUTE]
) {
  signInActor(7, "analyst.pat", permissions);
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <IsolatesPanel sampleLocationId={sampleLocationId} entered={entered} />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

async function openAttemptAction(
  user: ReturnType<typeof makeUser>,
  isolateNumber: string,
  actionLabel: string,
  readyText = "Consistent colony morphology"
) {
  await user.click(await screen.findByRole("button", { name: isolateNumber }));
  const detail = within(await screen.findByRole("dialog"));
  await detail.findByText(readyText);
  await user.click(detail.getByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: actionLabel }));
}

describe("Identification regulated actions characterization", () => {
  it("GMP QUESTION: confirm reuses submitted credentials, renders fixture-supplied signatures, and shows the identification statement at QA signing", async () => {
    const meaningText = "I confirm this identification decision.";
    const isolate = makeIsolate({ id: 301, number: "ISO-2026-00301", finalAttemptId: 199, version: 42 });
    const attempt = makeAttempt({ id: 311, isolateId: 301, version: 24 });
    const queueItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId: 301,
      isolateNumber: "ISO-2026-00301",
      attemptId: 311,
      method: "ManualKit",
      reportedName: "Bacillus subtilis",
      status: "AwaitingConfirmation",
      signatureMeaning: meaningText
    };
    const replacementMeaning = "Section Head replacement statement from the server.";
    // The fixture supplies one signature. Server guarantee: IdentificationAcceptancePostgresTests.cs:445.
    const confirmedDetail: IsolateDetails = {
      isolate: { ...isolate, finalAttemptId: 311, version: 43 },
      attempts: [
        {
          ...attempt,
          status: "Accepted",
          confirmedByUserId: 7,
          confirmedAtUtc: "2026-11-30T23:30:00Z",
          signatures: [
            {
              printedName: "Jordan SectionHead",
              signedAtUtc: "2026-11-30T23:30:00Z",
              meaning: "IdentificationConfirmed",
              meaningText,
              signedAttemptVersion: 24,
              decision: "ReplaceFinalIdentity"
            }
          ]
        }
      ],
      replacementContext: {
        signatureRequired: true,
        qaApprovalRequired: true,
        sampleVersion: 91,
        signatureMeaning: replacementMeaning
      },
      sampleQaApprovals: [
        {
          printedName: "Quinn Quality",
          signedAtUtc: "2026-11-30T23:31:00Z",
          meaning: "ErpCorrectionApproved",
          meaningText: "QA approved identification replacement.",
          reason: "Verified raw data"
        }
      ]
    };

    const { requests, writes } = setupAdapter({
      queue: [queueItem],
      onGetIsolate: (call) =>
        call === 0
          ? {
              isolate,
              attempts: [attempt],
              replacementContext: {
                signatureRequired: true,
                qaApprovalRequired: true,
                sampleVersion: 91,
                signatureMeaning: replacementMeaning
              }
            }
          : confirmedDetail
    });

    const user = makeUser();
    mountQueues(7, "head.jordan");
    await openAttemptAction(user, "ISO-2026-00301", "Confirm choice");

    const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    // QA is recorded as ErpCorrectionApproved (PostDecisionCorrectionGate.cs:146).
    expect(sigDialog.getByRole("alert").textContent).toBe("I confirm this identification decision.");
    expect(sigDialog.queryByText("Section Head replacement statement from the server.")).toBeNull();
    expect(sigDialog.queryByText("QA approved identification replacement.")).toBeNull();

    const passwordInput = sigDialog.getByLabelText(/^Password/) as HTMLInputElement;
    expect(passwordInput.getAttribute("autocomplete")).toBe("current-password");
    await user.click(passwordInput);
    await user.paste("head-secret");
    expect(passwordInput.value).toBe("head-secret");
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);

    const qaUserInput = sigDialog.getByRole("textbox", { name: /^Second signer username/i }) as HTMLInputElement;
    const qaPassInput = sigDialog.getByLabelText(/^Second signer password/) as HTMLInputElement;
    const qaReasonInput = sigDialog.getByRole("textbox", { name: "QA approval reason" }) as HTMLInputElement;
    const commentInput = sigDialog.getByRole("textbox", { name: "Choice reason" }) as HTMLInputElement;

    expect(qaUserInput.getAttribute("autocomplete")).toBe("off");
    expect(qaPassInput.getAttribute("autocomplete")).toBe("off");
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);

    await user.type(qaUserInput, " qa.quinn ");
    await user.type(qaPassInput, "qa-secret");
    // Blank Choice reason (replacement reason) or blank QA reason keeps Sign disabled with zero writes.
    await user.type(commentInput, "   ");
    await user.type(qaReasonInput, " Verified raw data ");
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);

    await user.clear(commentInput);
    await user.type(commentInput, "  Newer identification  ");
    await user.clear(qaReasonInput);
    await user.type(qaReasonInput, "   ");
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);

    await user.clear(qaReasonInput);
    await user.type(qaReasonInput, " Verified raw data ");
    await user.clear(qaUserInput);
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
    await user.type(qaUserInput, " qa.quinn ");

    await user.clear(qaPassInput);
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
    await user.type(qaPassInput, "qa-secret");
    const signBtn = sigDialog.getByRole("button", { name: "Sign" });
    expect(signBtn).toHaveProperty("disabled", false);
    await user.click(signBtn);

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/311/confirm",
      headers: { ...standardHeaders, "If-Match": '"42"' },
      body: {
        approve: true,
        password: "head-secret",
        comment: null,
        attemptVersion: 24,
        replacement: {
          sectionHeadUsername: "head.jordan",
          password: "head-secret",
          reason: "Newer identification",
          sampleVersion: 91,
          qaApproval: {
            qaUsername: "qa.quinn",
            qaPassword: "qa-secret",
            reason: "Verified raw data"
          }
        }
      }
    });

    // Pending state while deferred: Sign disabled, dialog open, no manifestation yet.
    expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/Replaced by Jordan SectionHead/)).toBeNull();

    writes[0](200, { data: confirmedDetail.attempts[0] });

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull()
    );
    expect(
      await screen.findByText(
        "Replaced by Jordan SectionHead, 2026-11-30T23:30:00.000Z (UTC), I confirm this identification decision."
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        "QA approval by Quinn Quality, 2026-11-30T23:31:00.000Z (UTC), QA approved identification replacement.. Reason: Verified raw data"
      )
    ).toBeTruthy();
  });

  it("confirm blocks Sign when queueItem signatureMeaning is empty", async () => {
    const isolate = makeIsolate({ id: 302, number: "ISO-2026-00302", finalAttemptId: 199 });
    const attempt = makeAttempt({ id: 312, isolateId: 302 });
    const queueItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId: 302,
      isolateNumber: "ISO-2026-00302",
      attemptId: 312,
      method: "ManualKit",
      reportedName: "Bacillus subtilis",
      status: "AwaitingConfirmation",
      signatureMeaning: "   "
    };

    const { requests } = setupAdapter({
      queue: [queueItem],
      isolateDetails: {
        isolate,
        attempts: [attempt],
        replacementContext: { signatureRequired: true, qaApprovalRequired: true, sampleVersion: 91, signatureMeaning: "Section Head replacement statement from the server." }
      }
    });

    const user = makeUser();
    mountQueues(7, "head.jordan");
    await openAttemptAction(user, "ISO-2026-00302", "Confirm choice");

    const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    expect(sigDialog.getByRole("alert").textContent).toBe(
      "The recorded signature statement is unavailable. Close and reload before signing."
    );
    await user.type(sigDialog.getByRole("textbox", { name: "Choice reason" }), "Looks valid");
    await user.type(sigDialog.getByRole("textbox", { name: /^Second signer username/i }), "qa.quinn");
    await user.type(sigDialog.getByLabelText(/^Second signer password/), "qa-secret");
    await user.type(sigDialog.getByRole("textbox", { name: "QA approval reason" }), "Verified raw data");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-secret");
    expect(sigDialog.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });

  it("confirm wrong QA password clears both passwords, keeps reason and QA username/reason after 60s, and issues no second write", async () => {
    useRefusalClock();
    const meaningText = "I confirm this identification decision.";
    const isolate = makeIsolate({ id: 303, number: "ISO-2026-00303", finalAttemptId: 199 });
    const attempt = makeAttempt({ id: 313, isolateId: 303 });
    const queueItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId: 303,
      isolateNumber: "ISO-2026-00303",
      attemptId: 313,
      method: "ManualKit",
      reportedName: "Bacillus subtilis",
      status: "AwaitingConfirmation",
      signatureMeaning: meaningText
    };

    const { requests, writes } = setupAdapter({
      queue: [queueItem],
      isolateDetails: {
        isolate,
        attempts: [attempt],
        replacementContext: {
          signatureRequired: true,
          qaApprovalRequired: true,
          sampleVersion: 91,
          signatureMeaning: meaningText
        }
      }
    });

    const user = makeUser();
    mountQueues(7, "head.jordan");
    await openAttemptAction(user, "ISO-2026-00303", "Confirm choice");

    const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    await user.type(sigDialog.getByRole("textbox", { name: "Choice reason" }), "Keep my reason");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-secret");
    await user.type(sigDialog.getByRole("textbox", { name: /^Second signer username/i }), "qa.quinn");
    await user.type(sigDialog.getByLabelText(/^Second signer password/), "wrong-qa");
    await user.type(sigDialog.getByRole("textbox", { name: "QA approval reason" }), "QA reason kept");
    await user.click(sigDialog.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/313/confirm",
      headers: { ...standardHeaders, "If-Match": '"42"' },
      body: {
        approve: true,
        password: "head-secret",
        comment: null,
        attemptVersion: 24,
        replacement: {
          sectionHeadUsername: "head.jordan",
          password: "head-secret",
          reason: "Keep my reason",
          sampleVersion: 91,
          qaApproval: {
            qaUsername: "qa.quinn",
            qaPassword: "wrong-qa",
            reason: "QA reason kept"
          }
        }
      }
    });
    expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sigDialog.queryByText("The signature could not be verified.")).toBeNull();

    writes[0](400, refusal("Identification.PasswordInvalid", "The signature could not be verified."));

    expect(await sigDialog.findByText("The signature could not be verified.")).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    expect(sigDialog.getByLabelText(/^Second signer password/)).toHaveProperty("value", "");
    expect(sigDialog.getByRole("textbox", { name: "Choice reason" })).toHaveProperty("value", "Keep my reason");
    expect(sigDialog.getByRole("textbox", { name: /^Second signer username/i })).toHaveProperty("value", "qa.quinn");
    expect(sigDialog.getByRole("textbox", { name: "QA approval reason" })).toHaveProperty("value", "QA reason kept");

    await advanceSixtySeconds();
    expect(sigDialog.getByText("The signature could not be verified.")).toBeTruthy();
    expect(requests).toHaveLength(1);
  });

  it.each([
    { actor: "chooser only", isolateId: 304, number: "ISO-2026-00304", attemptId: 314, recorder: 3, chooser: 7, url: "/identification/attempts/314/confirm" },
    { actor: "recorder only", isolateId: 306, number: "ISO-2026-00306", attemptId: 316, recorder: 7, chooser: 4, url: "/identification/attempts/316/confirm" }
  ])("confirm displays the server self-confirmation refusal for the $actor after 60s", async ({
    isolateId, number, attemptId, recorder, chooser, url
  }) => {
    useRefusalClock();
    const meaningText = "I confirm this identification decision.";
    const isolate = makeIsolate({ id: isolateId, number });
    const attempt = makeAttempt({ id: attemptId, isolateId, recordedByUserId: recorder, chosenByUserId: chooser });
    const queueItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId,
      isolateNumber: number,
      attemptId,
      method: "ManualKit",
      reportedName: "Bacillus subtilis",
      status: "AwaitingConfirmation",
      signatureMeaning: meaningText
    };

    const { requests, writes } = setupAdapter({
      queue: [queueItem],
      isolateDetails: {
        isolate,
        attempts: [attempt],
        replacementContext: {
          signatureRequired: false,
          qaApprovalRequired: false,
          sampleVersion: null,
          signatureMeaning: meaningText
        }
      }
    });

    const user = makeUser();
    mountQueues(7, "head.jordan");
    await openAttemptAction(user, number, "Confirm choice");

    const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    await user.type(sigDialog.getByRole("textbox", { name: "Choice reason" }), "Self confirm attempt");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-secret");
    await user.click(sigDialog.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url,
      headers: { ...standardHeaders, "If-Match": '"42"' },
      body: {
        approve: true,
        password: "head-secret",
        comment: "Self confirm attempt",
        attemptVersion: 24,
        replacement: null
      }
    });

    const sodMessage = "The recorder and the analyst who made the choice cannot sign this confirmation.";
    expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sigDialog.queryByText(sodMessage)).toBeNull();

    writes[0](403, refusal("Identification.SelfConfirmation", sodMessage));

    expect(await sigDialog.findByText(sodMessage)).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    expect(sigDialog.getByRole("textbox", { name: "Choice reason" })).toHaveProperty("value", "Self confirm attempt");

    await advanceSixtySeconds();
    expect(sigDialog.getByText(sodMessage)).toBeTruthy();
    expect(requests).toHaveLength(1);
  });

  it("confirm reject sends approve=false with comment and renders Rejected by manifestation", async () => {
    const meaningText = "I confirm this identification decision.";
    const isolate = makeIsolate({ id: 305, number: "ISO-2026-00305" });
    const attempt = makeAttempt({ id: 315, isolateId: 305 });
    const queueItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId: 305,
      isolateNumber: "ISO-2026-00305",
      attemptId: 315,
      method: "ManualKit",
      reportedName: "Bacillus subtilis",
      status: "AwaitingConfirmation",
      signatureMeaning: meaningText
    };
    const rejectedDetail: IsolateDetails = {
      isolate,
      attempts: [
        {
          ...attempt,
          status: "Rejected",
          signatures: [
            {
              printedName: "Jordan SectionHead",
              signedAtUtc: "2026-11-30T23:35:00Z",
              meaning: "IdentificationConfirmed",
              meaningText,
              signedAttemptVersion: 24,
              decision: "Reject"
            }
          ]
        }
      ],
      replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: meaningText }
    };

    const { requests, writes } = setupAdapter({
      queue: [queueItem],
      onGetIsolate: (call) =>
        call === 0
          ? {
              isolate,
              attempts: [attempt],
              replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: meaningText }
            }
          : rejectedDetail
    });

    const user = makeUser();
    mountQueues(7, "head.jordan");
    await openAttemptAction(user, "ISO-2026-00305", "Reject choice");

    const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    await user.type(sigDialog.getByRole("textbox", { name: "Choice reason" }), "Evidence insufficient");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-secret");
    await user.click(sigDialog.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/315/confirm",
      headers: { ...standardHeaders, "If-Match": '"42"' },
      body: {
        approve: false,
        password: "head-secret",
        comment: "Evidence insufficient",
        attemptVersion: 24,
        replacement: null
      }
    });
    expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/Rejected by Jordan SectionHead/)).toBeNull();

    writes[0](200, { data: rejectedDetail.attempts[0] });
    expect(
      await screen.findByText(
        "Rejected by Jordan SectionHead, 2026-11-30T23:35:00.000Z (UTC), I confirm this identification decision."
      )
    ).toBeTruthy();
  });

  it("GMP QUESTION: accept proposed attempt: unsigned path sends If-Match and null replacement with pending state", async () => {
    const isolate = makeIsolate({ id: 401, number: "ISO-2026-00401", version: 51 });
    const attempt = makeAttempt({
      id: 411,
      isolateId: 401,
      status: "Proposed",
      analystChoice: null,
      choiceReason: null,
      chosenByUserId: null,
      chosenByName: null
    });
    const acceptedDetail: IsolateDetails = {
      isolate: { ...isolate, finalAttemptId: 411, version: 52 },
      attempts: [{ ...attempt, status: "Accepted" }],
      replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: "Server meaning" }
    };

    const { requests, writes } = setupAdapter({
      locationIsolates: [isolate],
      onGetIsolate: (call) =>
        call === 0
          ? {
              isolate,
              attempts: [attempt],
              replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: "Server meaning" }
            }
          : acceptedDetail
    });

    const user = makeUser();
    mountLocationIsolates(44, true);
    await openAttemptAction(user, "ISO-2026-00401", "Accept proposed attempt", "Proposed");

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/411/accept",
      headers: { ...standardHeaders, "If-Match": '"51"' },
      body: { replacement: null }
    });
    // Pending state while deferred: detail dialog stays open, Accept action disabled, no final identity yet.
    const detailDialog = within(screen.getByRole("dialog"));
    expect(screen.queryByText("Current final identity")).toBeNull();
    await user.click(detailDialog.getByRole("button", { name: /row actions/i }));
    expect((await screen.findByRole("menuitem", { name: "Accept proposed attempt" })).getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Escape}");

    writes[0](200, { data: acceptedDetail.attempts[0] });
    expect(await screen.findByText("Current final identity")).toBeTruthy();
  });

  it("accept proposed attempt with replacement + QA: blocks whitespace reason and blank username, preserves pending, and displays a fixture-supplied ReplacementSignatureRequired refusal after 60s", async () => {
    useRefusalClock();
    const replIsolate = makeIsolate({ id: 402, number: "ISO-2026-00402", finalAttemptId: 399, version: 61 });
    const replAttempt = makeAttempt({
      id: 412,
      isolateId: 402,
      status: "Proposed",
      analystChoice: null,
      choiceReason: null,
      chosenByUserId: null,
      chosenByName: null
    });
    const repl = setupAdapter({
      locationIsolates: [replIsolate],
      isolateDetails: {
        isolate: replIsolate,
        attempts: [replAttempt],
        replacementContext: {
          signatureRequired: true,
          qaApprovalRequired: true,
          sampleVersion: 88,
          signatureMeaning: "I confirm this identification decision."
        }
      }
    });

    const user = makeUser();
    mountLocationIsolates(44, true);
    await openAttemptAction(user, "ISO-2026-00402", "Accept proposed attempt", "Proposed");
    const sig = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    expect(sig.getByRole("alert").textContent).toBe("I confirm this identification decision.");
    expect(sig.getByRole("textbox", { name: "Section Head username" }).getAttribute("autocomplete")).toBe("off");
    expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("off");

    const sectionHeadInput = sig.getByRole("textbox", { name: "Section Head username" });
    const reasonInput = sig.getByRole("textbox", { name: "Replacement reason" });
    const passInput = sig.getByLabelText(/^Password/);
    const qaUserInput = sig.getByRole("textbox", { name: /^Second signer username/i });
    const qaPassInput = sig.getByLabelText(/^Second signer password/);
    const qaReasonInput = sig.getByRole("textbox", { name: "QA approval reason" });

    // Blank Section Head username keeps Sign disabled with zero writes.
    await user.type(reasonInput, " Replace final ");
    await user.type(passInput, "alex-pass");
    await user.type(qaUserInput, "qa.sam");
    await user.type(qaPassInput, "sam-pass");
    await user.type(qaReasonInput, " QA checked ");
    expect(sig.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(repl.requests).toEqual([]);

    // Whitespace-only Replacement reason keeps Sign disabled with zero writes.
    await user.type(sectionHeadInput, " head.alex ");
    await user.clear(reasonInput);
    await user.type(reasonInput, "   ");
    expect(sig.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(repl.requests).toEqual([]);

    await user.clear(reasonInput);
    await user.type(reasonInput, " Replace final ");
    await user.click(sig.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(repl.requests).toHaveLength(1));
    expect(repl.requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/412/accept",
      headers: { ...standardHeaders, "If-Match": '"61"' },
      body: {
        replacement: {
          sectionHeadUsername: "head.alex",
          password: "alex-pass",
          reason: "Replace final",
          sampleVersion: 88,
          qaApproval: {
            qaUsername: "qa.sam",
            qaPassword: "sam-pass",
            reason: "QA checked"
          }
        }
      }
    });
    expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
    expect(sig.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(sig.queryByText("A Section Head signature and reason are required to replace this final identity.")).toBeNull();

    // The adapter returns this refusal to a valid request to exercise its display.
    // IdentificationAcceptance.cs:146-147 checks the blank-reason rule on the server.
    const refusalMsg = "A Section Head signature and reason are required to replace this final identity.";
    repl.writes[0](400, refusal("Identification.ReplacementSignatureRequired", refusalMsg));
    expect(await sig.findByText(refusalMsg)).toBeTruthy();
    expect(passInput).toHaveProperty("value", "");
    expect(qaPassInput).toHaveProperty("value", "");
    expect(sectionHeadInput).toHaveProperty("value", " head.alex ");
    expect(reasonInput).toHaveProperty("value", " Replace final ");
    expect(qaUserInput).toHaveProperty("value", "qa.sam");
    expect(qaReasonInput).toHaveProperty("value", " QA checked ");

    await advanceSixtySeconds();
    expect(sig.getByText(refusalMsg)).toBeTruthy();
    expect(passInput).toHaveProperty("value", "");
    expect(qaPassInput).toHaveProperty("value", "");
    expect(sectionHeadInput).toHaveProperty("value", " head.alex ");
    expect(reasonInput).toHaveProperty("value", " Replace final ");
    expect(qaUserInput).toHaveProperty("value", "qa.sam");
    expect(qaReasonInput).toHaveProperty("value", " QA checked ");
    expect(repl.requests).toHaveLength(1);
  });

  it.each([
    { title: "confirm replacement submits 1000 QA reason characters and accepts the response", action: "confirm", length: 1000, attemptId: 420, url: "/identification/attempts/420/confirm" },
    { title: "confirm replacement submits 1001 QA reason characters and displays the refusal", action: "confirm", length: 1001, attemptId: 421, url: "/identification/attempts/421/confirm" },
    { title: "accept replacement submits 1000 QA reason characters and accepts the response", action: "accept", length: 1000, attemptId: 422, url: "/identification/attempts/422/accept" },
    { title: "accept replacement submits 1001 QA reason characters and displays the refusal", action: "accept", length: 1001, attemptId: 423, url: "/identification/attempts/423/accept" },
    { title: "accept replacement blocks Sign when its server statement is blank", action: "accept", length: 1000, attemptId: 424, url: "/identification/attempts/424/accept", blankMeaning: true },
    { title: "GMP RISK (pinned): confirm replacement submits an empty signed-in username and displays the refusal", action: "confirm", length: 1000, attemptId: 425, url: "/identification/attempts/425/confirm", blankUsername: true }
  ])("$title", async ({
    action, length, attemptId, url, blankMeaning, blankUsername
  }) => {
    const confirm = action === "confirm";
    const isolate = makeIsolate({ id: attemptId + 100, finalAttemptId: 199 });
    const attempt = makeAttempt({
      id: attemptId,
      isolateId: isolate.id,
      status: confirm ? "AwaitingConfirmation" : "Proposed",
      ...(confirm ? {} : { analystChoice: null, chosenByUserId: null, chosenByName: null, choiceReason: null })
    });
    const { requests, writes } = setupAdapter({
      locationIsolates: [isolate],
      queue: [{
        sampleId: 1, sampleVersion: 91, testOrderId: 12, sectionId: 2,
        isolateId: isolate.id, isolateNumber: isolate.number, attemptId,
        method: "ManualKit", reportedName: "Bacillus subtilis", status: "AwaitingConfirmation",
        signatureMeaning: "Queue statement for confirming an identification."
      }],
      isolateDetails: {
        isolate,
        attempts: [attempt],
        replacementContext: {
          signatureRequired: true, qaApprovalRequired: true, sampleVersion: 91,
          signatureMeaning: blankMeaning ? "  " : "Replacement statement for accepting an identification."
        }
      }
    });

    const user = makeUser();
    if (confirm) {
      mountQueues(7, blankUsername ? "" : "head.jordan");
      await openAttemptAction(user, isolate.number, "Confirm choice");
    } else {
      mountLocationIsolates(44, true);
      await openAttemptAction(user, isolate.number, "Accept proposed attempt", "Proposed");
    }

    const sig = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    if (!confirm) {
      await user.type(sig.getByRole("textbox", { name: "Section Head username" }), "head.jordan");
    }
    await user.type(sig.getByRole("textbox", { name: confirm ? "Choice reason" : "Replacement reason" }), "Replace identity");
    await user.type(sig.getByLabelText(/^Password/), "head-pass");
    await user.type(sig.getByRole("textbox", { name: /^Second signer username/i }), "qa.quinn");
    await user.type(sig.getByLabelText(/^Second signer password/), "qa-pass");
    const reason = "x".repeat(length);
    await user.click(sig.getByRole("textbox", { name: "QA approval reason" }));
    await user.paste("  " + reason + "  ");

    const sign = sig.getByRole("button", { name: "Sign" });
    if (blankMeaning) {
      expect(sig.getByRole("alert").textContent).toContain(
        "The recorded signature statement is unavailable. Close and reload before signing."
      );
      expect(sign).toHaveProperty("disabled", true);
      expect(requests).toEqual([]);
      return;
    }

    expect(sig.getByRole("alert").textContent).toBe(confirm
      ? "Queue statement for confirming an identification."
      : "Replacement statement for accepting an identification.");
    expect(sign).toHaveProperty("disabled", false);
    await user.click(sign);
    await waitFor(() => expect(requests).toHaveLength(1));
    const replacement = {
      sectionHeadUsername: blankUsername ? "" : "head.jordan",
      password: "head-pass",
      reason: "Replace identity",
      sampleVersion: 91,
      qaApproval: { qaUsername: "qa.quinn", qaPassword: "qa-pass", reason }
    };
    expect(requests[0]).toStrictEqual({
      method: "post",
      url,
      headers: { ...standardHeaders, "If-Match": '"42"' },
      body: confirm ? { approve: true, password: "head-pass", comment: null, attemptVersion: 24, replacement } : { replacement }
    });
    expect(sig.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/QA approval by/)).toBeNull();

    if (blankUsername || length === 1001) {
      const message = blankUsername
        ? "A Section Head signature and reason are required to replace this final identity."
        : "QA correction approval reason cannot exceed 1000 characters.";
      writes[0](400, blankUsername
        ? refusal("Identification.ReplacementSignatureRequired", message)
        : refusal("Erp.CorrectionReasonTooLong", message, { maxLength: "1000" }));
      expect(await sig.findByText(message)).toBeInstanceOf(HTMLElement);
      expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
      expect(sig.getByLabelText(/^Second signer password/)).toHaveProperty("value", "");
      expect(sig.getByRole("textbox", { name: "QA approval reason" })).toHaveProperty("value", "  " + reason + "  ");
    } else {
      writes[0](200, { data: { ...attempt, status: "Accepted" } });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
    }
    expect(requests).toHaveLength(1);
  });

  it("choose validates trimmed reason and genus for SimpleTests GenusOnly and sends If-Match", async () => {
    const isolate = makeIsolate({ id: 501, number: "ISO-2026-00501", version: 71 });
    const attempt = makeAttempt({
      id: 511,
      isolateId: 501,
      method: "SimpleTests",
      reportedName: null,
      organismId: null,
      genusOnly: null,
      status: "Pending",
      analystChoice: null,
      choiceReason: null,
      chosenByUserId: null,
      chosenByName: null
    });

    const { requests, writes } = setupAdapter({
      locationIsolates: [isolate],
      isolateDetails: {
        isolate,
        attempts: [attempt],
        replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: "Server meaning" }
      }
    });

    const user = makeUser();
    mountLocationIsolates(44, true);
    await user.click(await screen.findByRole("button", { name: "ISO-2026-00501" }));
    const detail = within(await screen.findByRole("dialog"));
    await detail.findByText("Pending");
    await user.click(detail.getByRole("button", { name: /row actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Record analyst choice" }));

    const choiceDialog = within(await screen.findByRole("dialog", { name: "Record analyst choice" }));
    const saveBtn = () => choiceDialog.getByRole("button", { name: "Save" });
    expect(saveBtn()).toHaveProperty("disabled", true);

    await user.click(choiceDialog.getByRole("combobox", { name: "Analyst choice" }));
    await user.click(await screen.findByRole("option", { name: "Genus only" }));

    const genusInput = choiceDialog.getByRole("textbox", { name: "Genus" });
    const reasonInput = choiceDialog.getByRole("textbox", { name: "Choice reason" });
    await user.type(genusInput, "   ");
    await user.type(reasonInput, "   ");
    expect(saveBtn()).toHaveProperty("disabled", true);

    await user.clear(genusInput);
    await user.type(genusInput, " Staphylococcus ");
    await user.clear(reasonInput);
    await user.type(reasonInput, " Gram positive cocci ");
    expect(saveBtn()).toHaveProperty("disabled", false);
    await user.click(saveBtn());

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/attempts/511/choose",
      headers: { ...standardHeaders, "If-Match": '"71"' },
      body: { choice: "GenusOnly", reason: "Gram positive cocci", genus: "Staphylococcus" }
    });
    expect(screen.getByRole("dialog", { name: "Record analyst choice" })).toBeTruthy();
    expect(saveBtn()).toHaveProperty("disabled", true);
    expect(detail.queryByText("Awaiting confirmation")).toBeNull();
    writes[0](200, { data: { ...attempt, status: "AwaitingConfirmation", analystChoice: "GenusOnly", chosenGenus: "Staphylococcus" } });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record analyst choice" })).toBeNull());
  });

  it("GMP QUESTION: unsigned isolate void; isolate create, sub-culture and void: enforces gate, trimmed void reason, If-Match on void, UTC 23:30 date, and pending state", async () => {
    const { requests: lockedReqs } = setupAdapter({ locationIsolates: [] });
    mountLocationIsolates(44, false);
    expect(await screen.findByText("Record the location reading before adding an isolate.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add isolate" })).toBeNull();
    expect(lockedReqs).toEqual([]);

    cleanup();
    startNewLabsSession();

    const createdIsolate = makeIsolate({ id: 601, number: "ISO-2026-00601", pickedAtUtc: "2026-11-30T23:30:00Z", version: 81 });
    const voidedIsolate = { ...createdIsolate, voidedAtUtc: "2026-11-30T23:40:00Z", voidReason: "Duplicate colony" };
    let listStage = 0;
    const { requests, writes } = setupAdapter({
      onGetLocationIsolates: () => {
        if (listStage === 0) return [];
        if (listStage === 1) return [createdIsolate];
        return [voidedIsolate];
      }
    });

    const user = makeUser();
    mountLocationIsolates(44, true);

    await user.click(await screen.findByRole("button", { name: "Add isolate" }));
    const addDialog = within(await screen.findByRole("dialog", { name: "Add isolate" }));
    expect(addDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.type(addDialog.getByRole("textbox", { name: "Medium" }), " TSA ");
    await user.type(addDialog.getByRole("textbox", { name: "Plate reference" }), " P-9 ");
    await user.type(addDialog.getByRole("textbox", { name: "Colony description" }), "   ");
    expect(addDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);

    await user.clear(addDialog.getByRole("textbox", { name: "Colony description" }));
    await user.type(addDialog.getByRole("textbox", { name: "Colony description" }), " White round ");
    await user.click(addDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/isolates",
      headers: standardHeaders,
      body: {
        medium: "TSA",
        plateRef: "P-9",
        colonyDescription: "White round",
        sampleLocationId: 44,
        workflowStepResultId: null
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Add isolate" })).toBeTruthy();
    expect(addDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("ISO-2026-00601")).toBeNull();

    listStage = 1;
    writes[0](200, { data: createdIsolate });
    expect(await screen.findByText("2026-11-30T23:30:00.000Z (UTC)")).toBeTruthy();

    // Sub-culture (no If-Match)
    await user.click(screen.getByRole("button", { name: /row actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Record sub-culture" }));
    const subDialog = within(await screen.findByRole("dialog", { name: "Record sub-culture" }));
    await user.type(subDialog.getByRole("textbox", { name: "Colony description" }), " Pure subculture ");
    await user.click(subDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/601/sub-cultures",
      headers: standardHeaders,
      body: { medium: null, plateRef: null, colonyDescription: "Pure subculture" }
    });
    expect(requests[1].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Record sub-culture" })).toBeTruthy();
    expect(subDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    writes[1](200, { data: createdIsolate });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record sub-culture" })).toBeNull());

    // Void isolate (If-Match + trimmed reason required)
    await user.click(await screen.findByRole("button", { name: /row actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Void isolate" }));
    const voidDialog = within(await screen.findByRole("alertdialog", { name: "Void isolate" }));
    await user.type(voidDialog.getByRole("textbox", { name: "Void reason" }), "   ");
    await user.click(voidDialog.getByRole("button", { name: "Void isolate" }));
    expect(await voidDialog.findByText("Enter a reason for voiding the isolate.")).toBeTruthy();
    expect(requests).toHaveLength(2);

    await user.clear(voidDialog.getByRole("textbox", { name: "Void reason" }));
    await user.type(voidDialog.getByRole("textbox", { name: "Void reason" }), " Duplicate colony ");
    await user.click(voidDialog.getByRole("button", { name: "Void isolate" }));

    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/601/void",
      headers: { ...standardHeaders, "If-Match": '"81"' },
      body: { reason: "Duplicate colony" }
    });
    expect(screen.getByRole("alertdialog", { name: "Void isolate" })).toBeTruthy();
    expect(voidDialog.getByRole("button", { name: "Void isolate" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("Voided: Duplicate colony")).toBeNull();
    listStage = 2;
    writes[2](200, { data: voidedIsolate });
    expect(await screen.findByText("Voided: Duplicate colony")).toBeTruthy();
  });

  it("GMP RISK (pinned): records kit, typed vitek-manual (reason required), and simple-tests without signature or If-Match", async () => {
    const isolate = makeIsolate({ id: 701, number: "ISO-2026-00701" });
    const { requests, writes } = setupAdapter({
      locationIsolates: [isolate],
      isolateDetails: {
        isolate,
        attempts: [],
        replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: "Server meaning" }
      },
      allowedSimpleTests: ["Gram", "Catalase"]
    });

    const user = makeUser();
    mountLocationIsolates(44, true);
    await user.click(await screen.findByRole("button", { name: "ISO-2026-00701" }));
    const detail = within(await screen.findByRole("dialog"));

    // 1. Manual kit
    await user.click(await detail.findByRole("button", { name: "Record identification" }));
    let attemptDialog = within(await screen.findByRole("dialog", { name: "Record identification" }));
    await user.type(attemptDialog.getByRole("textbox", { name: /Reported organism name/ }), "Escherichia coli");
    await user.type(attemptDialog.getByRole("textbox", { name: /Kit name/ }), "API 20E");
    await user.type(attemptDialog.getByRole("textbox", { name: /Kit lot/ }), "LOT-9");
    await user.type(attemptDialog.getByRole("textbox", { name: /Profile number/ }), "5144572");
    await user.click(attemptDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/701/attempts/kit",
      headers: standardHeaders,
      body: {
        reportedName: "Escherichia coli",
        kitName: "API 20E",
        kitLot: "LOT-9",
        profileNumber: "5144572",
        percentId: null,
        kitComment: null
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Record identification" })).toBeTruthy();
    expect(attemptDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    writes[0](200, { data: makeAttempt({ id: 711 }) });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record identification" })).toBeNull());

    // 2. Typed VITEK 2 (reason required)
    await user.click(await detail.findByRole("button", { name: "Record identification" }));
    attemptDialog = within(await screen.findByRole("dialog", { name: "Record identification" }));
    await user.click(attemptDialog.getByRole("combobox", { name: "Method" }));
    await user.click(await screen.findByRole("option", { name: "VITEK 2 typed entry" }));
    await user.type(attemptDialog.getByRole("textbox", { name: /Reported organism name/ }), "Pseudomonas aeruginosa");
    await user.type(attemptDialog.getByRole("textbox", { name: /Card type/ }), "GN");
    await user.type(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ }), "   ");
    expect(attemptDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.clear(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ }));
    await user.type(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ }), " Offline instrument ");
    await user.click(attemptDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/701/attempts/vitek-manual",
      headers: standardHeaders,
      body: {
        reportedName: "Pseudomonas aeruginosa",
        cardType: "GN",
        bionumber: null,
        probability: null,
        confidenceText: null,
        reason: "Offline instrument"
      }
    });
    expect(requests[1].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Record identification" })).toBeTruthy();
    expect(attemptDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    writes[1](200, { data: makeAttempt({ id: 712, method: "Vitek2" }) });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record identification" })).toBeNull());

    // 3. Simple tests
    await user.click(await detail.findByRole("button", { name: "Record identification" }));
    attemptDialog = within(await screen.findByRole("dialog", { name: "Record identification" }));
    await user.click(attemptDialog.getByRole("combobox", { name: "Method" }));
    await user.click(await screen.findByRole("option", { name: "Gram and simple tests" }));
    const gramInput = await attemptDialog.findByRole("textbox", { name: "Gram" });
    await user.type(gramInput, "Positive");
    await user.type(attemptDialog.getByRole("textbox", { name: "Gram morphology" }), "Cocci");
    await user.click(attemptDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/701/attempts/simple-tests",
      headers: standardHeaders,
      body: {
        tests: [{ testType: "Gram", result: "Positive", morphology: "Cocci" }],
        reportedName: null
      }
    });
    expect(requests[2].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Record identification" })).toBeTruthy();
    expect(attemptDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    writes[2](200, { data: makeAttempt({ id: 713, method: "SimpleTests" }) });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Record identification" })).toBeNull());
  });

  it("GMP RISK (pinned): vitek-manual retains server refusal and inputs after 60s with zero extra writes", async () => {
    useRefusalClock();
    const isolate = makeIsolate({ id: 702, number: "ISO-2026-00702" });
    const { requests, writes } = setupAdapter({
      locationIsolates: [isolate],
      isolateDetails: {
        isolate,
        attempts: [],
        replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: "Server meaning" }
      }
    });

    const user = makeUser();
    mountLocationIsolates(44, true);
    await user.click(await screen.findByRole("button", { name: "ISO-2026-00702" }));
    const detail = within(await screen.findByRole("dialog"));
    await user.click(await detail.findByRole("button", { name: "Record identification" }));

    const attemptDialog = within(await screen.findByRole("dialog", { name: "Record identification" }));
    await user.click(attemptDialog.getByRole("combobox", { name: "Method" }));
    await user.click(await screen.findByRole("option", { name: "VITEK 2 typed entry" }));
    await user.type(attemptDialog.getByRole("textbox", { name: /Reported organism name/ }), "Pseudomonas aeruginosa");
    await user.type(attemptDialog.getByRole("textbox", { name: /Card type/ }), "GN");
    await user.type(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ }), "Offline instrument");
    await user.click(attemptDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/identification/isolates/702/attempts/vitek-manual",
      headers: standardHeaders,
      body: {
        reportedName: "Pseudomonas aeruginosa",
        cardType: "GN",
        bionumber: null,
        probability: null,
        confidenceText: null,
        reason: "Offline instrument"
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Record identification" })).toBeTruthy();
    expect(attemptDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);

    const refusalText = "Enter a reason for typing the VITEK 2 result.";
    writes[0](400, refusal("Identification.EntryReasonRequired", refusalText));

    expect(await attemptDialog.findByText(refusalText)).toBeTruthy();
    expect(attemptDialog.getByRole("textbox", { name: /Reported organism name/ })).toHaveProperty("value", "Pseudomonas aeruginosa");
    expect(attemptDialog.getByRole("textbox", { name: /Card type/ })).toHaveProperty("value", "GN");
    expect(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ })).toHaveProperty("value", "Offline instrument");

    await advanceSixtySeconds();
    expect(attemptDialog.getByText(refusalText)).toBeTruthy();
    expect(attemptDialog.getByRole("textbox", { name: /Reported organism name/ })).toHaveProperty("value", "Pseudomonas aeruginosa");
    expect(attemptDialog.getByRole("textbox", { name: /Card type/ })).toHaveProperty("value", "GN");
    expect(attemptDialog.getByRole("textbox", { name: /Manual entry reason/ })).toHaveProperty("value", "Offline instrument");
    expect(requests).toHaveLength(1);
  });

  it("GMP RISK (pinned): thresholds and mappings save and delete without signature, reason, or If-Match", async () => {
    const heldItem: IdentificationQueueItem = {
      sampleId: 1,
      sampleVersion: 91,
      testOrderId: 12,
      sectionId: 2,
      isolateId: 801,
      isolateNumber: "ISO-2026-00801",
      attemptId: 811,
      method: "ManualKit",
      reportedName: "Unmapped Bug",
      status: "HeldUnmapped",
      signatureMeaning: "I confirm this identification decision."
    };
    const threshold: ThresholdDto = { id: 55, method: "ManualKit", cardType: null, minConfidence: 85 };

    const { requests, writes } = setupAdapter({
      queue: [heldItem],
      thresholds: [threshold],
      mappings: []
    });

    const user = makeUser();
    mountQueues(7, "head.jordan", [PERMISSIONS.IDENTIFICATION_CONFIGURE]);

    // Add/update threshold
    await user.click(await screen.findByRole("button", { name: "Add threshold" }));
    const thresholdDialog = within(await screen.findByRole("dialog", { name: "Add threshold" }));
    await user.type(thresholdDialog.getByRole("spinbutton", { name: /Applied confidence threshold/ }), "90");
    await user.click(thresholdDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "put",
      url: "/identification/thresholds",
      headers: standardHeaders,
      body: { method: "ManualKit", cardType: null, minConfidence: 90 }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Add threshold" })).toBeTruthy();
    expect(thresholdDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    writes[0](200, { data: { id: 56, method: "ManualKit", cardType: null, minConfidence: 90 } });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add threshold" })).toBeNull());

    // Map held reported name (genus-only)
    const queueRowButtons = await screen.findAllByRole("button", { name: /row actions/i });
    await user.click(queueRowButtons[0]);
    await user.click(await screen.findByRole("menuitem", { name: "Map reported name" }));
    const mapDialog = within(await screen.findByRole("dialog", { name: "Map Unmapped Bug" }));
    await user.type(mapDialog.getByRole("textbox", { name: "Genus" }), " Bacillus ");
    await user.click(mapDialog.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "put",
      url: "/identification/mappings",
      headers: standardHeaders,
      body: { method: "ManualKit", reportedName: "Unmapped Bug", organismId: null, genusOnly: "Bacillus" }
    });
    expect(requests[1].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Map Unmapped Bug" })).toBeTruthy();
    expect(mapDialog.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("Mapping saved for Unmapped Bug.")).toBeNull();
    writes[1](200, { data: { id: 77, method: "ManualKit", reportedName: "Unmapped Bug", organismId: null, genusOnly: "Bacillus" } });
    expect(await screen.findByText("Mapping saved for Unmapped Bug.")).toBeTruthy();

    // Delete threshold
    const allRowActions = await screen.findAllByRole("button", { name: /row actions/i });
    await user.click(allRowActions[1]);
    await user.click(await screen.findByRole("menuitem", { name: "Delete threshold" }));
    const delDialog = within(await screen.findByRole("alertdialog", { name: "Delete threshold" }));
    await user.click(delDialog.getByRole("button", { name: "Delete threshold" }));

    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "delete",
      url: "/identification/thresholds/55",
      headers: { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s" },
      body: undefined
    });
    expect(requests[2].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("alertdialog", { name: "Delete threshold" })).toBeTruthy();
    expect(delDialog.getByRole("button", { name: "Delete threshold" })).toHaveProperty("disabled", true);
    writes[2](200, {});
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Delete threshold" })).toBeNull());
  });
});
