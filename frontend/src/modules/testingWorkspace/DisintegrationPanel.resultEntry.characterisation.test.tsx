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
import { DisintegrationPanel } from "./DisintegrationPanel";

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

function makeReading(index: number, stage: number, minutes: number | null, passed: boolean) {
  return {
    id: stage * 100 + index,
    kind: "Disintegration",
    index,
    stage,
    value1: minutes,
    text: minutes == null ? "Not disintegrated" : null,
    passed
  };
}

function mountDisintegration(testOrderId: number, sampleId: number, clockMode: "full" | "dateOnly" = "dateOnly") {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 12, 30, 0));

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
                equipmentCode: "DT-01",
                parameterResults: [
                  {
                    id: 1,
                    parameterName: "Disintegration",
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
            id: 5,
            code: "DISINT",
            displayName: "Disintegration",
            conditionFields: "Medium",
            disintegrationStage1Units: 6,
            disintegrationStage2Units: 12,
            disintegrationMaxStage1Failures: 2,
            disintegrationMinPassTotal: 16
          }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          {
            id: 50,
            testCode: "DISINT",
            parameterName: "Disintegration",
            limitType: "DisintegrationTime",
            upperLimit: 15,
            specLimit: "NMT 15 min",
            unit: "min"
          }
        ],
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/signature-meanings": { ResultRecorded: "Server statement for disintegration result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (
      config.method === "post" &&
      (url === `/test-workflow/${testOrderId}/record-disintegration-result` ||
        url === `/test-workflow/${testOrderId}/record-disintegration-stage`)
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
          <DisintegrationPanel
            testOrderId={testOrderId}
            displayName="Disintegration"
            testCode="DISINT"
            itemId={5}
            sampleId={sampleId}
            current={{ workflowType: "Disintegration", testName: "DISINT", allStepsComplete: false }}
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

it("sends Stage 1 and Stage 2 disintegration unitMinutes with nulls for not-disintegrated units and displays server status", async () => {
  const { user, onRecorded, requests, responders, setSummaryState } = mountDisintegration(351, 811);

  await user.type(await screen.findByRole("textbox", { name: /^Medium/ }), "Water 37 C");

  const s1Times = [12.4, 13.5, 14.2, 15.8, 16.1];
  for (let i = 0; i < 5; i++) {
    await user.type(
      screen.getByRole("spinbutton", { name: `Unit ${i + 1} disintegration time (minutes)` }),
      String(s1Times[i])
    );
  }
  const notDisCheckboxes = () => screen.getAllByRole("checkbox", { name: "Not disintegrated" });
  await user.click(notDisCheckboxes()[5]);

  // Live client hint (DisintegrationPanel.tsx ~390) marks <=15 as Pass and >15 / unchecked as Fail.
  expect(screen.getAllByText("Pass")).toHaveLength(3);
  expect(screen.getAllByText("Fail")).toHaveLength(3);

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig1 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig1.getByText("Server statement for disintegration result.")).toBeTruthy()
  );
  expect(
    sig1.queryByText("I entered these stage 1 disintegration unit times and am recording this test result.")
  ).toBeNull();
  expect(sig1.getByText("Stage 1")).toBeTruthy();
  await user.type(sig1.getByLabelText(/^Password/), "disint-1");
  await user.click(sig1.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toStrictEqual({
    method: "post",
    url: "/test-workflow/351/record-disintegration-result",
    headers: authHeaders,
    body: {
      analysedAt: new Date(2026, 9, 11, 12, 30).toISOString(),
      equipmentId: null,
      conditions: { Medium: "Water 37 C" },
      unitMinutes: [12.4, 13.5, 14.2, 15.8, 16.1, null],
      password: "disint-1",
      comment: null
    }
  });
  const pendingS1 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS1.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("spinbutton", { name: "Unit 7 disintegration time (minutes)" })).toBeNull();
  // Changed: the open signature dialog's Readings fact card now displays the raw entered "16.1 min"; assert no server outcome is shown.
  expect(screen.queryByText(/Complies|16\.1 min \(server/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  const s1Readings = [
    ...s1Times.map((m, idx) => makeReading(idx + 1, 1, m, m <= 15)),
    makeReading(6, 1, null, false)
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

  // Stage 2 entry opens with Units 7..18.
  await screen.findByRole("spinbutton", { name: "Unit 7 disintegration time (minutes)" });
  const s2Times = [10.1, 10.4, 10.7, 11, 11.3, 11.6, 11.9, 12.2, 12.5, 12.8, 13.1];
  for (let i = 0; i < 11; i++) {
    await user.type(
      screen.getByRole("spinbutton", { name: `Unit ${i + 7} disintegration time (minutes)` }),
      String(s2Times[i])
    );
  }
  await user.click(notDisCheckboxes()[11]);

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 2 Result" }));
  const sig2 = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig2.getByText("Server statement for disintegration result.")).toBeTruthy()
  );
  expect(
    sig2.queryByText("I entered these stage 2 disintegration unit times and am recording them.")
  ).toBeNull();
  expect(sig2.getByText("Stage 2")).toBeTruthy();
  await user.type(sig2.getByLabelText(/^Password/), "disint-2");
  await user.click(sig2.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toStrictEqual({
    method: "post",
    url: "/test-workflow/351/record-disintegration-stage",
    headers: authHeaders,
    body: {
      unitMinutes: [10.1, 10.4, 10.7, 11, 11.3, 11.6, 11.9, 12.2, 12.5, 12.8, 13.1, null],
      password: "disint-2",
      comment: null
    }
  });
  const pendingS2 = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingS2.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Complies \(WithinLimits\)/)).toBeNull();
  expect(screen.queryByText("16.1 min (server S2)")).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);

  const s2Readings = [
    ...s2Times.map((m, idx) => makeReading(idx + 7, 2, m, true)),
    makeReading(18, 2, null, false)
  ];
  setSummaryState({
    status: "Completed",
    comparisonStatus: "WithinLimits",
    reportedDisplay: "16.1 min (server S2)",
    reportedValue: 16.1,
    readings: [...s1Readings, ...s2Readings]
  });
  await act(async () => {
    responders[1](200, { data: { status: "WithinLimits", outcomeSummary: "Server S2 Pass" } });
  });

  expect(await screen.findByText(/Complies \(WithinLimits\)/)).toBeTruthy();
  expect(screen.getByText("16.1 min (server S2)")).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(2);
});

