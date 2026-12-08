import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { i18n } from "../../../i18n";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { evidencePhotoFixture } from "../../../components/photos/photoTestFixture";
import { CameraError, cameraService } from "../../../services/camera";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { TestWorkflowService } from "../services/TestWorkflowService";
import type { CurrentStepResponse } from "../types/testWorkflowTypes";
import type { TestOrderSummaryDetail } from "../types/sampleSummaryTypes";
import { FinalResultBlock } from "./FinalResultBlock";

const order: TestOrderSummaryDetail = {
  testOrderId: 3, testCode: "COUNT", testDisplayName: "Count", sectionName: "Lab",
  specificationText: null, status: "ResultEntered", currentStep: "ResultEntered",
  isSuperseded: false, outsourcedToLab: null, cancelledAtStep: null, cancelledAtStage: null,
  locations: [{
    sampleLocationId: 19, locationKey: "loc-19", locationName: "Point 19",
    gradeClassification: null, alertLimit: null, actionLimit: null, specLimit: null,
    cfuResult: 7, calculatedResult: 7, reportedResult: "7 CFU", status: "WithinLimits",
    unit: "CFU", enteredByName: "Avery Analyst", enteredAt: "2030-05-10T14:00:00Z"
  }],
  incubations: [], countTestReadings: [], pathogenObservations: [], biochemicalResults: [],
  results: [], workflowHistory: [], analysis: null
};
const photo = {
  ...evidencePhotoFixture, countTestReadingId: null, sampleLocationId: 19, stepName: "Other recorded step"
};

function mount() {
  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter><FinalResultBlock order={order} samplePhotos={[photo]} readOnly={false} /></MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("uses the exact step supplied by the workflow for an added-later location upload", async () => {
  const user = userEvent.setup();
  vi.spyOn(TestWorkflowService, "getCurrentStep").mockResolvedValue({
    locationEntry: true, step: { stepName: "Location reading" }
  } as CurrentStepResponse);
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockRejectedValue(new CameraError("no-camera"));
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(new Blob());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue(photo);
  mount();
  await user.click(await screen.findByRole("button", { name: "Take / add photo" }));
  await user.upload(screen.getByLabelText("Choose file instead", { selector: "input" }), new File(["plate"], "plate.jpg", { type: "image/jpeg" }));
  await user.type(screen.getByRole("textbox", { name: "Reason for adding photo later" }), "Recorded after the reading");
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({
    target: { targetType: "Location", targetId: 19, stepName: "Location reading" }
  }));
});

it("shows saved location photos without an add action if the workflow cannot resolve the step", async () => {
  vi.spyOn(TestWorkflowService, "getCurrentStep").mockResolvedValue({ step: null } as CurrentStepResponse);
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockRejectedValue(new Error("Preview unavailable"));
  mount();
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
});

it("does not demand a late reason when uploading to an unentered location", async () => {
  const user = userEvent.setup();
  const unenteredOrder: TestOrderSummaryDetail = {
    ...order,
    status: "InProgress",
    currentStep: "Plate reading",
    locations: [{
      ...order.locations[0],
      cfuResult: null,
      calculatedResult: null,
      reportedResult: null,
      status: null,
      enteredByName: null,
      enteredAt: null
    }]
  };
  vi.spyOn(TestWorkflowService, "getCurrentStep").mockResolvedValue({
    locationEntry: true, step: { stepName: "Location reading" }
  } as CurrentStepResponse);
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockRejectedValue(new CameraError("no-camera"));
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(new Blob());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue(photo);
  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter><FinalResultBlock order={unenteredOrder} samplePhotos={[]} readOnly={false} /></MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
  await user.click(await screen.findByRole("button", { name: "Take / add photo" }));
  await user.upload(screen.getByLabelText("Choose file instead", { selector: "input" }), new File(["plate"], "plate.jpg", { type: "image/jpeg" }));
  expect(screen.queryByRole("textbox", { name: "Reason for adding photo later" })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({
    target: { targetType: "Location", targetId: 19, stepName: "Location reading" },
    addedLaterReason: undefined
  }));
});

it("renders unresolved historical pathogen observations as view-only and uploads with exact StepResult ID when present", async () => {
  const user = userEvent.setup();
  const historicalPhoto = {
    ...evidencePhotoFixture,
    id: 8,
    testOrderId: 3,
    countTestReadingId: null,
    sampleLocationId: null,
    workflowStepResultId: null,
    pendingTargetKey: null,
    stepName: "Historical Selective",
    caption: "Historical plate"
  };
  const pathogenOrder: TestOrderSummaryDetail = {
    ...order,
    locations: [],
    pathogenObservations: [
      {
        workflowStepResultId: null,
        stepName: "Historical Selective",
        stepOrder: 2,
        observation: "GrowthConforming",
        observedByName: "Avery Analyst",
        observedAt: "2030-05-10T14:00:00Z"
      },
      {
        workflowStepResultId: 44,
        stepName: "Current Selective",
        stepOrder: 3,
        observation: "NoGrowth",
        observedByName: "Avery Analyst",
        observedAt: "2030-05-10T14:15:00Z"
      }
    ]
  };
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockRejectedValue(new CameraError("no-camera"));
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(new Blob());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
  const upload = vi.spyOn(evidencePhotoService, "upload").mockResolvedValue({
    ...evidencePhotoFixture, id: 9, workflowStepResultId: 44, stepName: "Current Selective"
  });
  render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter><FinalResultBlock order={pathogenOrder} samplePhotos={[historicalPhoto]} readOnly={false} /></MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
  expect(await screen.findByRole("button", { name: "View photo Historical plate" })).toBeTruthy();
  const addButtons = screen.getAllByRole("button", { name: "Take / add photo" });
  expect(addButtons).toHaveLength(1);
  await user.click(addButtons[0]);
  await user.upload(screen.getByLabelText("Choose file instead", { selector: "input" }), new File(["plate"], "plate.jpg", { type: "image/jpeg" }));
  await user.type(screen.getByRole("textbox", { name: "Reason for adding photo later" }), "Recorded after the reading");
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({
    target: { targetType: "StepResult", targetId: 44 },
    addedLaterReason: "Recorded after the reading"
  }));
});
