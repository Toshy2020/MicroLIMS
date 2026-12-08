import { apiClient, ifMatch, type UserBoundRequest } from "./apiClient";

export type MediaEvaluationType =
  | "GrowthPromotion"
  | "IndicationInhibition"
  | "EnrichmentCharacteristics";

export type PhotoTarget =
  | { targetType: "CountReading"; targetId: number }
  | { targetType: "StepResult"; targetId: number }
  | { targetType: "Location"; targetId: number; stepName?: string | null }
  | { targetType: "MediaChallenge"; targetId: number }
  | {
      targetType: "Pending";
      testOrderId: number;
      stepName: string;
      sampleLocationId?: number | null;
      plateKey?: string | null;
    };

export interface EvidencePhotoItem {
  id: number;
  testOrderId: number | null;
  mediaEvaluationId: number | null;
  countTestReadingId: number | null;
  workflowStepResultId: number | null;
  sampleLocationId: number | null;
  mediaEvaluationChallengeId: number | null;
  pendingTargetKey: string | null;
  stepName: string | null;
  caption: string | null;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  deviceCapturedAtText: string | null;
  uploadedByUserId: number;
  uploadedByName: string;
  uploadedAtUtc: string;
  addedLater: boolean;
  addedLaterReason: string | null;
  voidedAtUtc: string | null;
  voidedByUserId: number | null;
  voidedByName: string | null;
  voidReason: string | null;
}

export interface MediaEvaluationPhotoSettingItem {
  sectionId: number;
  sectionName: string;
  evaluationType: MediaEvaluationType;
  photoRequired: boolean;
  version: number | null;
}

export interface UpdateMediaEvaluationPhotoSettingPayload {
  sectionId?: number | null;
  evaluationType: MediaEvaluationType;
  photoRequired: boolean;
}

function buildTargetQueryParams(target: PhotoTarget): Record<string, string | number> {
  switch (target.targetType) {
    case "CountReading":
    case "StepResult":
    case "MediaChallenge":
      return { targetType: target.targetType, targetId: target.targetId };
    case "Location":
      return {
        targetType: target.targetType,
        targetId: target.targetId,
        ...(target.stepName ? { stepName: target.stepName } : {})
      };
    case "Pending":
      return {
        targetType: target.targetType,
        testOrderId: target.testOrderId,
        stepName: target.stepName,
        ...(target.sampleLocationId != null ? { sampleLocationId: target.sampleLocationId } : {}),
        ...(target.plateKey ? { plateKey: target.plateKey } : {})
      };
  }
}

function appendTargetToFormData(formData: FormData, target: PhotoTarget): void {
  formData.append("targetType", target.targetType);
  switch (target.targetType) {
    case "CountReading":
    case "StepResult":
    case "MediaChallenge":
      formData.append("targetId", String(target.targetId));
      break;
    case "Location":
      formData.append("targetId", String(target.targetId));
      if (target.stepName) {
        formData.append("stepName", target.stepName);
      }
      break;
    case "Pending":
      formData.append("testOrderId", String(target.testOrderId));
      formData.append("stepName", target.stepName);
      if (target.sampleLocationId != null) {
        formData.append("sampleLocationId", String(target.sampleLocationId));
      }
      if (target.plateKey) {
        formData.append("plateKey", target.plateKey);
      }
      break;
  }
}

export const evidencePhotoService = {
  async listByTarget(target: PhotoTarget, signal?: AbortSignal): Promise<EvidencePhotoItem[]> {
    const res = await apiClient.get("/evidence-photos", {
      params: buildTargetQueryParams(target),
      signal
    });
    return res.data.data as EvidencePhotoItem[];
  },

  async listForSample(sampleId: number, signal?: AbortSignal): Promise<EvidencePhotoItem[]> {
    const res = await apiClient.get(`/evidence-photos/sample/${sampleId}`, { signal });
    return res.data.data as EvidencePhotoItem[];
  },

  async upload(params: {
    target: PhotoTarget;
    file: Blob;
    fileName: string;
    caption?: string;
    deviceCapturedAtText?: string;
    addedLaterReason?: string;
    expectedUserId?: number;
  }): Promise<EvidencePhotoItem> {
    const formData = new FormData();
    formData.append("file", params.file, params.fileName);
    appendTargetToFormData(formData, params.target);
    if (params.caption && params.caption.trim()) {
      formData.append("caption", params.caption.trim());
    }
    if (params.deviceCapturedAtText && params.deviceCapturedAtText.trim()) {
      formData.append("deviceCapturedAtText", params.deviceCapturedAtText.trim());
    }
    if (params.addedLaterReason && params.addedLaterReason.trim()) {
      formData.append("addedLaterReason", params.addedLaterReason.trim());
    }
    const config = {
      headers: { "Content-Type": "multipart/form-data" },
      expectedUserId: params.expectedUserId
    } satisfies UserBoundRequest & { headers: Record<string, string> };
    const res = await apiClient.post("/evidence-photos", formData, config);
    return res.data.data as EvidencePhotoItem;
  },

  async voidPhoto(photoId: number, reason: string): Promise<EvidencePhotoItem> {
    const res = await apiClient.post(`/evidence-photos/${photoId}/void`, { reason });
    return res.data.data as EvidencePhotoItem;
  },

  async fetchThumbBlob(photoId: number, signal?: AbortSignal): Promise<Blob> {
    const res = await apiClient.get(`/evidence-photos/${photoId}/thumb`, {
      responseType: "blob",
      signal
    });
    return res.data as Blob;
  },

  async fetchDisplayBlob(photoId: number, signal?: AbortSignal): Promise<Blob> {
    const res = await apiClient.get(`/evidence-photos/${photoId}/display`, {
      responseType: "blob",
      signal
    });
    return res.data as Blob;
  },

  async downloadOriginal(photoId: number, fallbackFileName?: string): Promise<void> {
    const res = await apiClient.get(`/evidence-photos/${photoId}/original`, {
      responseType: "blob"
    });
    const disposition = res.headers?.["content-disposition"] as string | undefined;
    const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
    const fileName = match?.[1] ? decodeURIComponent(match[1]) : fallbackFileName ?? `evidence-photo-${photoId}.jpg`;

    const objectUrl = window.URL.createObjectURL(res.data as Blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = fileName;
    a.click();
    window.URL.revokeObjectURL(objectUrl);
  },

  async getMediaEvaluationPhotoSettings(sectionId?: number, signal?: AbortSignal): Promise<MediaEvaluationPhotoSettingItem[]> {
    const res = await apiClient.get("/masterdata/media-evaluation-photo-settings", {
      params: sectionId !== undefined ? { sectionId } : undefined,
      signal
    });
    return res.data.data as MediaEvaluationPhotoSettingItem[];
  },

  async updateMediaEvaluationPhotoSetting(
    payload: UpdateMediaEvaluationPhotoSettingPayload,
    version?: number | null
  ): Promise<MediaEvaluationPhotoSettingItem> {
    const res = await apiClient.put(
      "/masterdata/media-evaluation-photo-settings",
      payload,
      ifMatch(version)
    );
    return res.data.data as MediaEvaluationPhotoSettingItem;
  }
};
