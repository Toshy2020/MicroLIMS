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
import { QualitativePanel } from "./QualitativePanel";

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

const twoSpecs = [
  { id: 101, testCode: "DESC", parameterName: "Description", expectedResultText: "White powder", displayOrder: 1 },
  { id: 102, testCode: "DESC", parameterName: "Odour", expectedResultText: "Odourless", displayOrder: 2 }
];

const oneSpec = [
  { id: 101, testCode: "DESC", parameterName: "Description", expectedResultText: "Clear liquid", displayOrder: 1 }
];

function mountQualitative(
  testOrderId: number,
  opts?: { perContainer?: boolean; specs?: typeof twoSpecs; clockMode?: "full" | "dateOnly" }
) {
  const isFullClock = opts?.clockMode === "full";
  if (isFullClock) {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  } else {
    vi.useFakeTimers({ toFake: ["Date"] });
  }
  vi.setSystemTime(new Date(2026, 9, 11, 9, 0, 30));
  const user = isFullClock
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
  const onRecorded = vi.fn().mockResolvedValue(undefined);
  const requests: CapturedRequest[] = [];
  const responders: ((status: number, data: object) => void)[] = [];
  const specs = opts?.specs ?? twoSpecs;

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
        [`/masterdata/specifications/for-test-order/${testOrderId}`]: specs,
        "/org/sections": [{ sectionId: 1, sectionCode: "FP", sectionName: "Finished Product" }],
        "/masterdata/equipment/configured-summary": [],
        "/signature-meanings": { ResultRecorded: "Server statement for qualitative result." }
      };
      const data = reads[url];
      if (!data) throw new Error(`Unexpected GET ${url}`);
      return Promise.resolve(reply(200, { data }));
    }
    if (config.method === "post" && url === `/test-workflow/${testOrderId}/record-qualitative-result`) {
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
          <QualitativePanel
            testOrderId={testOrderId}
            displayName="Description"
            testCode="DESC"
            itemId={1}
            current={{ workflowType: "Qualitative", perContainer: Boolean(opts?.perContainer), testName: "DESC" }}
            onRecorded={onRecorded}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );

  return { user, onRecorded, requests, responders };
}

