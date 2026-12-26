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
import { DissolutionPanel } from "./DissolutionPanel";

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

function makeReading(index: number, stage: number, area: number, dissolved: number, passed: boolean) {
  return {
    id: stage * 100 + index,
    kind: "Dissolution",
    index,
    stage,
    value1: area,
    computedValue: dissolved,
    passed
  };
}

function mountDissolution(testOrderId: number, sampleId: number, clockMode: "full" | "dateOnly" = "dateOnly") {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 12, 0, 0));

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
    readings: ReturnType<typeof makeReading>[];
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
                equipmentCode: "DIS-01",
                parameterResults: [
                  {
                    id: 1,
                    parameterName: "Dissolution",
                    comparisonStatus: summaryState.comparisonStatus,
                    reportedDisplay: summaryState.reportedDisplay,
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
          { id: 4, code: "DISS", displayName: "Dissolution", conditionFields: "RPM" }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          {
            id: 40,
            testCode: "DISS",
            parameterName: "Dissolution",
            limitType: "DissolutionQ",
            lowerLimit: 80,
            labelClaim: 500,
            labelClaimUnit: "mg",
            unit: "%"
          }
        ],
        [`/hplc-workspace/test-orders/${testOrderId}/dissolution-standard`]: {
          standard: {
            runCode: "HPLC-01",
            sstCode: "SST-OK",
            equipmentId: 60,
            hplcRunId: 5,
            meanResponse: 1000,
            standardWeightMg: 50,
            purityPercent: 99.5,
            moisturePercent: 0.2,
            standardDilution: 100,
            cs: 0.496505
          },
          problem: null
        },
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/signature-meanings": { ResultRecorded: "Server statement for dissolution result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (
      config.method === "post" &&
      (url === `/test-workflow/${testOrderId}/record-dissolution-result` ||
        url === `/test-workflow/${testOrderId}/record-dissolution-stage`)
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
          <DissolutionPanel
            testOrderId={testOrderId}
            displayName="Dissolution"
            testCode="DISS"
            itemId={5}
            sampleId={sampleId}
            current={{ workflowType: "Dissolution", testName: "DISS", allStepsComplete: false }}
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

it("sends raw decimals across Stage 1, Stage 2, and Stage 3 dissolution requests and displays server outcome", async () => {
  const { user, onRecorded, requests, responders, setSummaryState } = mountDissolution(341, 801);

  const rpmInput = await screen.findByRole("textbox", { name: /^RPM/ });
  await user.type(rpmInput, "50");

  const volInput = screen.getByRole("spinbutton", { name: /^Medium Volume \(mL\)/ });
  await user.clear(volInput);
  await user.type(volInput, "900.5");

  const dfInput = screen.getByRole("spinbutton", { name: /^Sample Dilution Factor/ });
  await user.clear(dfInput);
  await user.type(dfInput, "2.5");

  const s1Areas = [101.1, 102.2, 103.3, 104.4, 105.5, 106.6];
  for (let i = 0; i < 6; i++) {
    await user.type(screen.getByRole("textbox", { name: `Vessel ${i + 1} Peak area` }), String(s1Areas[i]));
  }

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig1.getByText("Server statement for dissolution result.")).toBeTruthy()
  );
  expect(
    sig1.queryByText("I entered these stage 1 dissolution vessel results and am recording this test result.")
  ).toBeNull();
  expect(sig1.getByText("Stage 1")).toBeTruthy();
  await user.type(sig1.getByLabelText(/^Password/), "diss-pass");
  await user.click(sig1.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toStrictEqual({
    method: "post",
    url: "/test-workflow/341/record-dissolution-result",
    headers: authHeaders,
    body: {
      analysedAt: new Date(2026, 9, 11, 12, 0).toISOString(),
      equipmentId: null,
      conditions: { RPM: "50" },
      mediumVolumeMl: 900.5,
      dilutionFactor: 2.5,
      vesselAreas: [101.1, 102.2, 103.3, 104.4, 105.5, 106.6],
      password: "diss-pass",
      comment: null
    }
  });
  const pendingS1 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS1.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("textbox", { name: "Vessel 7 Peak area" })).toBeNull();
  expect(screen.queryByText(/Stage 2 needed|Complies/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  const s1Readings = s1Areas.map((a, idx) => makeReading(idx + 1, 1, a, 76.5, false));
  setSummaryState({
    status: "InProgress",
    comparisonStatus: "NextStageRequired",
    reportedDisplay: null,
    readings: s1Readings
  });
  await act(async () => {
    responders[0](200, { data: { status: "NextStageRequired", outcomeSummary: "Stage 2 needed" } });
  });

  // Stage 2 entry opens with Vessels 7..12.
  await screen.findByRole("textbox", { name: "Vessel 7 Peak area" });
  const s2Areas = [201.1, 202.2, 203.3, 204.4, 205.5, 206.6];
  for (let i = 0; i < 6; i++) {
    await user.type(screen.getByRole("textbox", { name: `Vessel ${i + 7} Peak area` }), String(s2Areas[i]));
  }

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 2 Result" }));
  const sig2 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig2.getByText("Server statement for dissolution result.")).toBeTruthy()
  );
  expect(
    sig2.queryByText("I entered these stage 2 dissolution vessel results and am recording them.")
  ).toBeNull();
  expect(sig2.getByText("Stage 2")).toBeTruthy();
  await user.type(sig2.getByLabelText(/^Password/), "diss-pass-2");
  await user.click(sig2.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toStrictEqual({
    method: "post",
    url: "/test-workflow/341/record-dissolution-stage",
    headers: authHeaders,
    body: {
      vesselAreas: [201.1, 202.2, 203.3, 204.4, 205.5, 206.6],
      password: "diss-pass-2",
      comment: null
    }
  });
  const pendingS2 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS2.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("textbox", { name: "Vessel 13 Peak area" })).toBeNull();
  expect(screen.queryByText(/Stage 3 needed|Complies/)).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);

  const s2Readings = s2Areas.map((a, idx) => makeReading(idx + 7, 2, a, 78.0, false));
  setSummaryState({
    status: "InProgress",
    comparisonStatus: "NextStageRequired",
    reportedDisplay: null,
    readings: [...s1Readings, ...s2Readings]
  });
  await act(async () => {
    responders[1](200, { data: { status: "NextStageRequired", outcomeSummary: "Stage 3 needed" } });
  });

  // Stage 3 entry opens with Vessels 13..24.
  await screen.findByRole("textbox", { name: "Vessel 13 Peak area" });
  const s3Areas = [301.1, 302.2, 303.3, 304.4, 305.5, 306.6, 307.7, 308.8, 309.9, 311, 312.1, 313.2];
  for (let i = 0; i < 12; i++) {
    await user.type(screen.getByRole("textbox", { name: `Vessel ${i + 13} Peak area` }), String(s3Areas[i]));
  }

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 3 Result" }));
  const sig3 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig3.getByText("Server statement for dissolution result.")).toBeTruthy()
  );
  expect(
    sig3.queryByText("I entered these stage 3 dissolution vessel results and am recording them.")
  ).toBeNull();
  expect(sig3.getByText("Stage 3")).toBeTruthy();
  await user.type(sig3.getByLabelText(/^Password/), "diss-pass-3");
  await user.click(sig3.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(3));
  expect(requests[2]).toStrictEqual({
    method: "post",
    url: "/test-workflow/341/record-dissolution-stage",
    headers: authHeaders,
    body: {
      vesselAreas: [301.1, 302.2, 303.3, 304.4, 305.5, 306.6, 307.7, 308.8, 309.9, 311, 312.1, 313.2],
      password: "diss-pass-3",
      comment: null
    }
  });
  const pendingS3 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS3.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Complies at S3/)).toBeNull();
  expect(screen.queryByText("88.4 % (server S3)")).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(2);

  const s3Readings = s3Areas.map((a, idx) => makeReading(idx + 13, 3, a, 88.4, true));
  setSummaryState({
    status: "Completed",
    comparisonStatus: "WithinLimits",
    reportedDisplay: "88.4 % (server S3)",
    readings: [...s1Readings, ...s2Readings, ...s3Readings]
  });
  await act(async () => {
    responders[2](200, { data: { status: "WithinLimits", outcomeSummary: "88.4 % (server S3)" } });
  });

  expect(await screen.findByText(/Complies at S3 \(WithinLimits\)/)).toBeTruthy();
  expect(screen.getByText("88.4 % (server S3)")).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(3);
}, 40000);

