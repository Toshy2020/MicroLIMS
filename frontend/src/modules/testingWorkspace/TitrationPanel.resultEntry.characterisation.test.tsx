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
import { TitrationPanel } from "./TitrationPanel";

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

function makeTitrationContext(testOrderId: number) {
  return {
    testOrderId,
    testCode: "TITR",
    displayName: "Assay by Titration",
    titrationType: "AcidBase",
    nonAqueous: false,
    mode: "Direct",
    calculation: "Relative",
    endpoint: "Visual",
    indicator: "Phenolphthalein",
    equivalencyFactor: null,
    blankRequired: true,
    replicateCount: 2,
    maxRsdPercent: 2.0,
    tempCorrection: false,
    expansionCoefficient: null,
    excessVolumeMl: null,
    titrant: { name: "0.1 N NaOH", nominalStrength: 0.1, strengthUnit: "Normal" },
    excessTitrant: null,
    titrantPreparations: [
      {
        preparationId: 401,
        code: "NAOH-DUE-01",
        factor: 1.0023,
        factorState: "Due",
        usable: true,
        warning: "Titrant standardization is due.",
        blockReason: null,
        standardizationTemperatureC: 25
      }
    ],
    excessPreparations: [],
    standardLots: [
      {
        materialId: 701,
        lotLabel: "KHP-701",
        kind: "ReferenceStandard",
        purityPercent: 99.9,
        moisturePercent: 0.1,
        quantityRemaining: 5,
        unit: "g"
      }
    ],
    specifications: [
      {
        specificationId: 501,
        parameterName: "Assay",
        unit: "%",
        specLimit: "98.0 - 102.0 %",
        resultBasis: "PercentAsIs",
        labelClaim: null
      }
    ]
  };
}

function mountTitration(testOrderId: number, clockMode: "full" | "dateOnly" = "dateOnly") {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 11, 30, 0));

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
        [`/test-workflow/${testOrderId}/titration-context`]: makeTitrationContext(testOrderId),
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/masterdata/equipment": [],
        "/signature-meanings": {
          ResultRecorded: "Server statement for titration result.",
          TitrantDueAcknowledged: "Server statement acknowledging the due titrant."
        }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (config.method === "post" && url === `/test-workflow/${testOrderId}/record-titration-result`) {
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
          <TitrationPanel
            testOrderId={testOrderId}
            displayName="Assay by Titration"
            testCode="TITR"
            itemId={5}
            sampleId={null}
            current={{ workflowType: "Titration", testName: "TITR", allStepsComplete: false }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, onRecorded, requests, responders };
}

