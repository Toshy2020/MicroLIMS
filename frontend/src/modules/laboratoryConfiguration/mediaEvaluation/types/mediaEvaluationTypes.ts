import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";
import type { CryovialItem } from "../../cryovials/types/cryovialTypes";
import type { ValueProvenanceDto } from "../../../../services/instrumentService";

// Mirrors backend MicroLIMS.Application.DTOs.Responses (LaboratoryWorkResponses.cs):
// MediaResponse, MediaEvaluationResponse, MediaEvaluationChallengeResponse, IncubationResponse.
// Enums are serialised as strings (ApiJsonOptions).

export type EvaluationType = "GrowthPromotion" | "IndicationInhibition" | "EnrichmentCharacteristics";
export type EvaluationOutcome = "Conform" | "NonConform";
export type ChallengeRole = "Inhibition" | "Indication";
export type MediaEvaluationStatus = "Assigned" | "InProgress" | "Completed";
export type MediaStatus = "Prepared" | "Active" | "Expired" | "QuarantineFailed" | "Destroyed" | "OutOfStock";

export interface MediaAdditiveDto {
  kind: "StockLot" | "PreparedSolution";
  name: string;
  code: string;
  quantity: number;
  unit: string;
}

// MediaResponse. Scalar fields only; the nested autoclave equipment is not read by any screen.
export interface MediaLot {
  id: number;
  version?: number;
  materialId: number;
  material: MaterialItem | null;
  lotNumber: string;
  manufacturerLot: string;
  manufacturerName: string;
  totalWeight: number;
  totalWeightProvenance?: ValueProvenanceDto | null;
  totalVolume: string;
  autoclaveEquipmentId: number | null;
  autoclaveProgram: string;
  loadType: string;
  temperature: number;
  cycleTime: number;
  cycleNumber: number;
  ph: number;
  phProvenance?: ValueProvenanceDto | null;
  expiryDate: string;
  preparedAt: string;
  preparedByUserId: number;
  status: MediaStatus;
  approvalStatus: "PendingReview" | "Approved" | "Rejected";
  approvedByUserId: number | null;
  approvedAt: string | null;
  isReleasedForUse: boolean;
  isExpired?: boolean;
  additives?: MediaAdditiveDto[];
}

export interface MediaIncubation {
  id: number;
  testOrderId: number | null;
  stepNumber: number;
  stepName: string;
  startedAt: string;
  completedAt: string | null;
  completedByUserId: number | null;
  outcome: string | null;
  mediaId: number | null;
  incubatorEquipmentId: number | null;
  temperature: string | null;
  duration: string | null;
  expectedReadingAt: string | null;
  incubationStartUtc: string | null;
  incubationEndUtc: string | null;
  windowReceivedAtUtc: string | null;
  startedByUserId: number | null;
  parentIncubationId: number | null;
  stageNumber: number;
  isIncubationComplete: boolean;
}

export interface MediaEvaluationChallenge {
  id: number;
  version?: number;
  mediaEvaluationId: number;
  organismId: number;
  organism: { id: number; scientificName: string; atccNumber: string | null; commonName: string | null; description: string | null } | null;
  cryovialId: number | null;
  cryovial: CryovialItem | null;
  // The thawed vial (out of the cryovial batch) that supplied the organism;
  // null for challenges recorded before vial-level traceability.
  thawEventId: number | null;
  thawEvent: { id: number; cryovialId: number; thawedAt: string; thawedByUserId: number; notes: string | null; isExpired?: boolean } | null;
  lyophilizedDiskId: number | null;
  lyophilizedDisk: MaterialItem | null;
  challengeRole: ChallengeRole | null;
  initialInoculum: string;
  incubationId: number | null;
  incubation: MediaIncubation | null;
  oldMediaCount: number | null;
  newMediaCount: number | null;
  recoveryPercent: number | null;
  referenceMediaId: number | null;
  referenceMedia: MediaLot | null;
  referenceMediaLabel: string | null;
  growthObserved: boolean | null;
  observedDescription: string | null;
  expectedDescription: string | null;
  isTurbid: boolean | null;
  outcome: EvaluationOutcome | null;
  readAt: string | null;
  readByUserId: number | null;
  isReadyToRead?: boolean;
  earliestReadingAt?: string | null;
}

// A vial already thawed that a challenge can use (GET .../thawed-vials).
export interface ThawedVialOption {
  thawEventId: number;
  cryovialId: number;
  cryovialCode: string;
  thawedAt: string;
  thawedByUserId: number;
  thawedByName: string;
  notes: string | null;
  usedInMediaLots: string[];
}

export interface MediaEvaluationDetail {
  id: number;
  mediaId: number;
  media: MediaLot | null;
  evaluationType: EvaluationType;
  status: MediaEvaluationStatus;
  outcome: EvaluationOutcome | null;
  assignedAt: string;
  completedAt: string | null;
  completedByUserId: number | null;
  challenges: MediaEvaluationChallenge[];
}

// Body of POST /media-evaluations/challenges/{id}/result (RecordResultHttpRequest).
export interface RecordResultPayload {
  oldMediaCount?: number;
  newMediaCount?: number;
  referenceMediaId?: number | null;
  referenceMediaLabel?: string | null;
  growthObserved?: boolean;
  observedDescription?: string;
  manualConform?: boolean;
  isTurbid?: boolean;
}

// Per-challenge input state held by the workflow screens (raw select/text values).
export interface ChallengeFormState {
  incubatorEquipmentId?: number | string;
  oldMediaCount?: string;
  newMediaCount?: string;
  referenceFreeText?: boolean;
  // The prior lot the user chose, and the one the page put on screen first. Kept as lots, so a later read of the
  // list cannot change what is shown and sent.
  referenceMedia?: MediaLot;
  referenceDefault?: MediaLot;
  referenceMediaLabel?: string;
  growthObserved?: string;
  observedDescription?: string;
  manualConform?: string;
  isTurbid?: string;
}
