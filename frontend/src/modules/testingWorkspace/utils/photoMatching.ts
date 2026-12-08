import type { EvidencePhotoItem } from "../../../services/evidencePhotoService";
import type {
  BiochemicalResultDetail,
  CountTestReadingDetail,
  PathogenObservationDetail,
  SampleLocationDetail,
  TestOrderSummaryDetail
} from "../types/sampleSummaryTypes";

export function matchCountReadingPhotos(
  photos: EvidencePhotoItem[],
  reading: CountTestReadingDetail
): EvidencePhotoItem[] {
  if (reading.id == null) return [];
  return photos.filter((p) => p.countTestReadingId === reading.id);
}

export function matchBiochemicalPhotos(
  photos: EvidencePhotoItem[],
  bio: BiochemicalResultDetail
): EvidencePhotoItem[] {
  if (bio.id == null) return [];
  return photos.filter((p) => p.workflowStepResultId === bio.id);
}

export function matchPathogenObservationPhotos(
  photos: EvidencePhotoItem[],
  order: TestOrderSummaryDetail,
  obs: PathogenObservationDetail
): EvidencePhotoItem[] {
  return photos.filter(
    (p) =>
      (obs.workflowStepResultId != null && p.workflowStepResultId === obs.workflowStepResultId) ||
      (p.testOrderId === order.testOrderId &&
        p.stepName === obs.stepName &&
        p.sampleLocationId == null &&
        p.pendingTargetKey == null)
  );
}

export function matchLocationPhotos(
  photos: EvidencePhotoItem[],
  loc: SampleLocationDetail
): EvidencePhotoItem[] {
  if (loc.sampleLocationId == null) return [];
  return photos.filter(
    (p) => p.sampleLocationId === loc.sampleLocationId && p.countTestReadingId == null
  );
}

export function countReadingsWithPhotos(
  testOrders: TestOrderSummaryDetail[],
  photos: EvidencePhotoItem[]
): { withPhotos: number; total: number } {
  let withPhotos = 0;
  let total = 0;

  for (const order of testOrders) {
    for (const r of order.countTestReadings) {
      total += 1;
      if (matchCountReadingPhotos(photos, r).some((p) => !p.voidedAtUtc)) {
        withPhotos += 1;
      }
    }
    for (const p of order.pathogenObservations) {
      total += 1;
      if (matchPathogenObservationPhotos(photos, order, p).some((ph) => !ph.voidedAtUtc)) {
        withPhotos += 1;
      }
    }
    for (const b of order.biochemicalResults) {
      total += 1;
      if (matchBiochemicalPhotos(photos, b).some((ph) => !ph.voidedAtUtc)) {
        withPhotos += 1;
      }
    }
    for (const l of order.locations) {
      total += 1;
      if (matchLocationPhotos(photos, l).some((ph) => !ph.voidedAtUtc)) {
        withPhotos += 1;
      }
    }
  }

  return { withPhotos, total };
}