it("starts every row unanswered, enforces nonconformance observation limits, keeps comment optional, and signs with server meaning", async () => {
  const { user, onRecorded, requests, responders } = mountQualitative(201, { clockMode: "dateOnly" });

  await screen.findByText(/Qualitative Observations \(2 parameters\)/);

  const descGroup = screen.getByLabelText("Conformance for Description");
  const odourGroup = screen.getByLabelText("Conformance for Odour");
  const allButtons = [
    within(descGroup).getByRole("button", { name: /^Complies$/ }),
    within(descGroup).getByRole("button", { name: /^Does not comply$/ }),
    within(odourGroup).getByRole("button", { name: /^Complies$/ }),
    within(odourGroup).getByRole("button", { name: /^Does not comply$/ })
  ];
  for (const btn of allButtons) {
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  }

  const signBtn = () => screen.getByRole("button", { name: "Sign and record result" });
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("Choose Complies or Does not comply for every row.")).toBeTruthy();

  // Answer row 1 only -> Sign remains disabled while row 2 is unanswered.
  await user.click(within(descGroup).getByRole("button", { name: /^Complies$/ }));
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("Choose Complies or Does not comply for every row.")).toBeTruthy();

  // Answer row 2 as non-conforming -> non-blank observation is required.
  await user.click(within(odourGroup).getByRole("button", { name: /^Does not comply$/ }));
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("State the non-conformance for each parameter that does not comply.")).toBeTruthy();

  const obsInput = () => screen.getByRole("textbox", { name: /Observation \(required\)/ }) as HTMLInputElement;
  await user.type(obsInput(), "   ");
  expect(signBtn()).toHaveProperty("disabled", true);

  // 500 characters pass; maxLength=500 prevents entering a 501st character.
  await user.clear(obsInput());
  await user.click(obsInput());
  await user.paste("a".repeat(500));
  expect(obsInput().value).toHaveLength(500);
  expect(obsInput().maxLength).toBe(500);
  expect(screen.getByText("500/500 chars")).toBeTruthy();
  expect(signBtn()).toHaveProperty("disabled", false);
  await user.type(obsInput(), "b");
  expect(obsInput().value).toHaveLength(500);

  await user.clear(obsInput());
  await user.type(obsInput(), "  Faint odour  ");
  // Leave overall comment blank -> optional, Sign stays enabled.
  expect(signBtn()).toHaveProperty("disabled", false);
  await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "  checked twice  ");

  await user.click(signBtn());
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for qualitative result.")
  );
  expect(
    sigDialog
      .getByText("I entered these qualitative observations and am recording this test result.")
      .closest('[role="alert"]')
  ).toBeNull();

  await user.type(sigDialog.getByLabelText(/^Password/), "qual-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/201/record-qualitative-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 9, 0).toISOString(),
        equipmentId: null,
        parameters: [
          { specificationId: 101, conforms: true, observation: null },
          { specificationId: 102, conforms: false, observation: "Faint odour" }
        ],
        password: "qual-pass",
        comment: "checked twice"
      }
    }
  ]);

  // Pending state: signing button disabled, no completion view, callback not invoked.
  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Server Qualitative Verdict/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, {
      data: {
        outcomeSummary: "Server Qualitative Verdict",
        status: "WithinLimits"
      }
    });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  expect(await screen.findByText(/Server Qualitative Verdict/)).toBeTruthy();
  expect(screen.getByText(/\(WithinLimits\)/)).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("allows submitting without an overall comment (comment: null)", async () => {
  const { user, onRecorded, requests, responders } = mountQualitative(202, {
    specs: oneSpec,
    clockMode: "dateOnly"
  });

  await screen.findByText(/Qualitative Observations \(1 parameter\)/);
  const group = screen.getByLabelText("Conformance for Description");
  await user.click(within(group).getByRole("button", { name: /^Complies$/ }));
  await user.click(screen.getByRole("button", { name: "Sign and record result" }));

  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for qualitative result.")
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "qual-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/202/record-qualitative-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 9, 0).toISOString(),
        equipmentId: null,
        parameters: [{ specificationId: 101, conforms: true, observation: null }],
        password: "qual-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Conforms/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, { data: { outcomeSummary: "Conforms", status: "WithinLimits" } });
  });
  expect(await screen.findByText(/Conforms/)).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("starts per-container rows unanswered, requires non-complying container observation, and sends container booleans", async () => {
  const { user, onRecorded, requests, responders } = mountQualitative(203, {
    perContainer: true,
    specs: oneSpec,
    clockMode: "dateOnly"
  });

  await screen.findByText(/Qualitative Observations \(1 parameter\)/);
  const countField = screen.getByRole("spinbutton", { name: /Containers received/ });
  await user.type(countField, "2");
  await user.tab();

  const c1 = screen.getByLabelText("Container 1 result");
  const c2 = screen.getByLabelText("Container 2 result");
  for (const btn of [
    within(c1).getByRole("button", { name: /^Complies$/ }),
    within(c1).getByRole("button", { name: /^Does not comply$/ }),
    within(c2).getByRole("button", { name: /^Complies$/ }),
    within(c2).getByRole("button", { name: /^Does not comply$/ })
  ]) {
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  }

  const signBtn = () => screen.getByRole("button", { name: "Sign and record result" });
  expect(signBtn()).toHaveProperty("disabled", true);

  await user.click(within(c1).getByRole("button", { name: /^Complies$/ }));
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("Choose Complies or Does not comply for every row.")).toBeTruthy();

  await user.click(within(c2).getByRole("button", { name: /^Does not comply$/ }));
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("Describe what each container that does not comply shows.")).toBeTruthy();

  const c2Obs = () => screen.getByPlaceholderText("Describe what container 2 shows.") as HTMLInputElement;
  await user.type(c2Obs(), "   ");
  expect(signBtn()).toHaveProperty("disabled", true);
  expect(screen.getByText("Describe what each container that does not comply shows.")).toBeTruthy();

  // 500 characters pass; maxLength=500 prevents entering a 501st character.
  await user.clear(c2Obs());
  await user.click(c2Obs());
  await user.paste("a".repeat(500));
  expect(c2Obs().value).toHaveLength(500);
  expect(c2Obs().maxLength).toBe(500);
  expect(screen.getByText("500/500 chars")).toBeTruthy();
  expect(signBtn()).toHaveProperty("disabled", false);
  await user.type(c2Obs(), "b");
  expect(c2Obs().value).toHaveLength(500);

  await user.clear(c2Obs());
  await user.type(c2Obs(), "  Cloudy solution  ");
  expect(signBtn()).toHaveProperty("disabled", false);

  await user.click(signBtn());
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for qualitative result.")
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "container-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/203/record-qualitative-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 9, 0).toISOString(),
        equipmentId: null,
        containerCount: 2,
        parameters: [
          {
            specificationId: 101,
            conforms: false,
            observation: null,
            containers: [
              { index: 1, conforms: true, observation: null },
              { index: 2, conforms: false, observation: "Cloudy solution" }
            ]
          }
        ],
        password: "container-pass",
        comment: null
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText(/OOS Container 2/)).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](200, { data: { outcomeSummary: "OOS Container 2", status: "OutOfSpecification" } });
  });

  expect(await screen.findByText(/OOS Container 2/)).toBeTruthy();
  expect(screen.getByText(/\(OutOfSpecification\)/)).toBeTruthy();
  expect(onRecorded).toHaveBeenCalledTimes(1);
});

