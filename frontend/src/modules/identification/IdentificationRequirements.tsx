import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Skeleton } from "@mui/material";
import { isAxiosError } from "axios";
import { useTranslation } from "../../i18n";
import { identificationService } from "../../services/identificationService";

export function IdentificationRequirements({ sampleId, revision }: { sampleId: number; revision: number }) {
  const { t } = useTranslation("identification");
  const [retryCount, setRetryCount] = useState(0);
  const [result, setResult] = useState<{
    sampleId: number;
    revision: number;
    retryCount: number;
    count?: number;
    error?: string;
  }>();
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    void identificationService.getRequirements(sampleId, controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setResult({ sampleId, revision, retryCount, count: rows.length });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            sampleId, revision, retryCount,
            error: isAxiosError<{ message?: string }>(error) ? error.response?.data.message ?? "" : ""
          });
        }
      }
    );
    return () => controller.abort();
  }, [sampleId, revision, retryCount]);

  if (result?.sampleId !== sampleId || result.revision !== revision || result.retryCount !== retryCount) {
    return <Skeleton aria-label={t("loadingRequirements")} role="status" />;
  }
  if (result.error !== undefined) {
    return (
      <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
        {result.error || t("requirementsError")}
      </Alert>
    );
  }
  if (!result.count) return null;
  return <Alert severity="info" role="status">{t("openRequirements", { count: result.count })}</Alert>;
}
