import { useEffect, useState } from "react";
import { Alert, Stack } from "@mui/material";
import { isAxiosError } from "axios";
import { useParams } from "react-router-dom";
import { useTranslation } from "../../../i18n";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { EmptyState, LabPage } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../components/TableSkeleton";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { getErrorMessage } from "../../../utils/errorMessage";
import { PreviewTable } from "./PreviewTable";
import { reportBuilderService, type ReportSnapshot } from "./reportBuilderService";

function Snapshot({ id }: { id: string }) {
  const { t } = useTranslation("reports");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportSnapshot | "missing" | { error: string }>();
  const valid = /^\d+$/.test(id) && Number(id) > 0 && Number(id) <= 2147483647;
  const result = valid ? state : "missing";
  const snapshot = result && result !== "missing" && "reportName" in result ? result : null;
  const title = snapshot?.reportName ?? t("snapshot.title");
  useBreadcrumb(result ? title : null);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void reportBuilderService.snapshot(id, controller.signal).then(data => {
      if (!controller.signal.aborted) setState(data);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setState(isAxiosError(error) && error.response?.status === 404
          ? "missing" : { error: getErrorMessage(error, t("snapshot.loadFailed")) });
      }
    });
    return () => controller.abort();
  }, [attempt, id, t, valid]);

  return (
    <LabPage title={title} subtitle={snapshot ? t("snapshot.runTime", {
      time: formatDateTimeWithTimeZone(snapshot.runAtUtc, { timeZone: snapshot.timeZoneId, seconds: true }),
      zone: snapshot.timeZoneId
    }) : undefined}>
      {!result ? <TableSkeleton /> : result === "missing"
        ? <EmptyState title={t("snapshot.missing")} />
        : "error" in result ? <LoadErrorAlert message={result.error} onRetry={() => {
          setState(undefined);
          setAttempt(attempt + 1);
        }} /> : <Stack spacing={2}>
          {result.removedFields.length > 0 && (
            <Alert severity="warning">
              {result.removedFields.map(field => <div key={field}>{t("builder.removedField", { field })}</div>)}
            </Alert>
          )}
          {result.specUnreadable
            ? <LoadErrorAlert message={t("builder.unreadable")} />
            : <PreviewTable result={result} pageSize={25} />}
        </Stack>}
    </LabPage>
  );
}

export default function SnapshotPage() {
  const { id = "" } = useParams();
  return <Snapshot key={id} id={id} />;
}
