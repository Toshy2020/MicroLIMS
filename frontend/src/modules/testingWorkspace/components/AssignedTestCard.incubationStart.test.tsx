import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../../theme";
import { AssignedTestCard } from "./AssignedTestCard";
import { invalidateStepCache, refreshStep, useTestStepQuickAction } from "../hooks/useTestStepQuickAction";
import { TestWorkflowService } from "../services/TestWorkflowService";
import { lookupCache, type ReleasedMediaItem } from "../../../services/lookupCache";
import type { SampleCard, TestOrderSummary } from "../types/workspaceTypes";
import type { CurrentStepResponse, PreviousStepDetail, StepType } from "../types/testWorkflowTypes";

// Only the network boundary is replaced. The card, the hook, the badge and the
// drawer are the real ones.
vi.mock("../services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    selectMedia: vi.fn(),
    startSelectivePlatingIncubation: vi.fn()
  }
}));

vi.mock("../../../services/lookupCache", () => ({
  lookupCache: {
    getReleasedMedia: vi.fn(),
    getIncubators: vi.fn()
  }
}));

const sample: SampleCard = {
  sampleId: 77,
  referenceNumber: "SMP-2026-077",
  displayName: "Amoxicillin 500mg",
  category: "FinishedProduct",
  departmentId: null,
  machineId: null,
  waterDepartmentId: null,
  productionStage: "Final",
  causeOfTesting: "Routine",
  batchNumber: "B-101",
  controlNumber: "C-101",
  status: "InTesting",
  preparationStatus: "Prepared",
  receivedAt: "2026-11-24T08:00:00Z",
  sampleQuantity: "10",
  sampledBy: "Sam",
  mfgDate: null,
  expDate: null,
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  incubationStarted: false,
  assignedTests: []
};

const testA: TestOrderSummary = {
  testOrderId: 501,
  testCode: "TAMC",
  status: "Pending",
  locationCount: 0,
  assignedAnalystId: 42,
  assignedAnalystName: "Mona Ali"
};

const testB: TestOrderSummary = { ...testA, testOrderId: 502, testCode: "TYMC" };

const MEDIA_ID = 3;
const INCUBATOR_ID = 7;

interface StartPath {
  label: string;
  stepType: StepType;
  stepName: string;
  startCall: () => ReturnType<typeof vi.fn>;
  readyBadge: string;
  endBadge: string;
}

const PATHS: StartPath[] = [
  {
    label: "select-media",
    stepType: "PlateCount",
    stepName: "Plate Count",
    startCall: () => vi.mocked(TestWorkflowService.selectMedia),
    readyBadge: "Ready: Setup",
    endBadge: "Enter Result"
  },
  {
    label: "start-selective-plating-incubation",
    stepType: "SelectivePlating",
    stepName: "Selective Plating",
    startCall: () => vi.mocked(TestWorkflowService.startSelectivePlatingIncubation),
    readyBadge: "Ready: Plating",
    endBadge: "Enter Result"
  },
  {
    label: "broth step (select-media)",
    stepType: "BrothEnrichment",
    stepName: "TSB Enrichment",
    startCall: () => vi.mocked(TestWorkflowService.selectMedia),
    readyBadge: "Ready: Broth",
    endBadge: "Ready: Plating"
  }
];

// The medium is configured for 48-72 h, so an estimate made from the
// configuration can never equal the server's 5 h 37 min below.
function configuredStep(path: StartPath) {
  return {
    id: 1,
    stepOrder: 1,
    stepName: path.stepName,
    stepType: path.stepType,
    targetOrganismId: null,
    stepMedia: [
      {
        mediaProductId: 10,
        mediaProductName: "TSA",
        tempMin: 30,
        tempMax: 35,
        incubationMinHours: 48,
        incubationMaxHours: 72,
        isRequired: true
      }
    ],
    incubationMinHours: 48,
    incubationMaxHours: 72,
    temperatureMin: 30,
    temperatureMax: 35,
    isFinalStep: true
  };
}

function stepResponse(
  path: StartPath,
  testOrderId: number,
  overrides: Partial<CurrentStepResponse> = {}
): CurrentStepResponse {
  return {
    biochemicalSourcePlateResultId: null,
    testOrderId,
    step: configuredStep(path),
    stepNumber: 1,
    totalSteps: 1,
    testName: "Total aerobic microbial count",
    workflowType: "CountTest",
    sampleContext: {
      sampleName: "Amoxicillin 500mg",
      batchNumber: "B-101",
      controlNumber: "C-101",
      reason: null,
      systemReferenceNumber: "SMP-2026-077",
      sampleType: "FinishedProduct"
    },
    incubationLock: null,
    previousSteps: [],
    allStepsComplete: false,
    finalResult: null,
    allSteps: [{ stepOrder: 1, stepName: path.stepName }],
    completedSteps: [],
    ...overrides
  };
}

