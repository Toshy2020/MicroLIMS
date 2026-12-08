import { AxiosError } from "axios";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PhotoRecordingContext } from "../../../components/photos/PhotoRecordingContext";
import { evidencePhotoFixture } from "../../../components/photos/photoTestFixture";
import { i18n } from "../../../i18n";
import { CameraError, cameraService } from "../../../services/camera";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import { photoQueue } from "../../../services/photoQueue";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { CurrentStepResponse } from "../types/testWorkflowTypes";
import { CompletedStepPhotos } from "./CompletedStepPhotos";

const plate = new File(["plate"], "plate.jpg", { type: "image/jpeg" });

function makeCurrent(status = "ResultEntered"): CurrentStepResponse {
  return {
    testOrderId: 10,
    status,
    biochemicalSourcePlateResultId: null,
    step: null,
    stepNumber: null,
    totalSteps: 1,
    testName: "TAMC",
    workflowType: "CountTest",
    sampleContext: {
      sampleName: "Product A",
      batchNumber: "B1",
      controlNumber: "C1",
      reason: null,
      systemReferenceNumber: "FP-10",
      sampleType: "FinishedProduct"
    },
    incubationLock: null,
    previousSteps: [],
    allStepsComplete: true,
    finalResult: "10 CFU/g",
    allSteps: [{ stepOrder: 1, stepName: "Plate count" }],
    completedSteps: [
      {
        stepOrder: 1,
        stepName: "Plate count",
        stepType: "PlateCount",
        isFinalStep: true,
        outcome: "WithinLimits",
        observedAt: "2030-05-10T14:00:00Z",
        reportedResult: "10 CFU/g",
        calculatedResult: 10,
        status: "WithinLimits",
        countReadingId: 55
      }
    ]
  };
}

function mount(
  current: CurrentStepResponse,
  context: { locked?: boolean; timeZone?: string } = {}
) {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <PhotoRecordingContext.Provider value={context}>
              <CompletedStepPhotos current={current} />
            </PhotoRecordingContext.Provider>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

beforeEach(async () => {
  await resetDraftDb();
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_token", "test-session");
  localStorage.setItem("microlims_permissions", JSON.stringify(["TestWorkflow.Execute"]));
  vi.spyOn(evidencePhotoService, "listByTarget").mockResolvedValue([evidencePhotoFixture]);
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(plate);
  vi.spyOn(evidencePhotoService, "fetchDisplayBlob").mockResolvedValue(plate);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:plate");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("locks add, void, and queued Retry when the order is Approved, sample is locked via context, or permission is missing", async () => {
  const target = { targetType: "CountReading" as const, targetId: 55 };
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });

  const view1 = mount(makeCurrent("Approved"));
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
  view1.unmount();

  const view2 = mount(makeCurrent("ResultEntered"), { locked: true });
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
  view2.unmount();

  localStorage.setItem("microlims_permissions", JSON.stringify(["Samples.View"]));
  mount(makeCurrent("ResultEntered"), { locked: false });
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
});

it("keeps add and queued Retry enabled on an open order and surfaces server section-closed refusals", async () => {
  const user = userEvent.setup();
  const target = { targetType: "CountReading" as const, targetId: 55 };
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });
  vi.spyOn(cameraService, "listCameras").mockResolvedValue([]);
  vi.spyOn(cameraService, "startCamera").mockRejectedValue(new CameraError("no-camera"));
  const refusal = "Photos cannot be added or voided after the laboratory section has been approved or closed.";
  vi.spyOn(evidencePhotoService, "upload").mockRejectedValue(
    Object.assign(new AxiosError("Conflict"), { response: { status: 409, data: { message: refusal } } })
  );

  mount(makeCurrent("ResultEntered"));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(retry).toHaveProperty("disabled", false);
  await user.click(retry);
  expect(await screen.findByText(`Upload failed: ${refusal}`)).toBeTruthy();
  expect(await photoQueue.listForUser(7)).toMatchObject([{ state: "failed", rejectReason: refusal }]);

  await user.click(screen.getByRole("button", { name: "Take / add photo" }));
  await user.upload(screen.getByLabelText("Choose file instead", { selector: "input" }), plate);
  await user.type(screen.getByRole("textbox", { name: "Reason for adding photo later" }), "Section closed on server");
  await user.click(await screen.findByRole("button", { name: "Use & upload" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Take or add plate photo" }));
  expect((await dialog.findByRole("alert")).textContent).toContain(refusal);
});

it("passes the configured lab time zone to PhotoViewer and labels UTC explicitly when none is provided", async () => {
  const user = userEvent.setup();
  const zoned = mount(makeCurrent("Approved"), { timeZone: "Africa/Cairo" });
  await user.click(await screen.findByRole("button", { name: "View photo Reference plate" }));
  let viewer = within(await screen.findByRole("dialog"));
  expect(viewer.getByText(/Recorded at \(lab time\)/)).toBeTruthy();
  expect(viewer.getByText(/17:30 EEST/)).toBeTruthy();
  await user.click(viewer.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  zoned.unmount();

  mount(makeCurrent("Approved"));
  await user.click(await screen.findByRole("button", { name: "View photo Reference plate" }));
  viewer = within(await screen.findByRole("dialog"));
  expect(viewer.getByText(/Recorded at \(UTC\)/)).toBeTruthy();
  expect(viewer.getByText(/UTC$/)).toBeTruthy();
});
