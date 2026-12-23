import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, TextField, ThemeProvider } from "@mui/material";
import { AxiosError, type AxiosResponse } from "axios";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { lightTheme } from "../theme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { AppDialog } from "./AppDialog";
import { createDialogStack } from "./dialogStack";
import { DialogBusyStateContext } from "./DialogBusyContext";
import { RecordChangedNotice } from "./RecordChangedBanner";
import { TestWorkflowDialogRouter } from "../modules/testingWorkspace/FloatingDialogs";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { PathogenSessionDialog } from "../modules/testingWorkspace/pathogenSession/PathogenSessionDialog";
import { PathogenSessionService } from "../modules/testingWorkspace/services/PathogenSessionService";
import { lookupCache } from "../services/lookupCache";
import { entryDefaultsService } from "../services/entryDefaultsService";
import { masterDataOptions } from "../services/masterDataOptions";
import type { SampleCard, TestOrderSummary } from "../modules/testingWorkspace/types/workspaceTypes";
import type { CurrentStepResponse } from "../modules/testingWorkspace/types/testWorkflowTypes";
import type { PathogenTestingSessionDto, SharedTsbStateDto } from "../modules/testingWorkspace/types/pathogenSessionTypes";

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    previewCountResult: vi.fn(),
    startStage2Incubation: vi.fn(),
    selectMedia: vi.fn(),
    closeIncubationWindow: vi.fn(),
    recordCountResult: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/PathogenSessionService", () => ({
  PathogenSessionService: {
    getSession: vi.fn(),
    startSharedTsb: vi.fn(),
    resetSession: vi.fn()
  }
}));

vi.mock("../services/lookupCache", () => ({
  lookupCache: {
    getReleasedMedia: vi.fn(),
    getIncubators: vi.fn()
  }
}));

vi.mock("../services/entryDefaultsService", () => ({
  entryDefaultsService: {
    get: vi.fn()
  }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    getReleasedMedia: vi.fn(),
    getEquipment: vi.fn()
  }
}));

const STALL_WARNING =
  "No answer from the server yet. The record may already be saved. You can keep waiting, or reload the page and check the record before you try again.";

