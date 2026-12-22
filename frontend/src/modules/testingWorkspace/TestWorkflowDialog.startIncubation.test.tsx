import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { entryDefaultsService } from "../../services/entryDefaultsService";
import { lookupCache } from "../../services/lookupCache";
import { TestWorkflowDialog } from "./TestWorkflowDialog";

// Only the HTTP service layer, the defaults request and the lookup cache are mocked; the real dialog runs.
const workflow = vi.hoisted(() => ({ getCurrentStep: vi.fn(), selectMedia: vi.fn(), startStage2Incubation: vi.fn() }));
vi.mock("./services/TestWorkflowService", () => ({ TestWorkflowService: workflow }));
vi.mock("../../services/entryDefaultsService", () => ({ entryDefaultsService: { get: vi.fn() } }));
vi.mock("../../services/lookupCache", () => ({
  lookupCache: { getReleasedMedia: vi.fn(), getIncubators: vi.fn() }
}));
vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(() => new Promise(() => {})), post: vi.fn() }
}));

const step = {
  id: 1, stepOrder: 1, stepName: "TAMC", stepType: "PlateCount", targetOrganismId: null,
  stepMedia: [{ id: 11, mediaProductId: 5, mediaProductName: "Tryptic soy agar", tempMin: 30, tempMax: 35, incubationMinHours: 72, incubationMaxHours: 120, isRequired: true }],
  incubationMinHours: 72, incubationMaxHours: 120, temperatureMin: 30, temperatureMax: 35, isFinalStep: true
};
const selecting = {
  testOrderId: 9, step, stepNumber: 1, totalSteps: 1, testName: "TAMC", workflowType: "CountTest",
  sampleContext: { sampleName: "Tablet", batchNumber: null, controlNumber: null, reason: null, systemReferenceNumber: null, sampleType: "FinishedProduct", configuredDilutionFactor: 10 },
  incubationLock: null, previousSteps: [], allStepsComplete: false, finalResult: null,
  allSteps: [{ stepOrder: 1, stepName: "TAMC" }], completedSteps: []
};

// The shape the API client hands the dialog for a coded refusal: an axios error whose response body is the
// server's ApiResponse envelope (message already in the user's language, plus the coded details).
function refusal(status: number, code: string, message: string) {
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status, statusText: "", headers: {}, config: {},
    data: { success: false, message, errors: [message], errorDetails: [{ code, params: { step: "TAMC" }, message }] }
  } as AxiosResponse);
}

function renderDialog() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <AuthProvider>
        <MemoryRouter>
          <TestWorkflowDialog testOrderId={9} testCode="TAMC" category="FinishedProduct" displayName="Tablet" />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.mocked(workflow.getCurrentStep).mockResolvedValue(selecting);
  vi.mocked(lookupCache.getReleasedMedia).mockResolvedValue([
    { id: 101, lotNumber: "TSA-01", materialId: 1, material: { mediaProductId: 5 }, expiryDate: "2027-01-01T00:00:00Z", isReleasedForUse: true, status: "Active" }
  ] as never);
  vi.mocked(lookupCache.getIncubators).mockResolvedValue([
    { id: 201, code: "INC-01", name: "Incubator INC-01", type: "Incubator", setPointTemperature: 32.5 }
  ] as never);
  vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  workflow.selectMedia.mockReset();
  workflow.startStage2Incubation.mockReset();
});

async function pickLotAndIncubator(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("combobox", { name: /Media lot/ }));
  await user.click(await screen.findByRole("option", { name: /TSA-01/ }));
  await user.click(screen.getByRole("combobox", { name: /Incubator/ }));
  await user.click(await screen.findByRole("option", { name: /INC-01/ }));
}

const startButton = () => screen.getByRole("button", { name: /^(Start Incubation|Starting incubation\.\.\.)$/ }) as HTMLButtonElement;