it('GMP RISK (pinned): shows six local "Pass" hints, then displays server OutOfSpecification verdict', async () => {
  const { user, onRecorded, requests, responders, setSummaryState } = mountDisintegration(352, 812);

  await user.type(await screen.findByRole("textbox", { name: /^Medium/ }), "Water");
  for (let i = 0; i < 6; i++) {
    await user.type(screen.getByRole("spinbutton", { name: `Unit ${i + 1} disintegration time (minutes)` }), "5.5");
  }
  expect(screen.getAllByText("Pass")).toHaveLength(6);

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig.getByText("Server statement for disintegration result.")).toBeTruthy()
  );
  await user.type(sig.getByLabelText(/^Password/), "disint-pass");
  await user.click(sig.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/352/record-disintegration-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 12, 30).toISOString(),
        equipmentId: null,
        conditions: { Medium: "Water" },
        unitMinutes: [5.5, 5.5, 5.5, 5.5, 5.5, 5.5],
        password: "disint-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Does not comply \(OutOfSpecification\)/)).toBeNull();
  expect(screen.queryByText("Server Disintegration OOS")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  setSummaryState({
    status: "Completed",
    comparisonStatus: "OutOfSpecification",
    reportedDisplay: "Server Disintegration OOS",
    reportedValue: 5.5,
    readings: []
  });
  await act(async () => {
    responders[0](200, { data: { status: "OutOfSpecification" } });
  });

  expect(await screen.findByText(/Does not comply \(OutOfSpecification\)/)).toBeTruthy();
  expect(screen.getByText("Server Disintegration OOS")).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on disintegration refusal, keeps panel error and inputs, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountDisintegration(353, 813, "full");

  await user.type(await screen.findByRole("textbox", { name: /^Medium/ }), "Water");
  for (let i = 0; i < 6; i++) {
    await user.type(screen.getByRole("spinbutton", { name: `Unit ${i + 1} disintegration time (minutes)` }), "8.25");
  }

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sig.getByText("Server statement for disintegration result.")).toBeTruthy()
  );
  await user.type(sig.getByLabelText(/^Password/), "bad-pass");
  await user.click(sig.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/353/record-disintegration-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 12, 30).toISOString(),
        equipmentId: null,
        conditions: { Medium: "Water" },
        unitMinutes: [8.25, 8.25, 8.25, 8.25, 8.25, 8.25],
        password: "bad-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Disintegration bath temperature invalid.")).toBeNull();
  expect(screen.queryByRole("spinbutton", { name: "Unit 7 disintegration time (minutes)" })).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Disintegration bath temperature invalid." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Disintegration bath temperature invalid.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Disintegration bath temperature invalid.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect(
    (screen.getByRole("spinbutton", { name: "Unit 1 disintegration time (minutes)" }) as HTMLInputElement).value
  ).toBe("8.25");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign & Record Stage 1 Result" }));
  const reopened = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
