import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { WeightVariationPanel } from "./WeightVariationPanel";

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

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: unknown;
}

function makeCapsuleReading(index: number, stage: number, gross: number, shell: number, net: number, passed: boolean) {
  return {
    id: stage * 100 + index,
    kind: "WeightVariation",
    index,
    stage,
    value1: gross,
    value2: shell,
    value3: 1.5,
    computedValue: net,
    passed
  };
}

function mountWeightVariation(
  testOrderId: number,
  sampleId: number,
  dosageForm: "HardCapsule" | "Tablet",
  clockMode: "full" | "dateOnly" = "dateOnly"
) {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 13, 0, 0));

  const user = isFullClock
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
  const onRecorded = vi.fn().mockResolvedValue(undefined);
  const requests: CapturedRequest[] = [];
  const responders: ((status: number, data: object) => void)[] = [];
  let summaryState: {
    status: string;
    comparisonStatus: string;
    reportedDisplay: string | null;
    reportedValue: number | null;
    readings: ReturnType<typeof makeCapsuleReading>[];
  } | null = null;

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
      if (url === `/samples/${sampleId}/summary`) {
        const ord = summaryState
          ? {
              testOrderId,
              status: summaryState.status,
              analysis: {
                equipmentCode: "BAL-01",
                parameterResults: [
                  {
                    id: 1,
                    parameterName: "Weight Variation",
                    comparisonStatus: summaryState.comparisonStatus,
                    reportedDisplay: summaryState.reportedDisplay,
                    reportedValue: summaryState.reportedValue,
                    readings: summaryState.readings
                  }
                ]
              }
            }
          : { testOrderId, status: "InProgress", analysis: null };
        return Promise.resolve(reply(200, { data: { sampleId, testOrders: [ord] } }));
      }
      const reads: Record<string, object> = {
        "/masterdata/test-definitions": [
          {
            id: 6,
            code: "WV",
            displayName: "Weight Variation",
            conditionFields: "Balance Room",
            wvUnitCount: 2,
            wvCapsuleS2ExtraUnits: 2
          }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          {
            id: 60,
            testCode: "WV",
            parameterName: "Weight Variation",
            limitType: "WeightVariation",
            dosageForm,
            specLimit: dosageForm === "Tablet" ? "USP Tablet" : "90-110 % of average"
          }
        ],
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/masterdata/equipment": [],
        "/signature-meanings": { ResultRecorded: "Server statement for weight variation result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (
      config.method === "post" &&
      (url === `/test-workflow/${testOrderId}/record-weight-variation-result` ||
        url === `/test-workflow/${testOrderId}/record-weight-variation-stage`)
    ) {
      requests.push({
        method: config.method,
        url,
        headers: { ...config.headers.toJSON() },
        body: JSON.parse(String(config.data))
      });
      return new Promise((resolve, reject) => {
        responders.push((status, data) => {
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
          <WeightVariationPanel
            testOrderId={testOrderId}
            displayName="Weight Variation"
            testCode="WV"
            itemId={5}
            sampleId={sampleId}
            current={{ workflowType: "WeightVariation", testName: "WV", allStepsComplete: false }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return {
    user,
    onRecorded,
    requests,
    responders,
    setSummaryState: (next: typeof summaryState) => {
      summaryState = next;
    }
  };
}

it("computes local net preview only for display, sends raw capsule gross/shell across Stage 1 and Stage 2, and renders server outcome", async () => {
  const { user, onRecorded, requests, responders, setSummaryState } = mountWeightVariation(361, 821, "HardCapsule");

  await user.type(await screen.findByRole("textbox", { name: /^Balance Room/ }), "22 C");
  await user.type(screen.getByRole("textbox", { name: "Unit 1 Gross" }), "510.25");
  await user.type(screen.getByRole("textbox", { name: "Unit 1 Shell" }), "95.125");
  await user.type(screen.getByRole("textbox", { name: "Unit 2 Gross" }), "520.5");
  await user.type(screen.getByRole("textbox", { name: "Unit 2 Shell" }), "96.25");

  // Local client net preview (WeightVariationPanel.tsx ~354): 510.25 - 95.125 = 415.125.
  expect((screen.getByRole("textbox", { name: "Unit 1 Net" }) as HTMLInputElement).value).toBe("415.125");
  expect((screen.getByRole("textbox", { name: "Unit 2 Net" }) as HTMLInputElement).value).toBe("424.25");

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig1.getByText("Server statement for weight variation result.")).toBeTruthy()
  );
  expect(
    sig1.queryByText("I entered these stage 1 weight variation unit weights and am recording this test result.")
  ).toBeNull();
  expect(sig1.getByText("Stage 1")).toBeTruthy();
  await user.type(sig1.getByLabelText(/^Password/), "wv-pass-1");
  await user.click(sig1.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toStrictEqual({
    method: "post",
    url: "/test-workflow/361/record-weight-variation-result",
    headers: authHeaders,
    body: {
      analysedAt: new Date(2026, 9, 11, 13, 0).toISOString(),
      equipmentId: null,
      conditions: { "Balance Room": "22 C" },
      units: [
        { grossMg: 510.25, shellMg: 95.125, grossCapture: null, shellCapture: null },
        { grossMg: 520.5, shellMg: 96.25, grossCapture: null, shellCapture: null }
      ],
      password: "wv-pass-1",
      comment: null
    }
  });
  const pendingS1 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS1.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("textbox", { name: "Unit 3 Gross" })).toBeNull();
  expect(screen.queryByText(/Does not comply|Server Mean 419\.8 mg/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  const s1Readings = [
    makeCapsuleReading(1, 1, 510.25, 95.125, 415.125, true),
    makeCapsuleReading(2, 1, 520.5, 96.25, 424.25, false)
  ];
  setSummaryState({
    status: "InProgress",
    comparisonStatus: "NextStageRequired",
    reportedDisplay: null,
    reportedValue: null,
    readings: s1Readings
  });
  await act(async () => {
    responders[0](200, { data: { status: "NextStageRequired" } });
  });

  // Stage 2 entry opens with Units 3..4.
  await screen.findByRole("textbox", { name: "Unit 3 Gross" });
  await user.type(screen.getByRole("textbox", { name: "Unit 3 Gross" }), "515.75");
  await user.type(screen.getByRole("textbox", { name: "Unit 3 Shell" }), "94.5");
  await user.type(screen.getByRole("textbox", { name: "Unit 4 Gross" }), "518.25");
  await user.type(screen.getByRole("textbox", { name: "Unit 4 Shell" }), "95.125");

  expect((screen.getByRole("textbox", { name: "Unit 3 Net" }) as HTMLInputElement).value).toBe("421.25");
  expect((screen.getByRole("textbox", { name: "Unit 4 Net" }) as HTMLInputElement).value).toBe("423.125");

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 2 Result" }));
  const sig2 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig2.getByText("Server statement for weight variation result.")).toBeTruthy()
  );
  expect(
    sig2.queryByText("I entered these stage 2 weight variation unit weights and am recording them.")
  ).toBeNull();
  expect(sig2.getByText("Stage 2")).toBeTruthy();
  await user.type(sig2.getByLabelText(/^Password/), "wv-pass-2");
  await user.click(sig2.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toStrictEqual({
    method: "post",
    url: "/test-workflow/361/record-weight-variation-stage",
    headers: authHeaders,
    body: {
      units: [
        { grossMg: 515.75, shellMg: 94.5, grossCapture: null, shellCapture: null },
        { grossMg: 518.25, shellMg: 95.125, grossCapture: null, shellCapture: null }
      ],
      password: "wv-pass-2",
      comment: null
    }
  });

  const pendingS2 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS2.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Does not comply \(OutOfSpecification\)/)).toBeNull();
  expect(screen.queryByText("Server Mean 419.8 mg")).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);

  const s2Readings = [
    makeCapsuleReading(3, 2, 515.75, 94.5, 421.25, true),
    makeCapsuleReading(4, 2, 518.25, 95.125, 423.125, false)
  ];
  setSummaryState({
    status: "Completed",
    comparisonStatus: "OutOfSpecification",
    reportedDisplay: "Server Mean 419.8 mg",
    reportedValue: 419.8,
    readings: [...s1Readings, ...s2Readings]
  });
  await act(async () => {
    responders[1](200, { data: { status: "OutOfSpecification", outcomeSummary: "Server OOS" } });
  });

  expect(await screen.findByText(/Does not comply \(OutOfSpecification\)/)).toBeTruthy();
  expect(screen.getByText("Server Mean 419.8 mg")).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(2);
});

it("GMP RISK (pinned): sends tablet weightMg payload and keeps refusal visible with inputs intact and password cleared", async () => {
  const { user, onRecorded, requests, responders } = mountWeightVariation(362, 822, "Tablet", "full");

  await user.type(await screen.findByRole("textbox", { name: /^Balance Room/ }), "21 C");
  await user.type(screen.getByRole("textbox", { name: "Unit 1 Weight" }), "500.125");
  await user.type(screen.getByRole("textbox", { name: "Unit 2 Weight" }), "502.375");

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig.getByText("Server statement for weight variation result.")).toBeTruthy()
  );
  await user.type(sig.getByLabelText(/^Password/), "tab-pass");
  await user.click(sig.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toStrictEqual({
    method: "post",
    url: "/test-workflow/362/record-weight-variation-result",
    headers: authHeaders,
    body: {
      analysedAt: new Date(2026, 9, 11, 13, 0).toISOString(),
      equipmentId: null,
      conditions: { "Balance Room": "21 C" },
      units: [
        { weightMg: 500.125, weightCapture: null },
        { weightMg: 502.375, weightCapture: null }
      ],
      password: "tab-pass",
      comment: null
    }
  });

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Balance calibration overdue on server.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Balance calibration overdue on server." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Balance calibration overdue on server.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Balance calibration overdue on server.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: "Unit 1 Weight" }) as HTMLInputElement).value).toBe("500.125");
  expect((screen.getByRole("textbox", { name: "Unit 2 Weight" }) as HTMLInputElement).value).toBe("502.375");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const reopened = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
