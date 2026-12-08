import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { evidencePhotoFixture } from "../../../../components/photos/photoTestFixture";
import { i18n } from "../../../../i18n";
import { resetDraftDb } from "../../../../services/drafts/draftTestUtils";
import { evidencePhotoService } from "../../../../services/evidencePhotoService";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { photoQueue } from "../../../../services/photoQueue";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { CryovialService } from "../../cryovials/services/CryovialService";
import { MediaEvaluationService } from "../../mediaEvaluation/services/MediaEvaluationService";
import type { MediaEvaluationDetail } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import { MediaEvaluationWorkflowDialog } from "./MediaEvaluationWorkflowDialog";

const plate = new File(["plate"], "plate.jpg", { type: "image/jpeg" });

function makeEvaluation(status: MediaEvaluationDetail["status"] = "InProgress"): MediaEvaluationDetail {
  return {
    id: 31,
    mediaId: 100,
    media: {
      id: 100,
      materialId: 5,
      material: {
        id: 5,
        code: "TSA",
        name: "Tryptic Soy Agar",
        sectionId: 4,
        categoryId: 1,
        categoryName: "Media",
        unit: "g",
        quantityRemaining: 100,
        minimumStock: 10,
        status: "Active",
        isActive: true
      } as unknown as NonNullable<MediaEvaluationDetail["media"]>["material"],
      lotNumber: "LOT-31",
      manufacturerLot: "ML-1",
      manufacturerName: "Vendor",
      totalWeight: 100,
      totalVolume: "500 mL",
      autoclaveEquipmentId: null,
      autoclaveProgram: "Std",
      loadType: "Liquid",
      temperature: 121,
      cycleTime: 15,
      cycleNumber: 1,
      ph: 7.2,
      expiryDate: "2031-01-01T00:00:00Z",
      preparedAt: "2030-05-01T00:00:00Z",
      preparedByUserId: 1,
      status: "Prepared",
      approvalStatus: "PendingReview",
      approvedByUserId: null,
      approvedAt: null,
      isReleasedForUse: false
    },
    evaluationType: "IndicationInhibition",
    status,
    outcome: null,
    assignedAt: "2030-05-01T00:00:00Z",
    completedAt: status === "Completed" ? "2030-05-02T00:00:00Z" : null,
    completedByUserId: null,
    challenges: [
      {
        id: 88,
        mediaEvaluationId: 31,
        organismId: 2,
        organism: { id: 2, scientificName: "E. coli", atccNumber: "8739", commonName: null, description: null },
        cryovialId: 9,
        cryovial: {
          id: 9,
          code: "CRYO-9",
          organismId: 2,
          approvalStatus: "Approved",
          isDestroyed: false,
          expiryDate: "2032-01-01T00:00:00Z"
        } as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"],
        thawEventId: null,
        thawEvent: null,
        lyophilizedDiskId: null,
        lyophilizedDisk: null,
        challengeRole: "Inhibition",
        initialInoculum: "10-100 CFU",
        incubationId: null,
        incubation: null,
        oldMediaCount: null,
        newMediaCount: null,
        recoveryPercent: null,
        referenceMediaId: null,
        referenceMedia: null,
        referenceMediaLabel: null,
        growthObserved: null,
        observedDescription: null,
        expectedDescription: null,
        isTurbid: null,
        outcome: status === "Completed" ? "Conform" : null,
        readAt: null,
        readByUserId: null
      }
    ]
  };
}

function mountDialog() {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <MediaEvaluationWorkflowDialog open evaluationId={31} onClose={vi.fn()} onUpdated={vi.fn()} />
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
  vi.spyOn(CryovialService, "getAll").mockResolvedValue([]);
  vi.spyOn(masterDataOptions, "getEquipment").mockResolvedValue([]);
  vi.spyOn(evidencePhotoService, "listByTarget").mockResolvedValue([
    { ...evidencePhotoFixture, mediaEvaluationChallengeId: 88, countTestReadingId: null }
  ]);
  vi.spyOn(evidencePhotoService, "fetchThumbBlob").mockResolvedValue(plate);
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

it("shows a settings error with Retry on failure and reveals Photo required once retried", async () => {
  const user = userEvent.setup();
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(makeEvaluation("InProgress"));
  const getSettings = vi.spyOn(evidencePhotoService, "getMediaEvaluationPhotoSettings")
    .mockRejectedValueOnce(new Error("Settings offline"))
    .mockResolvedValueOnce([
      { sectionId: 4, sectionName: "Micro Lab", evaluationType: "IndicationInhibition", photoRequired: true, version: 1 }
    ]);

  mountDialog();
  const settingsAlert = (await screen.findByText(
    "Photo requirements could not be loaded. Retry to see whether photos are required."
  )).closest('[role="alert"]');
  expect(settingsAlert).toBeTruthy();
  expect(screen.queryByText("Photo required")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Photo required")).toBeTruthy();
  expect(getSettings).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.queryByText(/Photo requirements could not be loaded/)).toBeNull());
});

it("locks photo actions and queued Retry when evaluation is Completed or TestWorkflow.Execute is missing", async () => {
  const target = { targetType: "MediaChallenge" as const, targetId: 88 };
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });
  vi.spyOn(evidencePhotoService, "getMediaEvaluationPhotoSettings").mockResolvedValue([]);
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(makeEvaluation("Completed"));

  const completed = mountDialog();
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
  completed.unmount();

  localStorage.setItem("microlims_permissions", JSON.stringify(["Media.Prepare"]));
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(makeEvaluation("InProgress"));
  mountDialog();
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
});
