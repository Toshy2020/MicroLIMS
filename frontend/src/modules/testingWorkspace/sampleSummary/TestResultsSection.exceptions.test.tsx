import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { TestOrderSummaryDetail } from "../types/sampleSummaryTypes";
import { TestResultsSection } from "./TestResultsSection";

afterEach(cleanup);

function order(testOrderId: number, testCode: string): TestOrderSummaryDetail {
  return {
    testOrderId, testCode, testDisplayName: testCode, specificationText: null, status: "InProgress",
    currentStep: "Running", isSuperseded: false, cancelledAtStep: null, cancelledAtStage: null,
    incubations: [], results: [], countTestReadings: [], pathogenObservations: [], biochemicalResults: [],
    workflowHistory: [], locations: []
  };
}

function mount(exceptionTestOrderIds?: ReadonlySet<number>) {
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <TestResultsSection
          overallStatus="UnderReview"
          exceptionTestOrderIds={exceptionTestOrderIds}
          testOrders={[order(1, "ASSAY"), order(2, "IDENT"), order(3, "WATER")]}
        />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

it("in a review by exception only the tests with an exception start expanded", () => {
  mount(new Set([2]));
  expect(screen.getByRole("button", { name: /ASSAY/ }).getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("button", { name: /IDENT/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: /WATER/ }).getAttribute("aria-expanded")).toBe("false");
});

it("a collapsed test opens and closes from the keyboard", async () => {
  const user = userEvent.setup();
  mount(new Set([2]));
  const header = screen.getByRole("button", { name: /ASSAY/ });
  header.focus();
  await user.keyboard("{Enter}");
  expect(header.getAttribute("aria-expanded")).toBe("true");
  await user.keyboard(" ");
  expect(header.getAttribute("aria-expanded")).toBe("false");
});

it("without a review by exception the first test is expanded as before", () => {
  mount(undefined);
  expect(screen.getByRole("button", { name: /ASSAY/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: /IDENT/ }).getAttribute("aria-expanded")).toBe("false");
});
