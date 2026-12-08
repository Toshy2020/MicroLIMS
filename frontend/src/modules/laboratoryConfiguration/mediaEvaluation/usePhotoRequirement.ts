import { useEffect, useState } from "react";
import { evidencePhotoService, type MediaEvaluationPhotoSettingItem } from "../../../services/evidencePhotoService";

export function usePhotoRequirement(sectionId: number | undefined, evaluationType: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ sectionId: number; attempt: number; settings: MediaEvaluationPhotoSettingItem[] | null }>();

  useEffect(() => {
    if (sectionId == null) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    void evidencePhotoService.getMediaEvaluationPhotoSettings(sectionId, controller.signal).then((settings) => {
      if (!controller.signal.aborted) setResult({ sectionId, attempt, settings });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ sectionId, attempt, settings: null });
    });
    return () => controller.abort();
  }, [sectionId, attempt]);

  const settings = result && result.sectionId === sectionId && result.attempt === attempt ? result.settings : undefined;
  return {
    required: settings?.some((s) => s.evaluationType === evaluationType && s.sectionId === sectionId && s.photoRequired),
    loading: sectionId != null && settings === undefined,
    failed: settings === null,
    retry: () => setAttempt((value) => value + 1)
  };
}