it("enforces due-titrant acknowledgement (10-500 chars), shows both server meanings together, and sends one signed POST", async () => {
  const { user, onRecorded, requests, responders } = mountTitration(331);

  const titrantPicker = await screen.findByRole("combobox", { name: /^Titrant preparation/ });
  await user.click(titrantPicker);
  await user.click(screen.getByRole("option", { name: /NAOH-DUE-01/ }));

  expect(await screen.findByText("Titrant standardization is due.")).toBeTruthy();

  await user.type(screen.getByRole("spinbutton", { name: /^Blank volume \(mL\)/ }), "0.15");
  await user.type(screen.getByRole("spinbutton", { name: "Standard weight (mg)" }), "100.25");
  await user.type(screen.getByRole("spinbutton", { name: "Titre (mL)" }), "10.15");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Sample weight (mg)" }), "200.35");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Titrant volume (mL)" }), "22.65");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Sample weight (mg)" }), "201.45");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Titrant volume (mL)" }), "22.55");

  const signBtn = () => screen.getByRole("button", { name: "Sign and record result" });
  expect(signBtn()).toHaveProperty("disabled", true);

  // Isolate acknowledgement checkbox gate: valid 10-char justification alone keeps Sign disabled.
  const justInput = () =>
    screen.getByRole("textbox", { name: /^Justification for using due titrant/ }) as HTMLTextAreaElement;
  await user.type(justInput(), "1234567890");
  expect(signBtn()).toHaveProperty("disabled", true);

  // Check acknowledgement box; 9 trimmed chars must stay blocked while 10-500 chars unlock Sign.
  await user.click(screen.getByRole("checkbox", { name: "I acknowledge this titrant is due for standardization" }));
  await user.clear(justInput());
  await user.type(justInput(), "  123456789  ");
  expect(screen.getByText("Justification must be at least 10 characters (9/500)")).toBeTruthy();
  expect(signBtn()).toHaveProperty("disabled", true);

  // maxLength=500 enforces the upper bound on entered characters.
  await user.clear(justInput());
  await user.click(justInput());
  await user.paste("a".repeat(500));
  expect(justInput().value).toHaveLength(500);
  expect(justInput().maxLength).toBe(500);
  expect(screen.getByText("500/500 characters (minimum 10)")).toBeTruthy();
  expect(signBtn()).toHaveProperty("disabled", false);
  await user.type(justInput(), "b");
  expect(justInput().value).toHaveLength(500);

  await user.clear(justInput());
  await user.type(justInput(), "  1234567890  ");
  expect(signBtn()).toHaveProperty("disabled", false);

  // Local client preview (titrationPreview.ts): K = 10.004985, rep1 = 112.36 %, rep2 = 111.25 %, mean 111.80 %.
  expect(screen.getByText(/Preview · Assay: mean 111\.80/)).toBeTruthy();

  await user.click(signBtn());
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe(
      "Server statement for titration result.; Server statement acknowledging the due titrant."
    )
  );
  expect(
    sigDialog
      .getByText("Your signature records the result and your acknowledgement of the due titrant.")
      .closest('[role="alert"]')
  ).toBeNull();

  await user.type(sigDialog.getByLabelText(/^Password/), "titr-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/331/record-titration-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 11, 30).toISOString(),
        equipmentId: null,
        titrantPreparationId: 401,
        excessPreparationId: null,
        blankVolumeMl: 0.15,
        titrationTemperatureC: null,
        averageUnitWeightMg: null,
        standards: [{ materialId: 701, weightMg: 100.25, titreMl: 10.15, weightCapture: null }],
        specificationIds: [501],
        replicates: [
          { sampleWeightMg: 200.35, titrantVolumeMl: 22.65, weightCapture: null },
          { sampleWeightMg: 201.45, titrantVolumeMl: 22.55, weightCapture: null }
        ],
        dueTitrantAcknowledged: true,
        dueTitrantJustification: "1234567890",
        password: "titr-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/99\.14 % \(server titration\)/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, {
      data: {
        outcomeSummary: "99.14 % (server titration)",
        status: "WithinLimits"
      }
    });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  expect(await screen.findByText(/99\.14 % \(server titration\) \(WithinLimits\)/)).toBeTruthy();
  expect(screen.queryByText(/111\.80/)).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on titration refusal, keeps due acknowledgement and readings, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountTitration(332, "full");

  await user.click(await screen.findByRole("combobox", { name: /^Titrant preparation/ }));
  await user.click(screen.getByRole("option", { name: /NAOH-DUE-01/ }));
  await user.click(screen.getByRole("checkbox", { name: "I acknowledge this titrant is due for standardization" }));
  await user.type(screen.getByRole("textbox", { name: /^Justification for using due titrant/ }), "Urgent batch re-check");
  await user.type(screen.getByRole("spinbutton", { name: /^Blank volume \(mL\)/ }), "0.1");
  await user.type(screen.getByRole("spinbutton", { name: "Standard weight (mg)" }), "100");
  await user.type(screen.getByRole("spinbutton", { name: "Titre (mL)" }), "10");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Sample weight (mg)" }), "200");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Titrant volume (mL)" }), "22.5");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Sample weight (mg)" }), "200");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Titrant volume (mL)" }), "22.5");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe(
      "Server statement for titration result.; Server statement acknowledging the due titrant."
    )
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "bad-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/332/record-titration-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 11, 30).toISOString(),
        equipmentId: null,
        titrantPreparationId: 401,
        excessPreparationId: null,
        blankVolumeMl: 0.1,
        titrationTemperatureC: null,
        averageUnitWeightMg: null,
        standards: [{ materialId: 701, weightMg: 100, titreMl: 10, weightCapture: null }],
        specificationIds: [501],
        replicates: [
          { sampleWeightMg: 200, titrantVolumeMl: 22.5, weightCapture: null },
          { sampleWeightMg: 200, titrantVolumeMl: 22.5, weightCapture: null }
        ],
        dueTitrantAcknowledged: true,
        dueTitrantJustification: "Urgent batch re-check",
        password: "bad-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Titrant lot expired on server.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Titrant lot expired on server." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  await waitFor(() =>
    expect(screen.getAllByRole("alert").some(el => el.textContent === "Titrant lot expired on server.")).toBe(true)
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen
    .getAllByRole("alert")
    .find(el => el.textContent === "Titrant lot expired on server.");
  expect(persistedAlert).toBeTruthy();
  expect(isInaccessible(persistedAlert!)).toBe(false);
  expect(
    (screen.getByRole("textbox", { name: /^Justification for using due titrant/ }) as HTMLTextAreaElement).value
  ).toBe("Urgent batch re-check");
  expect((screen.getByRole("textbox", { name: "Rep 1 Titrant volume (mL)" }) as HTMLInputElement).value).toBe("22.5");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const reopened = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
