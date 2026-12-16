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
import { UvPanel } from "./UvPanel";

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

function mountUv(testOrderId: number, clockMode: "full" | "dateOnly" = "dateOnly") {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 11, 0, 0));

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
          {
            id: 3,
            code: "UV_ASSAY",
            displayName: "UV Assay",
            uvCalculationMode: "StandardComparison",
            uvStandardEntryId: 99,
            uvStandardVolumeMl: 100,
            uvTotalVolumeMl: 100,
            replicateCount: 2
          }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          {
            id: 30,
            testCode: "UV_ASSAY",
            parameterName: "Assay",
            unit: "%",
            specLimit: "98.0 - 102.0 %",
            lowerLimit: 98,
            upperLimit: 102,
            resultBasis: "PercentDriedBasis",
            displayOrder: 1
          }
        ],
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [
          { id: 50, name: "UV Spec 1", code: "UV-01", type: "UvVis", sectionId: 1, configuredProgramCount: 0 },
          { id: 51, name: "UV Spec 2", code: "UV-02", type: "UvVis", sectionId: 1, configuredProgramCount: 0 }
        ],
        "/masterdata/equipment": [],
        "/inventory/materials/usable-reference-standards": [
          {
            id: 88,
            materialName: "Ref Std A",
            batchNumber: "RS-88",
            lotLabel: "RS-88",
            purity: 99.5,
            moisturePercent: 0.5,
            materialMasterEntryId: 99
          }
        ],
        [`/test-workflow/${testOrderId}/moisture`]: {
          role: "LossOnDrying",
          percent: 2.0,
          testCode: "LOD"
        },
        "/signature-meanings": { ResultRecorded: "Server statement for UV result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (config.method === "post" && url === `/test-workflow/${testOrderId}/record-uv-result`) {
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
          <UvPanel
            testOrderId={testOrderId}
            displayName="UV Assay"
            testCode="UV_ASSAY"
            itemId={5}
            sampleId={null}
            current={{ workflowType: "UvSpectrophotometry", testName: "UV_ASSAY", allStepsComplete: false }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, onRecorded, requests, responders };
}

it("shows local replicate preview separately, sends raw UV decimals, and renders distinct server result", async () => {
  const { user, onRecorded, requests, responders } = mountUv(321);

  const equipSelect = await screen.findByRole("combobox", { name: /^Equipment/ });
  const signBtn = () => screen.getByRole("button", { name: "Sign and record result" });
  expect(signBtn()).toHaveProperty("disabled", true);

  await user.click(equipSelect);
  await user.click(screen.getByRole("option", { name: /UV Spec 1/ }));

  await user.type(screen.getByRole("spinbutton", { name: "Standard weight (g) *" }), "0.0502");
  await user.type(screen.getByRole("spinbutton", { name: /^Standard absorbance/ }), "0.4405");
  await user.type(screen.getByRole("spinbutton", { name: /^Wavelength \(nm\)/ }), "254");
  await user.type(screen.getByRole("spinbutton", { name: "Sample weight 1" }), "0.0512");
  await user.type(screen.getByRole("spinbutton", { name: /^Absorbance 1/ }), "0.4525");
  await user.type(screen.getByRole("spinbutton", { name: "Sample weight 2" }), "0.0508");
  await user.type(screen.getByRole("spinbutton", { name: /^Absorbance 2/ }), "0.4495");

  // Local client preview arithmetic (UvPanel.tsx ~432): (0.4525/0.4405)*(0.0502/0.0512)*99.5*0.995/0.98 = 101.75 %.
  expect(screen.getByText("101.75 %")).toBeTruthy();

  await user.click(signBtn());
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() => expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for UV result."));
  expect(
    sigDialog
      .getByText("I entered these spectrophotometric measurements and am recording this test result.")
      .closest('[role="alert"]')
  ).toBeNull();

  await user.type(sigDialog.getByLabelText(/^Password/), "uv-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/321/record-uv-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 11, 0).toISOString(),
        equipmentId: 50,
        standardMaterialId: 88,
        standardWeightG: 0.0502,
        standardWeightCapture: null,
        standardAbsorbance: 0.4405,
        parameters: [
          {
            specificationId: 30,
            wavelengthNm: 254,
            referenceAbsorbance: null,
            replicates: [
              { weightG: 0.0512, weightCapture: null, absorbance: 0.4525 },
              { weightG: 0.0508, weightCapture: null, absorbance: 0.4495 }
            ]
          }
        ],
        password: "uv-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/97\.11 % \(server UV\)/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, {
      data: {
        outcomeSummary: "97.11 % (server UV)",
        status: "RequiresReview"
      }
    });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  expect(await screen.findByText(/97\.11 % \(server UV\) \(RequiresReview\)/)).toBeTruthy();
  expect(screen.queryByText("101.75 %")).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on UV refusal, keeps panel error and inputs, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountUv(322, "full");

  await user.click(await screen.findByRole("combobox", { name: /^Equipment/ }));
  await user.click(screen.getByRole("option", { name: /UV Spec 1/ }));
  await user.type(screen.getByRole("spinbutton", { name: "Standard weight (g) *" }), "0.05");
  await user.type(screen.getByRole("spinbutton", { name: /^Standard absorbance/ }), "0.44");
  await user.type(screen.getByRole("spinbutton", { name: /^Wavelength \(nm\)/ }), "254");
  await user.type(screen.getByRole("spinbutton", { name: "Sample weight 1" }), "0.05");
  await user.type(screen.getByRole("spinbutton", { name: /^Absorbance 1/ }), "0.45");
  await user.type(screen.getByRole("spinbutton", { name: "Sample weight 2" }), "0.05");
  await user.type(screen.getByRole("spinbutton", { name: /^Absorbance 2/ }), "0.45");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() => expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for UV result."));
  await user.type(sigDialog.getByLabelText(/^Password/), "bad-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/322/record-uv-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 11, 0).toISOString(),
        equipmentId: 50,
        standardMaterialId: 88,
        standardWeightG: 0.05,
        standardWeightCapture: null,
        standardAbsorbance: 0.44,
        parameters: [
          {
            specificationId: 30,
            wavelengthNm: 254,
            referenceAbsorbance: null,
            replicates: [
              { weightG: 0.05, weightCapture: null, absorbance: 0.45 },
              { weightG: 0.05, weightCapture: null, absorbance: 0.45 }
            ]
          }
        ],
        password: "bad-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("UV spectrophotometer calibration expired.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "UV spectrophotometer calibration expired." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("UV spectrophotometer calibration expired.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("UV spectrophotometer calibration expired.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("spinbutton", { name: /^Wavelength \(nm\)/ }) as HTMLInputElement).value).toBe("254");
  expect((screen.getByRole("spinbutton", { name: /^Absorbance 1/ }) as HTMLInputElement).value).toBe("0.45");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const reopened = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
