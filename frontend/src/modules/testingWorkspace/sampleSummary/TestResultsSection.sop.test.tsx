import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { evidencePhotoFixture } from "../../../components/photos/photoTestFixture";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { TestOrderSummaryDetail } from "../types/sampleSummaryTypes";
import { TestResultsSection } from "./TestResultsSection";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function order(testOrderId: number, testCode: string): TestOrderSummaryDetail {
  return {
    testOrderId, testCode, testDisplayName: testCode, specificationText: null, status: "InProgress",
    currentStep: "Running", isSuperseded: false, cancelledAtStep: null, cancelledAtStage: null,
    incubations: [], results: [], countTestReadings: [], pathogenObservations: [], biochemicalResults: [],
    workflowHistory: [], locations: []
  };
}

it("shows each test's stored SOP in review and displays unresolved reasons separately [FS-MDM-048]", async () => {
  const date = "2026-10-01T00:00:00Z";
  const user = userEvent.setup();
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <TestResultsSection overallStatus="UnderReview" testOrders={[
          {
            ...order(1, "Assay"),
            sopCapture: {
              status: "Captured", documentMasterId: 1, documentCode: "SOP-ASSAY", title: "Method for assay",
              revisionId: 2, revisionNumber: "02", effectiveDateUtc: date, capturedAtUtc: date
            },
            newerSopRevision: { revisionNumber: "03", effectiveDateUtc: date }
          },
          {
            ...order(2, "Identity"),
            sopCapture: {
              status: "NoEffectiveRevision", documentMasterId: null, documentCode: null, title: null,
              revisionId: null, revisionNumber: null, effectiveDateUtc: null, capturedAtUtc: date
            }
          }
        ]} />
      </MemoryRouter>
    </PinnedLightTheme>
  );

  expect(screen.getByText(/SOP-ASSAY rev\. 02/)).toBeTruthy();
  expect(screen.getByText(/A newer revision \(rev\. 03\)/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Identity/ }));
  expect(screen.getByText("SOP not recorded: No effective revision")).toBeTruthy();
});

it("hides add and void photo actions when the sample status is Cancelled", async () => {
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_token", "test-session");
  localStorage.setItem("microlims_permissions", JSON.stringify(["TestWorkflow.Execute"]));
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(new Blob(["plate"], { type: "image/jpeg" }));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:cancelled-plate");
    static revokeObjectURL = vi.fn();
  });

  const savedPhoto = {
    ...evidencePhotoFixture,
    id: 5,
    testOrderId: 1,
    countTestReadingId: 77,
    sampleLocationId: null,
    workflowStepResultId: null,
    caption: "Saved plate"
  };

  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <TestResultsSection
              overallStatus="ResultEntered"
              sampleStatus="Cancelled"
              samplePhotos={[savedPhoto]}
              testOrders={[
                {
                  ...order(1, "TAMC"),
                  status: "ResultEntered",
                  countTestReadings: [
                    {
                      id: 77,
                      stepName: "Reading",
                      plateReadings: "10",
                      dilutionFactor: 1,
                      average: 10,
                      calculatedResult: 10,
                      reportedResult: "10 CFU/g",
                      alertLimit: null,
                      actionLimit: null,
                      specLimit: null,
                      status: "WithinLimits",
                      enteredByName: "Amina Analyst",
                      enteredAt: "2026-11-24T10:00:00Z"
                    }
                  ]
                }
              ]}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );

  expect(await screen.findByRole("button", { name: "View photo Saved plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
});