it("GMP RISK (pinned): closes signature dialog on server refusal, keeps refusal visible and inputs intact, and clears password on reopen", async () => {
  const { user, onRecorded, requests, responders } = mountQualitative(204, {
    specs: oneSpec,
    clockMode: "full"
  });

  await screen.findByText(/Qualitative Observations \(1 parameter\)/);
  const group = screen.getByLabelText("Conformance for Description");
  await user.click(within(group).getByRole("button", { name: /^Does not comply$/ }));
  await user.type(screen.getByRole("textbox", { name: /Observation \(required\)/ }), "Haze present");
  await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "Hold batch");

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const sigDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await waitFor(() =>
    expect(sigDialog.getByRole("alert").textContent).toBe("Server statement for qualitative result.")
  );
  await user.type(sigDialog.getByLabelText(/^Password/), "wrong-pass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([
    {
      method: "post",
      url: "/test-workflow/204/record-qualitative-result",
      headers: authHeaders,
      body: {
        analysedAt: new Date(2026, 9, 11, 9, 0).toISOString(),
        equipmentId: null,
        parameters: [{ specificationId: 101, conforms: false, observation: "Haze present" }],
        password: "wrong-pass",
        comment: "Hold batch"
      }
    }
  ]);

  const pendingDialog = within(screen.getByRole("dialog", { name: "Electronic Signature" }));
  expect(pendingDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Qualitative recording refused by server.")).toBeNull();
  expect(onRecorded).not.toHaveBeenCalled();

  await act(async () => {
    responders[0](403, { message: "Qualitative recording refused by server." });
  });

  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  const refusalAlert = await screen.findByRole("alert");
  expect(refusalAlert.textContent).toBe("Qualitative recording refused by server.");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });

  const persistedAlert = screen.getByRole("alert");
  expect(persistedAlert.textContent).toBe("Qualitative recording refused by server.");
  expect(isInaccessible(persistedAlert)).toBe(false);
  expect((screen.getByRole("textbox", { name: /Observation \(required\)/ }) as HTMLInputElement).value).toBe(
    "Haze present"
  );
  expect((screen.getByRole("textbox", { name: "Comment (optional)" }) as HTMLInputElement).value).toBe("Hold batch");
  expect(
    within(screen.getByLabelText("Conformance for Description"))
      .getByRole("button", { name: /^Does not comply$/ })
      .getAttribute("aria-pressed")
  ).toBe("true");
  expect(onRecorded).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Sign and record result" }));
  const reopened = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  expect((reopened.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
});
