import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { lookupCache } from "../../services/lookupCache";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { TestWorkflowDialog } from "./TestWorkflowDialog";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  lookupCache.invalidate();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const stepTemplate = {
  id: 1,
  stepOrder: 1,
  stepName: "TAMC",
  stepType: "PlateCount",
  targetOrganismId: null,
  stepMedia: [
    {
      mediaProductId: 5,
      mediaProductName: "Tryptic soy agar",
      tempMin: 30,
      tempMax: 35,
      incubationMinHours: 72,
      incubationMaxHours: 120,
      isRequired: true
    }
  ],
  incubationMinHours: 72,
  incubationMaxHours: 120,
  temperatureMin: 30,
  temperatureMax: 35,
  isFinalStep: true
};

function makeReadyCountStep(testOrderId: number, overrides?: { isFinalStep?: boolean; configuredDilutionFactor?: number }) {
  const isFinalStep = overrides?.isFinalStep ?? true;
  return {
    testOrderId,
    step: { ...stepTemplate, isFinalStep },
    stepNumber: 1,
    totalSteps: isFinalStep ? 1 : 2,
    testName: "TAMC",
    workflowType: "CountTest",
    sampleContext: {
      sampleName: "Tablet",
      batchNumber: "B-100",
      controlNumber: "C-100",
      reason: null,
      systemReferenceNumber: "RM-100",
      sampleType: "FinishedProduct",
      configuredDilutionFactor: overrides?.configuredDilutionFactor ?? 10
    },
    incubationLock: {
      isLocked: true,
      incubationEndUtc: "2026-10-16T09:00:00Z",
      remainingSeconds: 0,
      minReadyAt: "2026-10-11T08:00:00Z",
      remainingMinimumSeconds: 0
    },
    previousSteps: [
      {
        stepNumber: 1,
        stepName: "TAMC",
        status: "Incubating",
        mediaName: "Tryptic soy agar",
        lotNumber: "TSA-01",
        incubatorName: "INC-02",
        incubatorSetTemp: 32.5,
        incubationStartUtc: "2026-10-11T07:00:00Z",
        incubationEndUtc: null,
        observation: null
      }
    ],
    allStepsComplete: false,
    finalResult: null,
    allSteps: [{ stepOrder: 1, stepName: "TAMC" }],
    completedSteps: []
  };
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: unknown;
}

