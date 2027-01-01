import type { TFunction } from "i18next";
import type {
  ChallengeFormState,
  EvaluationType,
  MediaEvaluationChallenge,
  RecordResultPayload
} from "./types/mediaEvaluationTypes";

const WHOLE_NUMBER_RE = /^\d+$/;

export interface ChallengeValidationErrors {
  oldMediaCount?: string;
  newMediaCount?: string;
  resultChoice?: string;
  observedDescription?: string;
}

// A prior lot is what is on screen once one was chosen or shown; until then, the text field is.
export function referenceModeOf(form: ChallengeFormState): "linked" | "freetext" {
  if (form.referenceFreeText === true) return "freetext";
  if (form.referenceFreeText === false) return "linked";
  return form.referenceDefault ? "linked" : "freetext";
}

// Changed from what the page put there by itself.
export function isReferenceChanged(form: ChallengeFormState): boolean {
  if (form.referenceMediaLabel) return true;
  if (form.referenceMedia && form.referenceMedia.id !== form.referenceDefault?.id) return true;
  return form.referenceFreeText === true && Boolean(form.referenceDefault);
}

export function buildChallengeResultPayload(
  evaluationType: EvaluationType,
  challenge: MediaEvaluationChallenge,
  form: ChallengeFormState,
  t: TFunction<"labConfig">
): { payload: RecordResultPayload | null; errors: ChallengeValidationErrors } {
  const errors: ChallengeValidationErrors = {};
  const payload: RecordResultPayload = {};

  if (evaluationType === "GrowthPromotion") {
    const oldRaw = (form.oldMediaCount ?? "").trim();
    const newRaw = (form.newMediaCount ?? "").trim();
    if (!oldRaw) errors.oldMediaCount = t("mediaEvaluation.record.validation.countRequired");
    else if (!WHOLE_NUMBER_RE.test(oldRaw)) errors.oldMediaCount = t("mediaEvaluation.record.validation.countInvalid");
    if (!newRaw) errors.newMediaCount = t("mediaEvaluation.record.validation.countRequired");
    else if (!WHOLE_NUMBER_RE.test(newRaw)) errors.newMediaCount = t("mediaEvaluation.record.validation.countInvalid");

    if (errors.oldMediaCount || errors.newMediaCount) {
      return { payload: null, errors };
    }

    payload.oldMediaCount = Number(oldRaw);
    payload.newMediaCount = Number(newRaw);
    if (referenceModeOf(form) === "linked") {
      // Exactly the lot the field shows.
      const refId = form.referenceMedia?.id ?? form.referenceDefault?.id;
      payload.referenceMediaId = refId ?? null;
      payload.referenceMediaLabel = null;
    } else {
      payload.referenceMediaId = null;
      payload.referenceMediaLabel = (form.referenceMediaLabel ?? "").trim();
    }
    return { payload, errors };
  }

  if (evaluationType === "IndicationInhibition" && challenge.challengeRole === "Inhibition") {
    if (!form.growthObserved) {
      return { payload: null, errors: { resultChoice: t("mediaEvaluation.record.validation.choiceRequired") } };
    }
    payload.growthObserved = form.growthObserved === "yes";
    return { payload, errors };
  }

  if (evaluationType === "IndicationInhibition" && challenge.challengeRole === "Indication") {
    if (!(form.observedDescription ?? "").trim()) {
      errors.observedDescription = t("mediaEvaluation.record.validation.descriptionRequired");
    }
    if (!form.manualConform) {
      errors.resultChoice = t("mediaEvaluation.record.validation.choiceRequired");
    }
    if (errors.observedDescription || errors.resultChoice) {
      return { payload: null, errors };
    }
    payload.observedDescription = form.observedDescription ?? "";
    payload.manualConform = form.manualConform === "conform";
    return { payload, errors };
  }

  if (evaluationType === "EnrichmentCharacteristics") {
    if (!form.isTurbid) {
      return { payload: null, errors: { resultChoice: t("mediaEvaluation.record.validation.choiceRequired") } };
    }
    payload.isTurbid = form.isTurbid === "yes";
    return { payload, errors };
  }

  return { payload, errors };
}