function openRow(path: StartPath, endUtc: string | null, overrides: Partial<PreviousStepDetail> = {}): PreviousStepDetail {
  return {
    stepNumber: 1,
    stepName: path.stepName,
    status: "Incubating",
    mediaName: null,
    lotNumber: "TSA-LOT-3",
    incubatorName: "INC-07",
    incubatorSetTemp: 32,
    incubationStartUtc: new Date().toISOString(),
    incubationEndUtc: endUtc,
    observation: null,
    ...overrides
  };
}

function incubatingResponse(
  path: StartPath,
  testOrderId: number,
  endUtc: string | null,
  row: Partial<PreviousStepDetail> = {},
  extraRows: PreviousStepDetail[] = []
): CurrentStepResponse {
  return stepResponse(path, testOrderId, {
    incubationLock: endUtc
      ? {
          isLocked: true,
          incubationEndUtc: endUtc,
          remainingSeconds: Math.max(0, Math.floor((new Date(endUtc).getTime() - Date.now()) / 1000))
        }
      : null,
    previousSteps: [...extraRows, openRow(path, endUtc, row)]
  });
}

function serverEnd(): string {
  return new Date(Date.now() + (5 * 60 + 37) * 60 * 1000).toISOString();
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HarnessProps {
  test: TestOrderSummary;
  sampleRecord: SampleCard;
  onActionComplete: () => void;
  onTestClick: (test: TestOrderSummary, sample: SampleCard) => void;
  onKey: (key: string) => void;
}

function Harness({ test, sampleRecord, onActionComplete, onTestClick, onKey }: HarnessProps) {
  return (
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        {/* The wrapper stands for a parent (dialog, overlay) that closes on Escape. */}
        <div onKeyDown={(e) => onKey(e.key)}>
          <button type="button">outside</button>
          <AssignedTestCard test={test} sample={sampleRecord} onTestClick={onTestClick} onActionComplete={onActionComplete} />
        </div>
      </MemoryRouter>
    </ThemeProvider>
  );
}

function renderCard(test: TestOrderSummary = testA, sampleRecord: SampleCard = sample) {
  const onActionComplete = vi.fn();
  const onTestClick = vi.fn();
  const onKey = vi.fn();
  const ui = (next: TestOrderSummary) => (
    <Harness test={next} sampleRecord={sampleRecord} onActionComplete={onActionComplete} onTestClick={onTestClick} onKey={onKey} />
  );
  const view = render(ui(test));
  return {
    onActionComplete,
    onTestClick,
    onKey,
    unmount: view.unmount,
    switchTo: (next: TestOrderSummary) => view.rerender(ui(next))
  };
}

type User = ReturnType<typeof userEvent.setup>;

async function openDrawer(user: User) {
  await user.click(await screen.findByRole("button", { name: /^Quick setup for/ }));
  await screen.findByRole("combobox", { name: "Media lot" });
}

async function chooseBoth(user: User) {
  await user.click(screen.getByRole("combobox", { name: "Media lot" }));
  await user.click(await screen.findByRole("option", { name: /TSA-LOT-3/ }));
  await user.click(screen.getByRole("combobox", { name: "Incubator" }));
  await user.click(await screen.findByRole("option", { name: /INC-07/ }));
}

function startButton(): HTMLElement {
  return screen.getByRole("button", { name: /^(Start .*Incubation|Starting\.\.\.)$/ });
}

// A control that cannot be used: really disabled or aria-disabled. Pending and
// blocked states use aria-disabled so focus is never dropped.
function isInert(element: HTMLElement): boolean {
  return (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true";
}

const REFUSAL = "Media lot TSA-LOT-3 is not released for this test.";
const MAINTENANCE = "Maintenance window until 18:00. Your change was not saved.";

function mockLookups() {
  vi.mocked(lookupCache.getReleasedMedia).mockResolvedValue([
    {
      id: MEDIA_ID,
      lotNumber: "TSA-LOT-3",
      materialId: 1,
      materialName: "TSA",
      material: { mediaProductId: 10 },
      expiryDate: "2099-01-01T00:00:00Z",
      isReleasedForUse: true,
      status: "Active"
    }
  ]);
  vi.mocked(lookupCache.getIncubators).mockResolvedValue([
    { id: INCUBATOR_ID, code: "INC-07", name: "Incubator 7", type: "Incubator", setPointTemperature: 32, calibrationStatus: "Valid" },
    { id: 8, code: "INC-08", name: "Incubator 8", type: "Incubator", setPointTemperature: 33, calibrationStatus: "Valid" }
  ]);
}

// The step as the server shows it before anything is started: the first read
// and every later read that no test queues something else for.
function plain(path: StartPath, id = 501) {
  vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(stepResponse(path, id));
  vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, id));
}

const NO_RESPONSE = new Error("Network Error");

