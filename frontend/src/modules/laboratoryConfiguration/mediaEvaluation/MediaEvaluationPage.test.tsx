import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { evidencePhotoFixture } from "../../../components/photos/photoTestFixture";
import { i18n } from "../../../i18n";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { photoQueue } from "../../../services/photoQueue";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { CryovialService } from "../cryovials/services/CryovialService";
import { MediaEvaluationPage } from "./MediaEvaluationPage";
import { MediaEvaluationRecordPage } from "./MediaEvaluationRecordPage";
import { MediaEvaluationService } from "./services/MediaEvaluationService";
import type { MediaEvaluationDetail } from "./types/mediaEvaluationTypes";

const plate = new File(["plate"], "plate.jpg", { type: "image/jpeg" });

function makeEvaluation(status: MediaEvaluationDetail["status"] = "InProgress"): MediaEvaluationDetail {
  return {
    id: 41,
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
      lotNumber: "LOT-41",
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
    evaluationType: "EnrichmentCharacteristics",
    status,
    outcome: null,
    assignedAt: "2030-05-01T00:00:00Z",
    completedAt: status === "Completed" ? "2030-05-02T00:00:00Z" : null,
    completedByUserId: null,
    challenges: [
      {
        id: 99,
        mediaEvaluationId: 41,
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
        challengeRole: null,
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

function mountPage() {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/laboratory-configuration/media-evaluation"]}>
          <AuthProvider>
            <Routes>
              <Route path="/laboratory-configuration/media-evaluation" element={<MediaEvaluationPage />} />
              <Route path="/laboratory-configuration/media-evaluation/:id" element={<MediaEvaluationRecordPage />} />
            </Routes>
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
    { ...evidencePhotoFixture, mediaEvaluationChallengeId: 99, countTestReadingId: null }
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

it("shows a settings error with Retry on failure and shows Photo required once settings recover", async () => {
  const user = userEvent.setup();
  const evalItem = makeEvaluation("InProgress");
  vi.spyOn(MediaEvaluationService, "getAll").mockResolvedValue([evalItem]);
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(evalItem);
  const getSettings = vi.spyOn(evidencePhotoService, "getMediaEvaluationPhotoSettings")
    .mockRejectedValueOnce(new Error("Settings offline"))
    .mockResolvedValueOnce([
      { sectionId: 4, sectionName: "Micro Lab", evaluationType: "EnrichmentCharacteristics", photoRequired: true, version: 1 }
    ]);

  mountPage();
  await user.click(await screen.findByText("LOT-41"));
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

it("locks photo editing and queued Retry when evaluation is Completed or TestWorkflow.Execute is missing", async () => {
  const user = userEvent.setup();
  const target = { targetType: "MediaChallenge" as const, targetId: 99 };
  await photoQueue.enqueue({ userId: 7, target, file: plate, fileName: plate.name, contentType: plate.type });
  vi.spyOn(evidencePhotoService, "getMediaEvaluationPhotoSettings").mockResolvedValue([]);

  const completedEval = makeEvaluation("Completed");
  vi.spyOn(MediaEvaluationService, "getAll").mockResolvedValue([completedEval]);
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(completedEval);
  const first = mountPage();
  await user.click(await screen.findByText("LOT-41"));
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
  first.unmount();

  localStorage.setItem("microlims_permissions", JSON.stringify(["Media.Prepare"]));
  const openEval = makeEvaluation("InProgress");
  vi.spyOn(MediaEvaluationService, "getAll").mockResolvedValue([openEval]);
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(openEval);
  mountPage();
  await user.click(await screen.findByText("LOT-41"));
  expect(await screen.findByRole("button", { name: "View photo Reference plate" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take / add photo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void photo" })).toBeNull();
  expect(await screen.findByRole("button", { name: "Retry" })).toHaveProperty("disabled", true);
});

it("N3: does not request cryovials when lacking Cryovials.Manage and explains at the source field", async () => {
  const user = userEvent.setup();
  const getCryovials = vi.spyOn(CryovialService, "getAll").mockClear();
  const unassignedEval = makeEvaluation("InProgress");
  unassignedEval.challenges[0].cryovialId = null;
  unassignedEval.challenges[0].cryovial = null;
  unassignedEval.challenges[0].lyophilizedDiskId = null;
  unassignedEval.challenges[0].lyophilizedDisk = null;
  vi.spyOn(MediaEvaluationService, "getAll").mockResolvedValue([unassignedEval]);
  vi.spyOn(MediaEvaluationService, "getById").mockResolvedValue(unassignedEval);
  vi.spyOn(MediaEvaluationService, "getThawedVials").mockResolvedValue([]);
  vi.spyOn(evidencePhotoService, "getMediaEvaluationPhotoSettings").mockResolvedValue([]);

  mountPage();
  await user.click(await screen.findByText("LOT-41"));
  expect(getCryovials).not.toHaveBeenCalled();
  expect(await screen.findByText(/permission to manage reference cryovials/i)).toBeTruthy();
});