describe("TestWorkflowDialog start incubation (G45)", () => {
  it("sends one start request when Start Incubation is double clicked, shows progress and stays busy until it returns", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    workflow.selectMedia.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    renderDialog();
    await pickLotAndIncubator(user);

    await user.dblClick(startButton());

    expect(workflow.selectMedia).toHaveBeenCalledTimes(1);
    expect(workflow.selectMedia).toHaveBeenCalledWith(9, "TAMC", 101, 201);
    expect(startButton().disabled).toBe(true);
    expect(startButton().getAttribute("aria-busy")).toBe("true");
    expect(startButton().textContent).toBe("Starting incubation...");

    finish();
    await waitFor(() => expect(workflow.getCurrentStep.mock.calls.length).toBeGreaterThan(1));
  });

  // Two clicks inside one event-loop turn: React has not re-rendered the disabled button between them, so only
  // the in-flight ref can stop the second request. Removing the ref (leaving the disabled state) sends two.
  it("sends one start request when two clicks arrive before the button has re-rendered as disabled", async () => {
    const user = userEvent.setup();
    workflow.selectMedia.mockReturnValue(new Promise<void>(() => undefined));
    renderDialog();
    await pickLotAndIncubator(user);

    const button = startButton();
    act(() => { button.click(); button.click(); });

    expect(workflow.selectMedia).toHaveBeenCalledTimes(1);
  });

  it("shows the server's refusal as it was sent, keeps the dialog usable and starts after a retry", async () => {
    const user = userEvent.setup();
    const message = "An incubation has already been started for step \"TAMC\" of test order #9.";
    workflow.selectMedia
      .mockRejectedValueOnce(refusal(400, "Pathogen.IncubationAlreadyStarted", message))
      .mockResolvedValueOnce(undefined);
    renderDialog();
    await pickLotAndIncubator(user);

    await user.click(startButton());

    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    await waitFor(() => expect(startButton().disabled).toBe(false));
    expect(startButton().getAttribute("aria-busy")).toBe("false");
    const loadsBefore = workflow.getCurrentStep.mock.calls.length;

    await user.click(startButton());

    await waitFor(() => expect(workflow.selectMedia).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(workflow.getCurrentStep.mock.calls.length).toBeGreaterThan(loadsBefore));
    await waitFor(() => expect(screen.queryByText(message)).toBeNull());
  });

  it("shows the 409 backstop message from the server", async () => {
    const user = userEvent.setup();
    const message = "Another request started this incubation first. Reload the page and check the test.";
    workflow.selectMedia.mockRejectedValueOnce(refusal(409, "Incubation.StartedByAnotherRequest", message));
    renderDialog();
    await pickLotAndIncubator(user);

    await user.click(startButton());

    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
  });

  it("does not reload the test after the dialog was closed while the start was in flight", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    workflow.selectMedia.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const view = renderDialog();
    await pickLotAndIncubator(user);
    await user.click(startButton());
    const loadsBefore = workflow.getCurrentStep.mock.calls.length;

    view.unmount();
    await act(async () => { finish(); await Promise.resolve(); });

    expect(workflow.getCurrentStep.mock.calls.length).toBe(loadsBefore);
  });
});

describe("TestWorkflowDialog start stage 2 incubation (G45)", () => {
  const twoStage = {
    ...selecting,
    step: {
      ...step, requiresIncubationTransfer: true,
      incubationStages: [
        { stageNumber: 1, tempMin: 30, tempMax: 35, incubationMinHours: 72, incubationMaxHours: 120 },
        { stageNumber: 2, tempMin: 20, tempMax: 25, incubationMinHours: 48, incubationMaxHours: 72 }
      ]
    },
    incubationLock: { isLocked: false, incubationEndUtc: "2020-01-01T00:00:00Z", remainingSeconds: 0, stageNumber: 1 }
  };

  async function openStage2(user: ReturnType<typeof userEvent.setup>) {
    vi.mocked(workflow.getCurrentStep).mockResolvedValue(twoStage);
    vi.mocked(lookupCache.getIncubators).mockResolvedValue([
      { id: 202, code: "INC-02", name: "Incubator INC-02", type: "Incubator", setPointTemperature: 22 }
    ] as never);
    renderDialog();
    await user.click(await screen.findByRole("button", { name: /Transfer to Stage 2 Incubation/ }));
    await user.click(await screen.findByRole("combobox", { name: /Stage 2 incubator|Incubator/ }));
    await user.click(await screen.findByRole("option", { name: /INC-02/ }));
  }

  it("sends one stage 2 request for two clicks before the button has re-rendered, and shows progress", async () => {
    const user = userEvent.setup();
    workflow.startStage2Incubation.mockReturnValue(new Promise<void>(() => undefined));
    await openStage2(user);

    const button = screen.getByRole("button", { name: "Start Stage 2 Incubation" }) as HTMLButtonElement;
    act(() => { button.click(); button.click(); });

    expect(workflow.startStage2Incubation).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole("button", { name: "Starting stage 2 incubation..." }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");
  });
});