describe.each(PATHS)("AssignedTestCard incubation start - $label", (path) => {
  beforeEach(() => {
    invalidateStepCache();
    mockLookups();
    plain(path);
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    vi.useRealTimers();
    invalidateStepCache();
  });

  it("while the request is pending: drawer open and kept open, controls inert, progress announced, nothing shown as incubating", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    // The live region exists before anything is pending so the text is announced.
    expect(screen.getByRole("status").textContent).toBe("");

    await user.click(startButton());

    const status = screen.getByRole("status");
    expect(within(status).getByText("Starting incubation. Waiting for the server to confirm.")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Media lot" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Incubator" }).getAttribute("aria-disabled")).toBe("true");
    expect(isInert(startButton())).toBe(true);
    // Focus stays on the Start button: nothing was disabled out from under it.
    expect(document.activeElement).toBe(startButton());
    expect(screen.getByText(path.readyBadge)).toBeTruthy();
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(screen.queryByText(/remaining/)).toBeNull();
    expect(screen.queryByText(/Incubation In Progress/)).toBeNull();

    // The drawer cannot be closed while the request runs, so a refusal is never unseen.
    const chevron = screen.getByRole("button", { name: /cannot be closed while the start request is running/ });
    expect(chevron.getAttribute("aria-disabled")).toBe("true");
    await user.click(chevron);
    expect(screen.getByRole("combobox", { name: "Media lot" })).toBeTruthy();

    await act(async () => {
      pending.reject({ response: { status: 409, data: { message: REFUSAL } } });
    });
  });

  it("a double submit sends one request", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    const button = startButton();
    // Both native clicks land before React re-renders, so only the synchronous
    // guard can stop the second one.
    act(() => {
      button.click();
      button.click();
    });

    expect(path.startCall()).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.reject({ response: { status: 409, data: { message: REFUSAL } } });
    });
  });

  it("success: incubating state and end time come from the server reload; drawer closes and focus moves to Open Workflow", async () => {
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({ expectedReadingAt: "2099-01-01T00:00:00Z" });
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/5h 3[67]m remaining/)).toBeTruthy();
    expect(screen.getByText(/TSA-LOT-3/)).toBeTruthy();
    expect(screen.getByText(/\(INC-07\)/)).toBeTruthy();
    expect(path.startCall()).toHaveBeenCalledWith(501, path.stepName, MEDIA_ID, INCUBATOR_ID);
    expect(vi.mocked(TestWorkflowService.getCurrentStep)).toHaveBeenCalledTimes(2);
    expect(onActionComplete).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Media lot" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open Workflow" }));
  });

  it("refusal: last confirmed state, drawer open, both selections kept, server message beside the action until a selection changes", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({ response: { status: 409, data: { message: REFUSAL } } });
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const alert = await screen.findByRole("alert");
    // The alert holds the message only; no button sits inside it.
    expect(alert.textContent).toBe(REFUSAL);
    expect(within(alert).queryByRole("button")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Media lot" }).textContent).toContain("TSA-LOT-3");
    expect(screen.getByRole("combobox", { name: "Incubator" }).textContent).toContain("INC-07");
    // The step is read again after a refusal; it shows no incubation, so nothing changes.
    await waitFor(() => expect(vi.mocked(TestWorkflowService.getCurrentStep)).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isInert(startButton())).toBe(false));
    expect(screen.getByText(path.readyBadge)).toBeTruthy();
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(REFUSAL);
    expect(onActionComplete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("combobox", { name: "Incubator" }));
    await user.click(await screen.findByRole("option", { name: /INC-08/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("combobox", { name: "Media lot" }).textContent).toContain("TSA-LOT-3");
    expect(screen.getByRole("combobox", { name: "Incubator" }).textContent).toContain("INC-08");
  });

  it("a retry clears the refusal when it is sent", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValueOnce({ response: { status: 409, data: { message: REFUSAL } } });
    path.startCall().mockReturnValueOnce(new Promise(() => undefined));
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByRole("alert");
    await waitFor(() => expect(isInert(startButton())).toBe(false));

    await user.click(startButton());

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(path.startCall()).toHaveBeenCalledTimes(2);
  });

  it("refusal, then the refetch shows an incubation with the user's own selections: it is shown and the server's message stays readable", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({ response: { status: 409, data: { message: REFUSAL } } });
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe(REFUSAL);
    expect(onActionComplete).toHaveBeenCalledTimes(1);
    expect(path.startCall()).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the user's own selections", {}, REFUSAL],
    ["other selections", { lotNumber: "OTHER-LOT-9", incubatorName: "INC-09" }, "OTHER-LOT-9"]
  ])("the register reload that follows a refusal does not erase its message (%s); Dismiss does", async (_label, row, shown) => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({ response: { status: 409, data: { message: REFUSAL } } });
    const { switchTo, onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(incubatingResponse(path, 501, serverEnd(), row));

    await user.click(startButton());
    await waitFor(() => expect(onActionComplete).toHaveBeenCalledTimes(1));
    const readsBefore = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;

    // What the page does next: the reloaded register now says incubating.
    switchTo({ ...testA, workflowState: "INCUBATING" });
    await waitFor(() => expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length).toBe(readsBefore + 1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("alert").textContent).toContain(REFUSAL);
    expect(screen.getByRole("alert").textContent).toContain(shown);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("refusal, then the refetch fails: the server's message is kept and nothing else is claimed", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({ response: { status: 409, data: { message: REFUSAL } } });
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    await waitFor(() => expect(vi.mocked(TestWorkflowService.getCurrentStep)).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isInert(startButton())).toBe(false));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toBe(REFUSAL);
    expect(screen.getByRole("combobox", { name: "Media lot" }).textContent).toContain("TSA-LOT-3");
  });

  it("refusal, then the refetch shows an incubation started with other selections: says so with the server's lot and incubator", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({ response: { status: 409, data: { message: REFUSAL } } });
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(
      incubatingResponse(path, 501, serverEnd(), { lotNumber: "OTHER-LOT-9", incubatorName: "INC-09" })
    );
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const alerts = await screen.findAllByRole("alert");
    const text = alerts.map((a) => a.textContent).join(" ");
    expect(text).toContain(REFUSAL);
    expect(text).toContain("different selections");
    expect(text).toContain("OTHER-LOT-9");
    expect(text).toContain("INC-09");
    expect(await screen.findByText("Incubating")).toBeTruthy();
  });

  it("maintenance mode (503 with X-Maintenance-Mode: on) is a definite refusal and shows the server's own message", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue({
      message: "MicroLIMS is in maintenance mode. Your change was not saved.",
      response: { status: 503, headers: { "x-maintenance-mode": "on" }, data: { message: MAINTENANCE } }
    });
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    expect((await screen.findByRole("alert")).textContent).toBe(MAINTENANCE);
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it.each([
    ["no response", NO_RESPONSE],
    ["408", { response: { status: 408 } }],
    ["500", { response: { status: 500, data: { message: "Internal error" } } }],
    ["502", { response: { status: 502 } }],
    ["504", { response: { status: 504 } }]
  ])("ambiguous (%s): refetches, and when the step is incubating shows that without a second POST", async (_label, failure) => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue(failure);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/5h 3[67]m remaining/)).toBeTruthy();
    expect(path.startCall()).toHaveBeenCalledTimes(1);
    expect(vi.mocked(TestWorkflowService.getCurrentStep)).toHaveBeenCalledTimes(2);
    expect(onActionComplete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ambiguous, then an incubation started with other selections: says it was not the user's start", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue(NO_RESPONSE);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(
      incubatingResponse(path, 501, serverEnd(), { lotNumber: "OTHER-LOT-9", incubatorName: "INC-09" })
    );
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("different selections");
    expect(alert.textContent).toContain("OTHER-LOT-9");
    expect(alert.textContent).toContain("INC-09");
  });

  it("ambiguous and the refetch shows no incubation: Start stays blocked until the user's own second check still shows none", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValueOnce({ response: { status: 503 } });
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("no incubation is recorded yet");
    expect(alert.textContent).toContain("may still be processing");
    expect(isInert(startButton())).toBe(true);
    expect(screen.getByRole("combobox", { name: "Media lot" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Incubator" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("combobox", { name: "Media lot" }).textContent).toContain("TSA-LOT-3");
    expect(screen.queryByText("Incubating")).toBeNull();
    // Focus goes to the one way forward.
    const check = screen.getByRole("button", { name: "Check again" });
    await waitFor(() => expect(document.activeElement).toBe(check));
    // A click on the inert Start button sends nothing.
    await user.click(startButton());
    expect(path.startCall()).toHaveBeenCalledTimes(1);
    // Closing and reopening the drawer does not unblock it.
    await user.click(screen.getByRole("button", { name: /^Quick setup for/ }));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Media lot" })).toBeNull());
    await user.click(screen.getByRole("button", { name: /^Quick setup for/ }));
    await screen.findByRole("combobox", { name: "Media lot" });
    expect(isInert(startButton())).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("no incubation is recorded yet");

    await user.click(screen.getByRole("button", { name: "Check again" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("still no incubation is recorded"));
    expect(isInert(startButton())).toBe(false);
    expect(screen.getByRole("combobox", { name: "Incubator" }).textContent).toContain("INC-07");
    expect(onActionComplete).not.toHaveBeenCalled();

    path.startCall().mockResolvedValueOnce({});
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    await user.click(startButton());
    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(path.startCall()).toHaveBeenCalledTimes(2);
  });

  it("the first request commits after the refetch and the user's retry is refused: the incubation is shown and the refusal stays readable", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValueOnce(NO_RESPONSE);
    path.startCall().mockRejectedValueOnce({ response: { status: 409, data: { message: "An incubation is already open for this step." } } });
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByRole("button", { name: "Check again" });
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(isInert(startButton())).toBe(false));

    // The first POST has committed by now: the next read shows the incubation.
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    await user.click(startButton());

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe("An incubation is already open for this step.");
    expect(path.startCall()).toHaveBeenCalledTimes(2);
  });

  it("ambiguous and the refetch also fails: could not confirm, Start inert, a repeated failed check is announced again, Check again never re-posts", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue(new Error("timeout of 30000ms exceeded"));
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const first = await screen.findByRole("alert");
    expect(first.textContent).toContain("Could not confirm");
    expect(isInert(startButton())).toBe(true);
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(onActionComplete).not.toHaveBeenCalled();

    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(first));
    expect(screen.getByRole("alert").textContent).toContain("Could not confirm");
    expect(isInert(startButton())).toBe(true);

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    await user.click(screen.getByRole("button", { name: "Check again" }));

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(path.startCall()).toHaveBeenCalledTimes(1);
    expect(onActionComplete).toHaveBeenCalledTimes(1);
  });

  it("a double click on Check again reads once and says it is checking, not starting", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue(NO_RESPONSE);
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    const check = await screen.findByRole("button", { name: "Check again" });
    const before = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;
    const pending = deferred<CurrentStepResponse>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockReturnValueOnce(pending.promise);

    act(() => {
      check.click();
      check.click();
    });

    expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length - before).toBe(1);
    expect(within(screen.getByRole("status")).getByText("Checking the current status with the server.")).toBeTruthy();
    expect(screen.queryByText("Starting...")).toBeNull();
    await act(async () => {
      pending.resolve(stepResponse(path, 501));
    });
  });

  it("POST succeeded but the reload failed: says it was saved, offers Refresh, never offers Start, a second failed Refresh is announced again", async () => {
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({ expectedReadingAt: "2099-01-01T00:00:00Z" });
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    const { onActionComplete } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);

    await user.click(startButton());

    const first = await screen.findByRole("alert");
    expect(first.textContent).toContain("start was saved");
    expect(first.textContent).toContain("could not be refreshed");
    expect(isInert(startButton())).toBe(true);
    await user.click(startButton());
    expect(path.startCall()).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/remaining/)).toBeNull();
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(onActionComplete).not.toHaveBeenCalled();

    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(first));
    expect(screen.getByRole("alert").textContent).toContain("start was saved");

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/5h 3[67]m remaining/)).toBeTruthy();
    expect(path.startCall()).toHaveBeenCalledTimes(1);
    expect(onActionComplete).toHaveBeenCalledTimes(1);
  });

  it("a register reload while the request is pending neither unmounts the form nor replaces the pending status, and reads nothing", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    const { switchTo } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    const reads = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;

    switchTo({ ...testA, status: "InProgress" });

    expect(screen.getByRole("combobox", { name: "Media lot" })).toBeTruthy();
    expect(within(screen.getByRole("status")).getByText(/Waiting for the server to confirm/)).toBeTruthy();
    expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length).toBe(reads);
    await act(async () => {
      pending.reject({ response: { status: 409, data: { message: REFUSAL } } });
    });
  });

  it("a register reload while the state is unconfirmed reads again but keeps Start blocked and the way forward", async () => {
    const user = userEvent.setup();
    path.startCall().mockRejectedValue(NO_RESPONSE);
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    const { switchTo } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByRole("button", { name: "Check again" });
    const reads = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;

    switchTo({ ...testA, status: "InProgress" });

    await waitFor(() => expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length).toBe(reads + 1));
    expect(screen.getByRole("alert").textContent).toContain("Could not confirm");
    expect(isInert(startButton())).toBe(true);
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("a register reload that shows an incubation ends a saved-but-unrefreshed state", async () => {
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({});
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    const { switchTo } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByRole("button", { name: "Refresh" });

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    switchTo({ ...testA, status: "InProgress" });

    expect(await screen.findByText("Incubating")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("a register reload that shows another step ends the start outcome", async () => {
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({});
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    const { switchTo } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByRole("button", { name: "Refresh" });

    const moved = stepResponse(path, 501);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce({
      ...moved,
      step: moved.step ? { ...moved.step, stepName: "A later step" } : null
    });
    switchTo({ ...testA, status: "InProgress" });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("an older step load that answers after a start's own read is dropped", async () => {
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({});
    const older = deferred<CurrentStepResponse>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockReturnValueOnce(older.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));
    const { switchTo } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    switchTo({ ...testA, status: "InProgress" });
    await user.click(startButton());
    expect(await screen.findByText("Incubating")).toBeTruthy();

    await act(async () => {
      older.resolve(stepResponse(path, 501));
    });

    expect(screen.getByText("Incubating")).toBeTruthy();
    expect(screen.queryByText(path.readyBadge)).toBeNull();
  });

  it("an incubation without a server end time says it is in progress, never complete", async () => {
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(incubatingResponse(path, 501, null));
    renderCard();

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/Incubation In Progress/)).toBeTruthy();
    expect(screen.queryByText("Enter Result")).toBeNull();
    expect(screen.queryByText(/Incubation Complete/)).toBeNull();
    expect(screen.queryByText(/Ready for Colony Count/)).toBeNull();
  });

  it("a lock that carries no end time and no seconds is in progress, never complete", async () => {
    const data = incubatingResponse(path, 501, null);
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue({
      ...data,
      incubationLock: { isLocked: true, incubationEndUtc: "", remainingSeconds: 0 }
    });
    renderCard();

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/Incubation In Progress/)).toBeTruthy();
    expect(screen.queryByText("Enter Result")).toBeNull();
    expect(screen.queryByText(/Incubation Complete/)).toBeNull();
  });

  it("an end time that is not a date is in progress, never complete", async () => {
    const data = incubatingResponse(path, 501, "not-a-date");
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue({
      ...data,
      incubationLock: { isLocked: true, incubationEndUtc: "not-a-date", remainingSeconds: 0 }
    });
    renderCard();

    expect(await screen.findByText("Incubating")).toBeTruthy();
    expect(await screen.findByText(/Incubation In Progress/)).toBeTruthy();
    expect(screen.queryByText(/Incubation Complete/)).toBeNull();
    expect(screen.queryByText(path.endBadge)).toBeNull();
  });

  it("a real server end time that has passed reads as complete and the badge leaves Incubating", async () => {
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(
      incubatingResponse(path, 501, new Date(Date.now() - 60 * 60 * 1000).toISOString())
    );
    renderCard();

    expect(await screen.findByText(/Incubation Complete/)).toBeTruthy();
    expect(screen.getByText(path.endBadge)).toBeTruthy();
    expect(screen.queryByText("Incubating")).toBeNull();
  });

  it("the card clock is read again when incubation begins", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T08:00:00Z"));
    const user = userEvent.setup();
    path.startCall().mockResolvedValue({});
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    // Half an hour passes while the card sits idle; the server's end is 5 h 37 min from now.
    vi.setSystemTime(new Date("2026-12-22T08:30:00Z"));
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(path, 501, serverEnd()));

    await user.click(startButton());

    // Read at once, with no waiting: a clock left at the mount time would show 6h 7m.
    await screen.findByText("Incubating");
    expect(screen.getByText(/remaining/).textContent).toMatch(/5h 3[67]m remaining/);
  });

  it("a late answer after unmount writes nothing and triggers nothing", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    const { onActionComplete, unmount } = renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByText(/Waiting for the server to confirm/);

    unmount();
    await act(async () => {
      pending.resolve({});
    });

    expect(vi.mocked(TestWorkflowService.getCurrentStep)).toHaveBeenCalledTimes(1);
    expect(onActionComplete).not.toHaveBeenCalled();
  });

  it("a late answer after the card shows another test order does not touch that order", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, 502));
    const { onActionComplete, switchTo } = renderCard(testA);
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByText(/Waiting for the server to confirm/);

    switchTo(testB);
    await screen.findByText("TYMC");
    // The drawer of the old order is closed on the switch.
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Media lot" })).toBeNull());
    const callsBefore = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;
    await act(async () => {
      pending.resolve({});
    });

    const reloaded = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.slice(callsBefore);
    expect(reloaded.some(([id]) => id === 501)).toBe(false);
    expect(onActionComplete).not.toHaveBeenCalled();
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(path.readyBadge)).toBeTruthy();
  });

  it("an answer that arrives after A -> B -> A belongs to neither visit", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, 502));
    const { onActionComplete, switchTo } = renderCard(testA);
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByText(/Waiting for the server to confirm/);

    switchTo(testB);
    await screen.findByText("TYMC");
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, 501));
    switchTo(testA);
    await screen.findByText("TAMC");
    const callsBefore = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;
    await act(async () => {
      pending.resolve({});
    });

    expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length).toBe(callsBefore);
    expect(onActionComplete).not.toHaveBeenCalled();
    expect(screen.queryByText("Incubating")).toBeNull();
    expect(screen.queryByText(/Waiting for the server to confirm/)).toBeNull();
  });

  it("an unanswered request answered late for another order does not refetch it either", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, 502));
    const { onActionComplete, switchTo } = renderCard(testA);
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByText(/Waiting for the server to confirm/);

    switchTo(testB);
    await screen.findByText("TYMC");
    const callsBefore = vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length;
    await act(async () => {
      pending.reject(new Error("Network Error"));
    });

    expect(vi.mocked(TestWorkflowService.getCurrentStep).mock.calls.length).toBe(callsBefore);
    expect(onActionComplete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a refusal that arrives after a switch to another order is not shown there", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(path, 502));
    const { switchTo } = renderCard(testA);
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    await screen.findByText(/Waiting for the server to confirm/);

    switchTo(testB);
    await screen.findByText("TYMC");
    await act(async () => {
      pending.reject({ response: { status: 409, data: { message: REFUSAL } } });
    });

    expect(screen.queryByText(REFUSAL)).toBeNull();
  });

  it("focus is not taken when the user has moved elsewhere", async () => {
    const user = userEvent.setup();
    const pending = deferred<unknown>();
    path.startCall().mockReturnValue(pending.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockRejectedValueOnce(new Error("Network Error"));
    renderCard();
    await openDrawer(user);
    await chooseBoth(user);
    await user.click(startButton());
    const outside = screen.getByRole("button", { name: "outside" });
    act(() => outside.focus());

    await act(async () => {
      pending.reject(NO_RESPONSE);
    });

    await screen.findByRole("button", { name: "Check again" });
    expect(document.activeElement).toBe(outside);
  });

  it("a load error shows beside the selections with Retry and never replaces them", async () => {
    const user = userEvent.setup();
    vi.mocked(lookupCache.getReleasedMedia).mockRejectedValueOnce(new Error("lookup failed"));
    renderCard();
    await openDrawer(user);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load step details for TAMC.");
    expect(screen.getByRole("combobox", { name: "Media lot" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await chooseBoth(user);
    expect(screen.getByRole("combobox", { name: "Media lot" }).textContent).toContain("TSA-LOT-3");
  });

  it("the quick-setup control names the test and order, and reports its state", async () => {
    const user = userEvent.setup();
    renderCard();
    const chevron = await screen.findByRole("button", { name: "Quick setup for TAMC, order 501" });
    expect(chevron.getAttribute("aria-expanded")).toBe("false");

    await user.click(chevron);

    await screen.findByRole("combobox", { name: "Media lot" });
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    const drawer = document.getElementById(chevron.getAttribute("aria-controls") ?? "");
    expect(drawer).not.toBeNull();
    expect(drawer?.contains(screen.getByRole("combobox", { name: "Media lot" }))).toBe(true);
  });

  it("clicks inside the open drawer, padding included, do not open the workflow; Escape still reaches the parent", async () => {
    const user = userEvent.setup();
    const { onTestClick, onKey } = renderCard();
    const chevron = await screen.findByRole("button", { name: /^Quick setup for/ });
    await user.click(chevron);
    await screen.findByRole("combobox", { name: "Media lot" });
    onTestClick.mockClear();

    await user.click(document.getElementById(chevron.getAttribute("aria-controls") ?? "") as HTMLElement);
    await user.click(screen.getByRole("status"));
    expect(onTestClick).not.toHaveBeenCalled();

    act(() => screen.getByRole("combobox", { name: "Media lot" }).focus());
    await user.keyboard("{Escape}");
    await user.keyboard("x");
    expect(onKey).toHaveBeenCalledWith("Escape");
    expect(onKey).not.toHaveBeenCalledWith("x");
  });
});

describe("AssignedTestCard incubation display and gates", () => {
  const plateCount = PATHS[0];

  beforeEach(() => {
    invalidateStepCache();
    mockLookups();
    plain(plateCount);
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    invalidateStepCache();
  });

  it("two-stage: medium, incubator, temperature and end time come from the open row, not a completed row of the same step", async () => {
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(
      incubatingResponse(
        plateCount,
        501,
        serverEnd(),
        { lotNumber: "STAGE2-LOT", incubatorName: "INC-S2", incubatorSetTemp: 22 },
        [openRow(plateCount, "2026-01-01T00:00:00Z", { status: "Complete", lotNumber: "STAGE1-LOT", incubatorName: "INC-S1", incubatorSetTemp: 32 })]
      )
    );
    renderCard();

    const center = await screen.findByText(/STAGE2-LOT/);
    expect(center.textContent).toContain("22°C");
    expect(center.textContent).toContain("(INC-S2)");
    expect(center.textContent).toMatch(/5h 3[67]m remaining/);
    expect(screen.queryByText(/STAGE1-LOT/)).toBeNull();
    expect(screen.queryByText(/INC-S1/)).toBeNull();
  });

  it("two-stage: a value the open row lacks is left out, never taken from the completed row or the configuration", async () => {
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(
      incubatingResponse(
        plateCount,
        501,
        null,
        { lotNumber: null, mediaName: null, incubatorName: null, incubatorSetTemp: null },
        [openRow(plateCount, "2026-01-01T00:00:00Z", { status: "Complete", lotNumber: "STAGE1-LOT", incubatorName: "INC-S1", incubatorSetTemp: 32 })]
      )
    );
    renderCard();

    expect(await screen.findByText("Incubation in progress")).toBeTruthy();
    expect(screen.queryByText(/STAGE1-LOT/)).toBeNull();
    expect(screen.queryByText(/INC-S1/)).toBeNull();
    expect(screen.queryByText(/TSA/)).toBeNull();
    expect(screen.queryByText(/30–35/)).toBeNull();
  });

  it("the register says incubating but the step data has no open row: neutral text, no configured medium or range", async () => {
    renderCard({ ...testA, workflowState: "INCUBATING" });

    expect(await screen.findByText("Incubation in progress")).toBeTruthy();
    expect(screen.getByText("Incubating")).toBeTruthy();
    expect(screen.queryByText(/TSA/)).toBeNull();
    expect(screen.queryByText(/30–35/)).toBeNull();
  });

  it("shared TSB: lot, incubator and end time come from the shared summary, with no configured range", async () => {
    const tsbStep = PATHS[2];
    const data = stepResponse(tsbStep, 501, {
      sharedTsbSummary: {
        mediaLotNumber: "TSB-LOT-9",
        incubatorCode: "INC-TSB",
        incubationStartUtc: new Date().toISOString(),
        incubationEndUtc: serverEnd(),
        minReadyAt: null,
        startedByUserName: "Mona Ali",
        isCompleted: false,
        isLocked: true
      }
    });
    vi.mocked(TestWorkflowService.getCurrentStep).mockReset();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(data);
    renderCard();

    const center = await screen.findByText(/TSB-LOT-9/);
    expect(center.textContent).toContain("(INC-TSB)");
    expect(center.textContent).toMatch(/5h 3[67]m remaining/);
    expect(center.textContent).not.toContain("30–35");
    expect(screen.getByText("Incubating")).toBeTruthy();
  });

  it("a media list that answers late for an order the card has left does not replace the list of the order it shows", async () => {
    const user = userEvent.setup();
    const late = deferred<ReleasedMediaItem[]>();
    vi.mocked(lookupCache.getReleasedMedia).mockReturnValueOnce(late.promise);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(stepResponse(plateCount, 502));
    const { switchTo } = renderCard(testA);
    await user.click(await screen.findByRole("button", { name: /^Quick setup for/ }));

    switchTo(testB);
    await screen.findByText("TYMC");
    await openDrawer(user);
    await act(async () => {
      late.resolve([
        {
          id: 99,
          lotNumber: "STALE-LOT-99",
          materialId: 1,
          material: { mediaProductId: 10 },
          expiryDate: "2099-01-01T00:00:00Z",
          isReleasedForUse: true,
          status: "Active"
        }
      ]);
    });

    await user.click(screen.getByRole("combobox", { name: "Media lot" }));
    expect(await screen.findByRole("option", { name: /TSA-LOT-3/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /STALE-LOT-99/ })).toBeNull();
  });

  it("a change made elsewhere (the workflow dialog) is read when the step cache is refreshed for that order", async () => {
    renderCard();
    await screen.findByText(plateCount.readyBadge);
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(incubatingResponse(plateCount, 501, serverEnd()));

    act(() => refreshStep(501));

    expect(await screen.findByText("Incubating")).toBeTruthy();
  });

  it("clicking the card does nothing while the sample awaits preparation, and opens the workflow otherwise", async () => {
    const user = userEvent.setup();
    const awaiting = renderCard(testA, { ...sample, preparationStatus: "NeedsPreparation" });
    await screen.findByText(plateCount.readyBadge);
    await user.click(screen.getByText("TAMC"));
    expect(awaiting.onTestClick).not.toHaveBeenCalled();

    cleanup();
    const ready = renderCard(testA);
    await screen.findByText(plateCount.readyBadge);
    await user.click(screen.getByText("TAMC"));
    expect(ready.onTestClick).toHaveBeenCalledTimes(1);
  });
});

describe("useTestStepQuickAction test-order switch", () => {
  const plateCount = PATHS[0];

  beforeEach(() => {
    invalidateStepCache();
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    invalidateStepCache();
  });

  it("a cached second order does not stay loading after a switch while the first was loading", async () => {
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValueOnce(stepResponse(plateCount, 602));
    const prime = renderHook(() => useTestStepQuickAction({ testOrderId: 602, testCode: "TYMC", expanded: false }));
    await waitFor(() => expect(prime.result.current.step).not.toBeNull());
    prime.unmount();

    const never = deferred<CurrentStepResponse>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockReturnValueOnce(never.promise);
    const view = renderHook(({ id }) => useTestStepQuickAction({ testOrderId: id, testCode: "X", expanded: false }), {
      initialProps: { id: 601 }
    });
    await waitFor(() => expect(view.result.current.loading).toBe(true));

    view.rerender({ id: 602 });

    expect(view.result.current.step?.stepName).toBe(plateCount.stepName);
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    await act(async () => {
      never.resolve(stepResponse(plateCount, 601));
    });
    expect(view.result.current.loading).toBe(false);
  });
});
