import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { evidencePhotoFixture } from "../../../components/photos/photoTestFixture";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { actionAvailabilityService } from "../../../services/actionAvailabilityService";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { TestOrderSummaryDetail } from "../types/sampleSummaryTypes";
import { TestResultsSection } from "./TestResultsSection";

vi.mock("../../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn().mockResolvedValue([]) }
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function seedAllPermissions() {
  const perms = Object.values(PERMISSIONS);
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "SectionHead", permission: perms })}.sig`;
  localStorage.setItem("microlims_token", token);
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

it("hides photo upload/void, return to analyst, and isolate controls when readOnly=true even with samplePhotos and all permissions", async () => {
  seedAllPermissions();
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(new Blob(["plate"], { type: "image/jpeg" }));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:ro-plate");
    static revokeObjectURL = vi.fn();
  });

  const savedPhoto = {
    ...evidencePhotoFixture,
    id: 12,
    testOrderId: 1,
    countTestReadingId: 77,
    sampleLocationId: null,
    workflowStepResultId: null,
    caption: "Read-only plate"
  };

  const countOrder: TestOrderSummaryDetail = {
    testOrderId: 1,
    testCode: "TAMC",
    testDisplayName: "Total Aerobic Microbial Count",
    specificationText: "NMT 100 CFU/g",
    status: "ResultEntered",
    currentStep: "ResultEntered",
    isSuperseded: false,
    cancelledAtStep: null,
    cancelledAtStage: null,
    incubations: [],
    results: [],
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
        enteredByName: "Maya Chen",
        enteredAt: "2026-12-10T10:00:00Z"
      }
    ],
    pathogenObservations: [],
    biochemicalResults: [],
    workflowHistory: [],
    locations: []
  };

  const locationOrder: TestOrderSummaryDetail = {
    ...countOrder,
    testOrderId: 2,
    testCode: "ENV",
    testDisplayName: "Surface Swab",
    status: "ResultEntered",
    countTestReadings: [],
    locations: [
      {
        sampleLocationId: 19,
        locationKey: "loc-19",
        locationName: "Point 19",
        gradeClassification: null,
        alertLimit: null,
        actionLimit: null,
        specLimit: null,
        cfuResult: 2,
        calculatedResult: 2,
        reportedResult: "2 CFU",
        status: "WithinLimits",
        unit: "CFU",
        enteredByName: "Maya Chen",
        enteredAt: "2026-12-10T10:00:00Z"
      }
    ]
  };

  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <TestResultsSection
              readOnly
              overallStatus="InProgress"
              sampleStatus="InTesting"
              samplePhotos={[savedPhoto]}
              onPhotosChanged={vi.fn()}
              onReturnTest={vi.fn()}
              testOrders={[countOrder, locationOrder]}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );

  // Saved photo remains viewable
  expect(await screen.findByRole("button", { name: "View photo Read-only plate" })).toBeTruthy();

  // All write controls must be absent even though callbacks and all permissions were supplied
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Return to Analyst" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Location isolates" })).toBeNull();
  expect(actionAvailabilityService.get).not.toHaveBeenCalled();
});