function mountCountDialog(
  testOrderId: number,
  opts?: { isFinalStep?: boolean; configuredDilutionFactor?: number; clockMode?: "full" | "dateOnly" }
) {
  const isFullClock = opts?.clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date("2026-10-11T09:00:00Z"));
  const user = isFullClock
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
  const connection = createFakeLiveConnection();
  const onClose = vi.fn();
  const previewRequests: CapturedRequest[] = [];
  const writeRequests: CapturedRequest[] = [];
  const previewResponders: ((status: number, data: object) => void)[] = [];
  const writeResponders: ((status: number, data: object) => void)[] = [];
  let currentStepCalls = 0;

  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    if (config.method === "get") {
      if (url === `/test-workflow/${testOrderId}/current-step`) {
        currentStepCalls += 1;
        return Promise.resolve(reply(200, { data: makeReadyCountStep(testOrderId, opts) }));
      }
      if (url === "/evidence-photos") {
        return Promise.resolve(reply(200, { data: [] }));
      }
      throw new Error(`Unexpected GET ${url}`);
    }
    const captured: CapturedRequest = {
      method: config.method ?? "",
      url,
      headers: { ...config.headers.toJSON() },
      body: config.data ? JSON.parse(String(config.data)) : undefined
    };
    if (url === `/test-workflow/${testOrderId}/preview-count-result`) {
      previewRequests.push(captured);
      return new Promise((resolve, reject) => {
        previewResponders.push((status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }
    if (url === `/test-workflow/${testOrderId}/record-result`) {
      writeRequests.push(captured);
      return new Promise((resolve, reject) => {
        writeResponders.push((status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }
    throw new Error(`Unexpected ${config.method?.toUpperCase()} ${url}`);
  };

  signInForTest(7);
  localStorage.setItem("microlims_username", "analyst");
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <LiveProvider connection={connection}>
            <TestWorkflowDialog
              testOrderId={testOrderId}
              testCode="TAMC"
              category="FinishedProduct"
              displayName="Tablet"
              itemId={5}
              sampleId={10}
              onClose={onClose}
            />
          </LiveProvider>
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  const signal = (actorUserId: number) =>
    act(() => connection.emitSignal({ kind: "record", key: `testOrder:${testOrderId}`, actorUserId }));

  return {
    user,
    connection,
    onClose,
    previewRequests,
    writeRequests,
    previewResponders,
    writeResponders,
    getCurrentStepCalls: () => currentStepCalls,
    signal
  };
}

it("GMP RISK (pinned): Calculate stays enabled while record POST is pending — sends rawPlateReadings literally without rounding or empty rows and shows distinct server preview and final responses", async () => {
  const {
    user,
    onClose,
    previewRequests,
    writeRequests,
    previewResponders,
    writeResponders,
    getCurrentStepCalls
  } = mountCountDialog(901, { isFinalStep: true, configuredDilutionFactor: 10, clockMode: "full" });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.click(screen.getByRole("button", { name: "Add Plate" }));

  // Plate 1 has leading zero formatting; Plate 2 stays whitespace-only (excluded); Plate 3 is 15.
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), "012");
  await user.type(screen.getByRole("textbox", { name: "Plate 2" }), "   ");
  await user.type(screen.getByRole("textbox", { name: "Plate 3" }), "15");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });

  await waitFor(() => expect(previewRequests).toHaveLength(1));
  expect(previewRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/901/preview-count-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["012", "15"],
        dilutionFactor: 10
      }
    }
  ]);

  // Resolve preview with server values deliberately unrelated to naive (12 + 15) / 2 * 10 = 135.
  await act(async () => {
    previewResponders[0](200, {
      data: {
        reported: "777 CFU/g",
        average: 77.7,
        calculated: 777,
        status: "WithinLimits",
        messages: ["Server preview evaluation"]
      }
    });
  });

  expect(await screen.findByText("777 CFU/g")).toBeTruthy();
  expect(screen.getByText(/Average:\s*77\.7/)).toBeTruthy();
  expect(screen.getByText(/Calculated:\s*777/)).toBeTruthy();
  expect(screen.getByText("Within Limits")).toBeTruthy();
  expect(screen.getByText("Server preview evaluation")).toBeTruthy();
  expect(screen.queryByText(/135/)).toBeNull();

  // Submit the unsigned record and keep it pending.
  await user.click(screen.getByRole("button", { name: "Calculate" }));
  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/901/record-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["012", "15"],
        dilutionFactor: 10
      }
    }
  ]);

  // Pending state: no final outcome, no close, no reload.
  // GMP RISK (pinned): Calculate stays enabled while the record POST is pending (non-bench mode).
  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", false);
  expect(screen.queryByText(/888 CFU\/g/)).toBeNull();
  expect(screen.queryByText(/Final result:/)).toBeNull();
  expect(screen.queryByText("Result Recorded, Pending Review")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(getCurrentStepCalls()).toBe(1);

  // Resolve record-result with a distinct final outcome different from the preview (777 CFU/g).
  await act(async () => {
    writeResponders[0](200, {
      data: {
        allStepsComplete: true,
        isDefinitive: true,
        finalResult: "888 CFU/g",
        outcomeSummary: "888 CFU/g",
        status: "WithinLimits"
      }
    });
  });

  expect(await screen.findByText(/888 CFU\/g/)).toBeTruthy();
  expect(screen.getByText("Result Recorded, Pending Review")).toBeTruthy();
  expect(screen.queryByText("777 CFU/g")).toBeNull();
});

it("GMP RISK (pinned): Calculate stays enabled while record POST is pending — displays server average, calculated, and status on non-final step-complete from record-result response", async () => {
  const {
    user,
    onClose,
    previewRequests,
    previewResponders,
    writeRequests,
    writeResponders,
    getCurrentStepCalls
  } = mountCountDialog(902, {
    isFinalStep: false,
    configuredDilutionFactor: 10,
    clockMode: "full"
  });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), "10");
  await user.type(screen.getByRole("textbox", { name: "Plate 2" }), "11");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  await waitFor(() => expect(previewRequests).toHaveLength(1));
  expect(previewRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/902/preview-count-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["10", "11"],
        dilutionFactor: 10
      }
    }
  ]);
  await act(async () => {
    previewResponders[0](200, {
      data: {
        reported: "105 CFU/g",
        average: 10.5,
        calculated: 105,
        status: "WithinLimits",
        messages: []
      }
    });
  });
  expect(await screen.findByText("105 CFU/g")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Calculate" }));
  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/902/record-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["10", "11"],
        dilutionFactor: 10
      }
    }
  ]);

  // GMP RISK (pinned): Calculate stays enabled while the record POST is pending.
  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", false);
  expect(screen.queryByText(/Step recorded:/)).toBeNull();
  expect(screen.queryByText(/912 CFU\/g server final/)).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(getCurrentStepCalls()).toBe(1);
  await act(async () => {
    writeResponders[0](200, {
      data: {
        allStepsComplete: false,
        isDefinitive: true,
        outcomeSummary: "912 CFU/g server final",
        average: 91.2,
        calculatedResult: 912,
        status: "AlertLimitExceeded"
      }
    });
  });

  expect(await screen.findByText(/912 CFU\/g server final/)).toBeTruthy();
  expect(screen.getByText("91.2")).toBeTruthy();
  expect(screen.getByText("912")).toBeTruthy();
  expect(screen.getByText("AlertLimitExceeded")).toBeTruthy();
  expect(screen.queryByText("105 CFU/g")).toBeNull();
});

