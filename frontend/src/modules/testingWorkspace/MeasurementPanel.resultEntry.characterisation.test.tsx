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
import { MeasurementPanel } from "./MeasurementPanel";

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

function mountMeasurement(
  testOrderId: number,
  clockMode: "full" | "dateOnly" = "dateOnly",
  firstResultSettings?: { evaluationBasis: "Mean" | "EachValue" }
) {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 10, 15, 0));

  const user = isFullClock
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
  const onRecorded = vi.fn().mockResolvedValue(undefined);
  const requests: CapturedRequest[] = [];
  const responders: ((status: number, data: object) => void)[] = [];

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
      const reads: Record<string, object> = {
        "/masterdata/test-definitions": [
          { id: 1, code: "PH", displayName: "pH & Density", replicateCount: 2, evaluationBasis: "Mean" }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          { id: 10, testCode: "PH", parameterName: "pH", specLimit: "6.5 - 7.5", lowerLimit: 6.5, upperLimit: 7.5, displayOrder: 1 },
          { id: 11, testCode: "PH", parameterName: "Density", unit: "g/mL", specLimit: "1.00 - 1.10", lowerLimit: 1.0, upperLimit: 1.1, displayOrder: 2 }
        ],
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/signature-meanings": { ResultRecorded: "Server statement for measurement result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (config.method === "post" && url === `/test-workflow/${testOrderId}/record-measurement-result`) {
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
          <MeasurementPanel
            testOrderId={testOrderId}
            displayName="pH & Density"
            testCode="PH"
            itemId={5}
            current={{ workflowType: "Measurement", testName: "PH", allStepsComplete: false, firstResultSettings }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, onRecorded, requests, responders };
}

it("sends typed decimals as numeric readings with nulls, waits for deferred write, and renders server outcome", async () => {
  const { user, onRecorded, requests, responders } = mountMeasurement(301);

  const rep1Ph = await screen.findByRole("textbox", { name: "Rep 1 pH" });
  const signBtn = () => screen.getByRole("button", { name: "Sign and record result" });
  expect(signBtn()).toHaveProperty("disabled", true);

  await user.type(rep1Ph, "6.845");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 pH" }), "7.125");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Density" }), "1.045");
  // Leave Rep 2 Density empty -> Sign stays disabled.
  expect(signBtn()).toHaveProperty("disabled", true);
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Density" }), "1.055");
  expect(signBtn()).toHaveProperty("disabled", false);

  await user.click(signBtn());
  const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sigDialog.getByText("Server statement for measurement result.")).toBeTruthy()
  );
  expect(
    sigDialog.queryByText("I entered these measurement readings and am recording this test result.")
  ).toBeNull();

  await user.type(sigDialog.getByLabelText(/^Password/), "meas-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/301/record-measurement-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 10, 15).toISOString(),
        equipmentId: null,
        parameters: [
          { specificationId: 10, readings: [6.845, 7.125] },
          { specificationId: 11, readings: [1.045, 1.055] }
        ],
        password: "meas-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/6\.99 pH \(server mean\)/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  // Server result deliberately differs from naive arithmetic mean 6.985 / 1.05.
  await act(async () => {
    responders[0](200, {
      data: {
        outcomeSummary: "6.99 pH (server mean)",
        status: "OutOfSpecification"
      }
    });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  expect(await screen.findByText(/6\.99 pH \(server mean\) \(OutOfSpecification\)/)).toBeTruthy();
  expect(screen.queryByText(/6\.985/)).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on refusal, keeps panel error visible past dismissal, preserves readings, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountMeasurement(302, "full");

  await user.type(await screen.findByRole("textbox", { name: "Rep 1 pH" }), "7.025");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 pH" }), "7.035");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Density" }), "1.02");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Density" }), "1.03");
  await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "Duplicate check");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  await waitFor(() =>
    expect(sigDialog.getByText("Server statement for measurement result.")).toBeTruthy()
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "bad-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign and record" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/302/record-measurement-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 10, 15).toISOString(),
        equipmentId: null,
        parameters: [
          { specificationId: 10, readings: [7.025, 7.035] },
          { specificationId: 11, readings: [1.02, 1.03] }
        ],
        password: "bad-pass",
        comment: "Duplicate check"
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Measurement refused by server.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Measurement refused by server." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Measurement refused by server.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Measurement refused by server.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: "Rep 1 pH" }) as HTMLInputElement).value).toBe("7.025");
  expect((screen.getByRole("textbox", { name: "Rep 2 pH" }) as HTMLInputElement).value).toBe("7.035");
  expect((screen.getByRole("textbox", { name: "Comment (optional)" }) as HTMLInputElement).value).toBe("Duplicate check");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const reopened = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});

it("shows on a retest the evaluation basis kept with the first result, not the configured one", async () => {
  mountMeasurement(303, "dateOnly", { evaluationBasis: "EachValue" });

  await screen.findByRole("textbox", { name: "Rep 1 pH" });
  expect(screen.getAllByText(/EachValue/).length).toBeGreaterThan(0);
  expect(screen.queryByText("Mean")).toBeNull();
  expect(screen.queryByText("Basis: Mean")).toBeNull();
});