function seedAuth(permissions: string[] = ["Samples.View", "TestWorkflow.Supervise"]) {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SystemAdministrator",
      permission: permissions
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_full_name", "Admin One");
  localStorage.setItem("microlims_sign_in_method", "Local");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAxiosError(status: number, message: string): AxiosError {
  return new AxiosError(message, String(status), undefined, undefined, {
    status,
    statusText: "Error",
    headers: {},
    config: {} as AxiosResponse["config"],
    data: { message }
  });
}

function wrap(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <LanguageProvider>
          <ThemeProvider theme={lightTheme}>
            <PinnedLightTheme>{ui}</PinnedLightTheme>
          </ThemeProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
  vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
  vi.mocked(lookupCache.getReleasedMedia).mockResolvedValue([
    {
      id: 11,
      name: "TSB Lot 1",
      lotNumber: "LOT-TSB-1",
      material: { mediaProductId: 5 }
    } as never
  ]);
  vi.mocked(lookupCache.getIncubators).mockResolvedValue([
    {
      id: 21,
      name: "INC-1",
      code: "INC-01",
      setPointTemperature: 32.5
    } as never
  ]);
  vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([
    {
      id: 11,
      lotNumber: "LOT-TSB-1",
      materialName: "TSB",
      expiryDate: "2030-01-01T00:00:00Z"
    } as never
  ]);
  vi.mocked(masterDataOptions.getEquipment).mockResolvedValue([
    {
      id: 21,
      code: "INC-01",
      name: "INC-1",
      location: "Lab"
    } as never
  ]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("Round 2 — AppDialog first-render nesting order", () => {
  it("keeps the nested child on top when parent and child both mount open on the first render", async () => {
    vi.useFakeTimers();

    function FirstRenderNested() {
      const [childOpen, setChildOpen] = useState(true);
      return (
        <AppDialog open title="Outer Parent" busy onClose={vi.fn()}>
          <Button>Outer button</Button>
          <AppDialog open={childOpen} title="Inner Child" busy={false} onClose={() => setChildOpen(false)}>
            <TextField label="Child field" autoFocus />
          </AppDialog>
        </AppDialog>
      );
    }

    wrap(<FirstRenderNested />);

    const childInput = screen.getByLabelText("Child field");
    expect(document.activeElement).toBe(childInput);

    // Wait past 30s stall timer: because the child is the top dialog (and NOT busy),
    // the parent must NOT show its stall warning and must NOT steal focus from the child.
    act(() => {
      vi.advanceTimersByTime(31_000);
    });

    expect(screen.queryByText(STALL_WARNING)).toBeNull();
    expect(document.activeElement).toBe(childInput);
  });

  it("shows the 30s stall warning on a busy nested child when both mount open on the first render", () => {
    vi.useFakeTimers();

    function FirstRenderBothBusy() {
      return (
        <AppDialog open title="Outer Parent" busy onClose={vi.fn()}>
          <AppDialog open title="Inner Child" busy onClose={vi.fn()}>
            <TextField label="Child input" />
          </AppDialog>
        </AppDialog>
      );
    }

    wrap(<FirstRenderBothBusy />);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    const parentDialog = screen.getByRole("dialog", { name: "Outer Parent", hidden: true });
    const childDialog = screen.getByRole("dialog", { name: "Inner Child" });

    expect(within(childDialog).getByText(STALL_WARNING)).toBeTruthy();
    expect(within(parentDialog).queryByText(STALL_WARNING)).toBeNull();
  });

  it("prefers the later-opened sibling dialog at the same nesting depth", () => {
    vi.useFakeTimers();

    function SiblingDialogs() {
      const [secondOpen, setSecondOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setSecondOpen(true)}>Open Second</Button>
          <AppDialog open title="First Sibling" busy onClose={vi.fn()}>
            <div>First body</div>
          </AppDialog>
          <AppDialog open={secondOpen} title="Second Sibling" busy onClose={vi.fn()}>
            <div>Second body</div>
          </AppDialog>
        </>
      );
    }

    wrap(<SiblingDialogs />);
    act(() => {
      screen.getByRole("button", { name: "Open Second", hidden: true }).click();
    });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(within(screen.getByRole("dialog", { name: "Second Sibling" })).getByText(STALL_WARNING)).toBeTruthy();
    expect(within(screen.getByRole("dialog", { name: "First Sibling", hidden: true })).queryByText(STALL_WARNING)).toBeNull();
  });

  it("ranks a nested child above its parent even when the child registers first (effect order)", () => {
    const stack = createDialogStack();
    const parentId = Symbol("parent");
    const childId = Symbol("child");
    const siblingId = Symbol("sibling");

    // Simulate React running child useEffect before parent useEffect.
    stack.push(childId, 2);
    stack.push(parentId, 1);
    expect(stack.getTopId()).toBe(childId);

    // Same-depth siblings still resolve by registration order (most recent wins).
    stack.push(siblingId, 1);
    expect(stack.getTopId()).toBe(childId);

    stack.pop(childId);
    expect(stack.getTopId()).toBe(siblingId);

    stack.pop(siblingId);
    expect(stack.getTopId()).toBe(parentId);
  });
});

describe("Round 2 — PathogenSessionDialog step navigation blocked during write", () => {
  const sessionFixture: PathogenTestingSessionDto = {
    sessionId: 88,
    sampleId: 7,
    sampleReferenceNumber: "SMP-2026-088",
    departmentOrAreaName: "Production",
    overallSessionStatus: "InProgress",
    overallSessionStatusDisplay: "In Progress",
    requiredResultCount: 1,
    completedResultCount: 0,
    pendingResultCount: 1,
    assignedTests: [
      {
        testOrderId: 10,
        testCode: "SALM",
        testName: "Salmonella",
        requiresTsb: true,
        currentStatus: "Pending",
        stepName: "TSB Enrichment"
      }
    ],
    locations: [],
    sharedTsb: {
      isStarted: false,
      isIncubating: false,
      isComplete: false,
      isReady: false,
      tempMin: 30,
      tempMax: 35,
      incubationMinHours: 18,
      incubationMaxHours: 24,
      stepMedia: [{ mediaProductId: 5, mediaProductName: "TSB", tempMin: 30, tempMax: 35, incubationMinHours: 18, incubationMaxHours: 24 }]
    },
    resultMatrix: []
  } as unknown as PathogenTestingSessionDto;

  it("disables all step buttons, Reset Session, and Next during a pending write, then restores them after refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<SharedTsbStateDto>();
    vi.mocked(PathogenSessionService.getSession).mockResolvedValue(sessionFixture);
    vi.mocked(PathogenSessionService.startSharedTsb).mockReturnValue(pending.promise);

    wrap(<PathogenSessionDialog open sampleId={7} onClose={vi.fn()} />);

    const tsbStep = await screen.findByRole("button", { name: /Shared TSB/i });
    await user.click(tsbStep);

    const mediaSelect = await screen.findByRole("combobox", { name: /TSB Media Lot/i });
    await user.click(mediaSelect);
    await user.click(await screen.findByRole("option", { name: /LOT-TSB-1/i }));

    const incSelect = screen.getByRole("combobox", { name: /Incubator/i });
    await user.click(incSelect);
    await user.click(await screen.findByRole("option", { name: /INC-01/i }));

    const overviewStep = screen.getByRole("tab", { name: /Overview/i });
    const nextBtn = screen.getByRole("button", { name: /Next: Test Workflows/i });
    const resetBtn = screen.getByRole("button", { name: /Reset Session/i });

    expect(overviewStep.hasAttribute("disabled")).toBe(false);
    expect(nextBtn.hasAttribute("disabled")).toBe(false);
    expect(resetBtn.hasAttribute("disabled")).toBe(false);

    const startBtn = screen.getByRole("button", { name: /Start TSB Enrichment/i });
    await user.click(startBtn);

    await waitFor(() => {
      expect(overviewStep.hasAttribute("disabled")).toBe(true);
      expect(nextBtn.hasAttribute("disabled")).toBe(true);
      expect(resetBtn.hasAttribute("disabled")).toBe(true);
    });

    // Naturally enabled steps should NOT gain a Lock icon just because a write is running.
    expect(overviewStep.querySelector('[data-testid="LockOutlinedIcon"]')).toBeNull();

    // Refuse the write and verify step navigation works again.
    await act(async () => {
      pending.reject(makeAxiosError(400, "Lot expired"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Lot expired")).toBeTruthy();
      expect(overviewStep.hasAttribute("disabled")).toBe(false);
      expect(nextBtn.hasAttribute("disabled")).toBe(false);
      expect(resetBtn.hasAttribute("disabled")).toBe(false);
    });

    // Clicking Overview now switches steps.
    await user.click(overviewStep);
    expect(await screen.findByRole("button", { name: /Open Shared TSB Setup/i })).toBeTruthy();
  });
});

describe("Round 2 — TestWorkflowDialog preview, stage-2 back, and RecordChangedNotice", () => {
  const sample: SampleCard = {
    sampleId: 100,
    referenceNumber: "SMP-100",
    displayName: "Water Sample",
    category: "RawMaterial",
    status: "InTesting",
    itemId: 5
  } as SampleCard;

  const testOrder = {
    testOrderId: 501,
    testCode: "TAMC",
    displayName: "TAMC",
    status: "InProgress",
    locationCount: 0,
    assignedAnalystId: null,
    assignedAnalystName: null
  } as unknown as TestOrderSummary;

  it("does not block Escape while a CountTest calculation preview request is pending", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pendingPreview = deferred<never>();

    const currentStep: CurrentStepResponse = {
      biochemicalSourcePlateResultId: null,
      testOrderId: 501,
      testName: "TAMC",
      workflowType: "CountTest",
      step: {
        stepName: "Plate Count",
        stepOrder: 1,
        temperatureMin: 30,
        temperatureMax: 35,
        incubationMinHours: 48,
        incubationMaxHours: 72,
        requiresIncubationTransfer: false,
        isFinalStep: true,
        stepMedia: []
      } as unknown as CurrentStepResponse["step"],
      stepNumber: 1,
      totalSteps: 1,
      sampleContext: {
        sampleName: "Water Sample",
        sampleType: "RawMaterial",
        configuredDilutionFactor: 10
      } as CurrentStepResponse["sampleContext"],
      incubationLock: {
        isLocked: false,
        incubationEndUtc: new Date(Date.now() - 1000).toISOString(),
        remainingSeconds: 0,
        minReadyAt: new Date(Date.now() - 1000).toISOString(),
        stageNumber: 1
      } as CurrentStepResponse["incubationLock"],
      previousSteps: [],
      allStepsComplete: false,
      finalResult: null,
      allSteps: [],
      completedSteps: []
    };

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(currentStep);
    vi.mocked(TestWorkflowService.previewCountResult).mockReturnValue(pendingPreview.promise);

    wrap(<TestWorkflowDialogRouter open test={testOrder} sample={sample} onClose={onClose} />);

    const recordBtn = await screen.findByRole("button", { name: /^Record result$/i });
    await user.click(recordBtn);

    const plate1 = await screen.findByRole("textbox", { name: /Plate 1/i });
    await user.type(plate1, "45");

    // Wait for debounce (400ms) so previewCountResult is actively in flight.
    await waitFor(
      () => {
        expect(TestWorkflowService.previewCountResult).toHaveBeenCalled();
      },
      { timeout: 2000 }
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables Back in stage-2 transfer while startStage2Incubation is pending", async () => {
    const user = userEvent.setup();
    const pendingStage2 = deferred<never>();

    const twoStageStep: CurrentStepResponse = {
      biochemicalSourcePlateResultId: null,
      testOrderId: 501,
      testName: "TAMC",
      workflowType: "CountTest",
      step: {
        stepName: "Two-Stage Count",
        stepOrder: 1,
        temperatureMin: 30,
        temperatureMax: 35,
        incubationMinHours: 24,
        incubationMaxHours: 48,
        requiresIncubationTransfer: true,
        isFinalStep: true,
        stepMedia: [],
        incubationStages: [
          { stageNumber: 1, tempMin: 30, tempMax: 35, incubationMinHours: 24, incubationMaxHours: 48 },
          { stageNumber: 2, tempMin: 30, tempMax: 35, incubationMinHours: 24, incubationMaxHours: 48 }
        ]
      } as unknown as CurrentStepResponse["step"],
      stepNumber: 1,
      totalSteps: 1,
      sampleContext: {
        sampleName: "Water Sample",
        sampleType: "RawMaterial",
        configuredDilutionFactor: 10
      } as CurrentStepResponse["sampleContext"],
      incubationLock: {
        isLocked: false,
        incubationEndUtc: new Date(Date.now() - 1000).toISOString(),
        remainingSeconds: 0,
        minReadyAt: new Date(Date.now() - 1000).toISOString(),
        stageNumber: 1
      } as CurrentStepResponse["incubationLock"],
      previousSteps: [],
      allStepsComplete: false,
      finalResult: null,
      allSteps: [],
      completedSteps: []
    };

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(twoStageStep);
    vi.mocked(TestWorkflowService.startStage2Incubation).mockReturnValue(pendingStage2.promise);

    wrap(<TestWorkflowDialogRouter open test={testOrder} sample={sample} onClose={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /Transfer to stage 2/i }));
    const incSelect = await screen.findByRole("combobox", { name: /Stage 2 Incubator/i });
    await user.click(incSelect);
    await user.click(await screen.findByRole("option", { name: /INC-01/i }));

    const backBtn = screen.getByRole("button", { name: /^Back$/i });
    expect(backBtn.hasAttribute("disabled")).toBe(false);

    await user.click(screen.getByRole("button", { name: /Start stage 2 incubation/i }));

    await waitFor(() => {
      expect(backBtn.hasAttribute("disabled")).toBe(true);
    });
  });

  it("disables RecordChangedNotice Reload while a dialog write is running", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();

    wrap(
      <DialogBusyStateContext.Provider value={true}>
        <RecordChangedNotice
          change={{ changed: true, byMe: false, at: "2026-01-01T10:00:00Z", dismiss: vi.fn() }}
          dirty={false}
          onReload={onReload}
        />
      </DialogBusyStateContext.Provider>
    );

    const reloadBtn = screen.getByRole("button", { name: /Reload/i });
    expect(reloadBtn.hasAttribute("disabled")).toBe(true);
    await user.click(reloadBtn).catch(() => undefined);
    expect(onReload).not.toHaveBeenCalled();
  });
});
