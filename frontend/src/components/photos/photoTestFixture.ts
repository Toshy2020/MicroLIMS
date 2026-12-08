import type { EvidencePhotoItem } from "../../services/evidencePhotoService";

export const evidencePhotoFixture: EvidencePhotoItem = {
  id: 5, testOrderId: 3, mediaEvaluationId: null, countTestReadingId: 14,
  workflowStepResultId: null, sampleLocationId: null, mediaEvaluationChallengeId: null,
  pendingTargetKey: null, stepName: "Plate count", caption: "Reference plate",
  sha256: "a".repeat(64), sizeBytes: 5, contentType: "image/jpeg", deviceCapturedAtText: null,
  uploadedByUserId: 7, uploadedByName: "Avery Analyst", uploadedAtUtc: "2030-05-10T14:30:00Z",
  addedLater: true, addedLaterReason: "Replaced unclear recording",
  voidedAtUtc: null, voidedByUserId: null, voidedByName: null, voidReason: null
};