it("GMP RISK (pinned): closes signature dialog on dissolution refusal, keeps panel error and vessel inputs, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountDissolution(342, 802, "full");

  await user.type(await screen.findByRole("textbox", { name: /^RPM/ }), "75");
  for (let i = 0; i < 6; i++) {
    await user.type(screen.getByRole("textbox", { name: `Vessel ${i + 1} Peak area` }), "111.5");
  }

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig.getByText("Server statement for dissolution result.")).toBeTruthy()
  );
  await user.type(sig.getByLabelText(/^Password/), "bad-pass");
  await user.click(sig.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/342/record-dissolution-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 12, 0).toISOString(),
        equipmentId: null,
        conditions: { RPM: "75" },
        mediumVolumeMl: 900,
        dilutionFactor: 1,
        vesselAreas: [111.5, 111.5, 111.5, 111.5, 111.5, 111.5],
        password: "bad-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("HPLC standard expired before dissolution.")).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Vessel 7 Peak area" })).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "HPLC standard expired before dissolution." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("HPLC standard expired before dissolution.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("HPLC standard expired before dissolution.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: "Vessel 1 Peak area" }) as HTMLInputElement).value).toBe("111.5");
  expect((screen.getByRole("textbox", { name: /^RPM/ }) as HTMLInputElement).value).toBe("75");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const reopened = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
