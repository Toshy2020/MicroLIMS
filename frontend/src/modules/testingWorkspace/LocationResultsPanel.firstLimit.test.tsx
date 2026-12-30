import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { LocationResultsPanel } from "./LocationResultsPanel";
import { TestWorkflowService } from "./services/TestWorkflowService";
import type { CurrentStepLocationItem, CurrentStepResponse } from "./types/testWorkflowTypes";

vi.mock("./services/TestWorkflowService", () => ({
  TestWorkflowService: { recordLocationResults: vi.fn() }
}));

afterEach(cleanup);

// The limit arrives from the server: the panel shows it and offers the choices that belong to it.
const peaks: CurrentStepLocationItem = {
  sampleLocationId: 101, name: "Bowl", limitType: "Qualitative", lowerLimit: null, upperLimit: null,
  expectedResultText: "No peaks", unit: null, specLimit: "No peaks", value: null, text: null
};

function show(locations: CurrentStepLocationItem[]) {
  const current: CurrentStepResponse = {
    testOrderId: 42, testName: "Residue", workflowType: "Measurement", step: null, stepNumber: 1, totalSteps: 1,
    sampleContext: { sampleName: "Mixer", batchNumber: null, controlNumber: null, reason: null, systemReferenceNumber: null, sampleType: "AfterCleaning" }, incubationLock: null, previousSteps: [], allStepsComplete: false, finalResult: null,
    allSteps: [], completedSteps: [], biochemicalSourcePlateResultId: null, locationEntry: true, locations
  };
  render(
    <PinnedLightTheme>
      <LocationResultsPanel testOrderId={42} current={current} onRecorded={vi.fn()} />
    </PinnedLightTheme>
  );
}

const row = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));

describe("LocationResultsPanel, the limit of a retest", () => {
  it("says which rows are judged against the limit of the first result, and only those", () => {
    show([
      { ...peaks, limitOfFirstResult: true },
      { ...peaks, sampleLocationId: 102, name: "Blade", limitOfFirstResult: false }
    ]);

    expect(row("Bowl").getByText("Limit of the first result")).toBeTruthy();
    expect(row("Blade").queryByText("Limit of the first result")).toBeNull();
  });

  it("offers the No peaks choices when the first limit expects No peaks, and sends the choice", async () => {
    const user = userEvent.setup();
    show([{ ...peaks, limitOfFirstResult: true }]);

    await user.click(screen.getByRole("button", { name: "No peaks for Bowl" }));
    await user.click(screen.getByRole("button", { name: /submit/i }));

    expect(TestWorkflowService.recordLocationResults).toHaveBeenCalledWith(42, [{ sampleLocationId: 101, value: null, text: "No peaks" }]);
  });
});
