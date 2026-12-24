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
import { GravimetricPanel } from "./GravimetricPanel";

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

function mountGravimetric(testOrderId: number, clockMode: "full" | "dateOnly" = "dateOnly") {
  const isFullClock = clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 10, 30, 0));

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
            id: 2,
            code: "LOD",
            displayName: "Loss on Drying",
            replicateCount: 2,
            usesTare: true,
            equationType: "GravimetricLoss",
            conditionFields: "Temperature, Duration"
          }
        ],
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: [
          { id: 20, testCode: "LOD", parameterName: "Loss on Drying", unit: "%", specLimit: "NMT 25.0 %", upperLimit: 25, displayOrder: 1 }
        ],
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/signature-meanings": { ResultRecorded: "Server statement for gravimetric result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (config.method === "post" && url === `/test-workflow/${testOrderId}/record-gravimetric-result`) {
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
          <GravimetricPanel
            testOrderId={testOrderId}
            displayName="Loss on Drying"
            testCode="LOD"
            itemId={5}
            sampleId={null}
            current={{ workflowType: "Gravimetric", testName: "LOD", allStepsComplete: false }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, onRecorded, requests, responders };
}

it("shows local preview % separately, sends raw numeric weights, and renders distinct server result", async () => {
  const { user, onRecorded, requests, responders } = mountGravimetric(311);

  await user.type(await screen.findByRole("textbox", { name: /^Temperature/ }), "105 C");
  await user.type(screen.getByRole("textbox", { name: /^Duration/ }), "4 h");

  await user.type(screen.getByRole("textbox", { name: "Rep 1 Container (g)" }), "10.125");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Initial (g)" }), "12.625");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Final (g)" }), "12.125");

  await user.type(screen.getByRole("textbox", { name: "Rep 2 Container (g)" }), "10.250");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Initial (g)" }), "12.250");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Final (g)" }), "11.850");

  // Local client preview arithmetic (GravimetricPanel.tsx ~241): ((12.625-10.125)-(12.125-10.125))/(12.625-10.125)*100 = 20.00 %.
  expect((screen.getByRole("textbox", { name: "Rep 1 Loss (%) Preview" }) as HTMLInputElement).value).toBe("20.00 %");
  expect((screen.getByRole("textbox", { name: "Rep 2 Loss (%) Preview" }) as HTMLInputElement).value).toBe("20.00 %");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for gravimetric result.")
  );
  expect(
    sigDialog
      .getByText("I entered these gravimetric measurements and am recording this test result.")
      .closest('[role="alert"]')
  ).toBeNull();

  await user.type(sigDialog.getByLabelText(/^Password/), "grav-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/311/record-gravimetric-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 10, 30).toISOString(),
        equipmentId: null,
        conditions: { Temperature: "105 C", Duration: "4 h" },
        parameters: [
          {
            specificationId: 20,
            replicates: [
              { container: 10.125, initial: 12.625, final: 12.125 },
              { container: 10.25, initial: 12.25, final: 11.85 }
            ]
          }
        ],
        password: "grav-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/18\.42 % \(server gravimetric\)/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, {
      data: {
        outcomeSummary: "18.42 % (server gravimetric)",
        status: "WithinLimits"
      }
    });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  expect(await screen.findByText(/18\.42 % \(server gravimetric\) \(WithinLimits\)/)).toBeTruthy();
  expect(screen.queryByText("20.00 %")).toBeNull();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on gravimetric refusal, keeps panel error and weights, and clears password", async () => {
  const { user, onRecorded, requests, responders } = mountGravimetric(312, "full");

  await user.type(await screen.findByRole("textbox", { name: /^Temperature/ }), "105 C");
  await user.type(screen.getByRole("textbox", { name: /^Duration/ }), "4 h");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Container (g)" }), "10.1");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Initial (g)" }), "12.6");
  await user.type(screen.getByRole("textbox", { name: "Rep 1 Final (g)" }), "12.1");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Container (g)" }), "10.2");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Initial (g)" }), "12.2");
  await user.type(screen.getByRole("textbox", { name: "Rep 2 Final (g)" }), "11.8");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for gravimetric result.")
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "bad-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/312/record-gravimetric-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 10, 30).toISOString(),
        equipmentId: null,
        conditions: { Temperature: "105 C", Duration: "4 h" },
        parameters: [
          {
            specificationId: 20,
            replicates: [
              { container: 10.1, initial: 12.6, final: 12.1 },
              { container: 10.2, initial: 12.2, final: 11.8 }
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
  expect(screen.queryByText("Gravimetric recording refused by server.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Gravimetric recording refused by server." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Gravimetric recording refused by server.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Gravimetric recording refused by server.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: "Rep 1 Initial (g)" }) as HTMLInputElement).value).toBe("12.6");
  expect((screen.getByRole("textbox", { name: /^Temperature/ }) as HTMLInputElement).value).toBe("105 C");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const reopened = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