it.each([
  { testOrderId: 903, scenario: "non-integer count", plate1: "12.5", plate2: "10", message: "Enter a whole number using digits only, or TNTC or Uncountable." },
  { testOrderId: 910, scenario: "negative count", plate1: "-3", plate2: "10", message: "Enter a whole number using digits only, or TNTC or Uncountable." },
  { testOrderId: 911, scenario: "TNTC combined with Uncountable", plate1: "TNTC", plate2: "Uncountable", message: "A reading set cannot contain both TNTC and Uncountable. Choose one." }
])("blocks $scenario before preview or submit", async ({ testOrderId, plate1, plate2, message }) => {
  const { user, previewRequests, writeRequests } = mountCountDialog(testOrderId, { clockMode: "full" });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), plate1);
  await user.type(screen.getByRole("textbox", { name: "Plate 2" }), plate2);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });

  expect(await screen.findByText(message)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Calculate" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  expect(previewRequests).toStrictEqual([]);
  expect(writeRequests).toStrictEqual([]);
});

it.each([
  { flag: "TNTC" },
  { flag: "uncountable" }
])("GMP RISK (pinned): Calculate stays enabled while record POST is pending — accepts $flag alone and sends one-element rawPlateReadings on preview and record", async ({ flag }) => {
  const id = flag === "TNTC" ? 904 : 905;
  const {
    user,
    onClose,
    previewRequests,
    previewResponders,
    writeRequests,
    writeResponders,
    getCurrentStepCalls
  } = mountCountDialog(id, {
    clockMode: "full"
  });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), flag);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  await waitFor(() => expect(previewRequests).toHaveLength(1));
  expect(previewRequests).toStrictEqual([
    {
      method: "post",
      url: `/test-workflow/${id}/preview-count-result`,
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: [flag],
        dilutionFactor: 10
      }
    }
  ]);

  await act(async () => {
    previewResponders[0](200, {
      data: {
        reported: `Preview ${flag}`,
        average: null,
        calculated: null,
        status: "RequiresReview",
        messages: ["Requires reviewer decision"]
      }
    });
  });

  await user.click(screen.getByRole("button", { name: "Calculate" }));
  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: `/test-workflow/${id}/record-result`,
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: [flag],
        dilutionFactor: 10
      }
    }
  ]);

  // GMP RISK (pinned): Calculate stays enabled while the record POST is pending.
  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", false);
  expect(screen.queryByText(`Recorded ${flag}`)).toBeNull();
  expect(screen.queryByText(/Final result:/)).toBeNull();
  expect(screen.queryByText("Result Recorded, Pending Review")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(getCurrentStepCalls()).toBe(1);

  await act(async () => {
    writeResponders[0](200, {
      data: {
        allStepsComplete: true,
        isDefinitive: true,
        finalResult: `Recorded ${flag}`
      }
    });
  });
  expect(await screen.findByText(`Recorded ${flag}`)).toBeTruthy();
});

it("GMP RISK (pinned): Calculate stays enabled while record POST is pending — requires a non-blank trimmed justification note when overriding the configured dilution factor", async () => {
  const {
    user,
    onClose,
    previewRequests,
    previewResponders,
    writeRequests,
    writeResponders,
    getCurrentStepCalls
  } = mountCountDialog(906, {
    configuredDilutionFactor: 10,
    clockMode: "full"
  });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), "14");
  await user.click(screen.getByRole("button", { name: "Override dilution factor" }));

  const dfInput = screen.getByRole("spinbutton", { name: "Dilution factor" });
  await user.clear(dfInput);
  await user.type(dfInput, "100");

  const noteInput = screen.getByRole("textbox", { name: /Justification for override/ });
  await user.type(noteInput, "   ");

  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  expect(writeRequests).toStrictEqual([]);

  await user.type(screen.getByRole("textbox", { name: /Justification for override/ }), "High bioburden sample  ");
  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", false);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  await waitFor(() => expect(previewRequests).toHaveLength(2));
  expect(previewRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/906/preview-count-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["14"],
        dilutionFactor: 100,
        dilutionFactorOverrideNote: ""
      }
    },
    {
      method: "post",
      url: "/test-workflow/906/preview-count-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["14"],
        dilutionFactor: 100,
        dilutionFactorOverrideNote: "High bioburden sample"
      }
    }
  ]);
  await act(async () => {
    previewResponders[1](200, {
      data: {
        reported: "1400 CFU/g preview",
        average: 14,
        calculated: 1400,
        status: "WithinLimits",
        messages: []
      }
    });
  });

  await user.click(screen.getByRole("button", { name: "Calculate" }));

  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/906/record-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["14"],
        dilutionFactor: 100,
        dilutionFactorOverrideNote: "High bioburden sample"
      }
    }
  ]);

  // GMP RISK (pinned): Calculate stays enabled while the record POST is pending.
  expect(screen.getByRole("button", { name: "Calculate" })).toHaveProperty("disabled", false);
  expect(screen.queryByText("1400 CFU/g")).toBeNull();
  expect(screen.queryByText(/Final result:/)).toBeNull();
  expect(screen.queryByText("Result Recorded, Pending Review")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(getCurrentStepCalls()).toBe(1);

  await act(async () => {
    writeResponders[0](200, { data: { allStepsComplete: true, isDefinitive: true, finalResult: "1400 CFU/g" } });
  });
  expect(await screen.findByText("1400 CFU/g")).toBeTruthy();
});

