import { useCallback, useEffect, useState } from "react";
import {
  signatureRequestService,
  type PostDecisionChangeKind,
  type SampleChangeApprovalPreview
} from "../../services/signatureRequestService";

export function useSampleChangeApproval(
  enabled: boolean,
  sampleId: number | undefined | null,
  kind: PostDecisionChangeKind,
  sectionId?: number | null
) {
  const [preview, setPreview] = useState<SampleChangeApprovalPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const reload = useCallback(() => {
    setReloadCount((c) => c + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !sampleId) {
      setPreview(null);
      setLoading(false);
      setError(false);
      return;
    }

    const abort = new AbortController();
    setLoading(true);
    setError(false);
    signatureRequestService
      .getSampleChangeApproval(sampleId, kind, sectionId, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) {
          setPreview(data);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setError(true);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) {
          setLoading(false);
        }
      });

    return () => abort.abort();
  }, [enabled, sampleId, kind, sectionId, reloadCount]);

  return { preview, loading, error, reload };
}