it("keeps server refusal visible past dismissal interval and preserves entered plate readings", async () => {
  const { user, writeRequests, writeResponders, onClose } = mountCountDialog(907, { clockMode: "full" });

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), "23");
  await user.type(screen.getByRole("textbox", { name: "Plate 2" }), "25");
  await user.click(screen.getByRole("button", { name: "Calculate" }));

  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/907/record-result",
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["23", "25"],
        dilutionFactor: 10
      }
    }
  ]);

  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Result Recorded, Pending Review")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  await act(async () => {
    writeResponders[0](403, { message: "Analyst is not qualified for TAMC." });
  });

  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Analyst is not qualified for TAMC.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Analyst is not qualified for TAMC.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: "Plate 1" }) as HTMLInputElement).value).toBe("23");
  expect((screen.getByRole("textbox", { name: "Plate 2" }) as HTMLInputElement).value).toBe("25");
  expect(onClose).not.toHaveBeenCalled();
});

// Own-save timestamps live in a module-level map keyed by testOrder:<id>, so each scenario uses a distinct ID.
it.each([
  { scenario: "another actor within 5s", testOrderId: 908, signalActorId: 99, advanceMs: 1500 },
  { scenario: "same actor after 5s window", testOrderId: 909, signalActorId: 7, advanceMs: 5001 }
])("suppresses own-save echo within 5 s and shows live banner for $scenario", async ({ testOrderId, signalActorId, advanceMs }) => {
  const { user, connection, onClose, writeRequests, writeResponders, signal } = mountCountDialog(testOrderId, {
    isFinalStep: false,
    clockMode: "dateOnly"
  });
  const nowSpy = vi.spyOn(Date, "now");
  const startedAt = 1_900_000_000_000;
  nowSpy.mockReturnValue(startedAt);

  await user.click(await screen.findByRole("button", { name: "Record Result" }));
  await user.type(screen.getByRole("textbox", { name: "Plate 1" }), "18");
  await waitFor(() => expect(connection.invoke).toHaveBeenCalledWith("WatchRecord", "testOrder", testOrderId));

  await user.click(screen.getByRole("button", { name: "Calculate" }));
  await waitFor(() => expect(writeRequests).toHaveLength(1));
  expect(writeRequests).toStrictEqual([
    {
      method: "post",
      url: `/test-workflow/${testOrderId}/record-result`,
      headers: authHeaders,
      body: {
        stepName: "TAMC",
        rawPlateReadings: ["18"],
        dilutionFactor: 10
      }
    }
  ]);

  expect(screen.queryByText(/Step saved/)).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  nowSpy.mockReturnValue(startedAt + 500);
  await act(async () => {
    writeResponders[0](200, {
      data: {
        allStepsComplete: false,
        isDefinitive: true,
        outcomeSummary: "Step saved",
        average: 18,
        calculatedResult: 180,
        status: "WithinLimits"
      }
    });
  });
  expect(await screen.findByText(/Step saved/)).toBeTruthy();

  // Same-actor signal within 5000 ms of save is suppressed.
  nowSpy.mockReturnValue(startedAt + 500 + 5000);
  signal(7);
  expect(screen.queryByText(/^This record was changed by another user/)).toBeNull();

  // Positive control: different actor within window, or same actor after 5000 ms, surfaces the banner.
  nowSpy.mockReturnValue(startedAt + 500 + advanceMs);
  signal(signalActorId);
  expect(screen.getByText(/^This record was changed by another user/)).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy();
});
