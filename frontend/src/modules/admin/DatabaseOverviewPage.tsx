import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Box, Paper, Stack, Typography } from "@mui/material";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { DetailTable, type DetailColumn } from "../../components/lab";
import { PageHeader } from "../../components/PageHeader";
import { TableSkeleton } from "../../components/TableSkeleton";
import {
  DatabaseOverviewService,
  type BackupRun,
  type DatabaseOverview
} from "./services/DatabaseOverviewService";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import type { TFunction } from "i18next";
import { i18n, useTranslation } from "../../i18n";
import { formatCount } from "../../utils/formatCount";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });

// A successful backup this recent counts as current. Presentation only: the
// backend reports the run, and this decides how the status is coloured.
export const BACKUP_FRESH_WINDOW_MS = 24 * 60 * 60 * 1000;

export type BackupStatusTone = "success" | "warning";

export function backupStatusTone(backup: BackupRun | null, now: Date): BackupStatusTone {
  if (!backup || !backup.succeeded) return "warning";
  const finished = new Date(backup.finishedAtUtc).getTime();
  return now.getTime() - finished <= BACKUP_FRESH_WINDOW_MS ? "success" : "warning";
}

function backupMessage(backup: BackupRun | null, now: Date, t: TFunction<"admin">): string {
  if (!backup) return t("dbOverview.noBackup");
  if (!backup.succeeded) return t("dbOverview.backupFailed", { time: formatDateTimeWithTimeZone(backup.finishedAtUtc), error: backup.error ?? t("dbOverview.unknownError") });
  const ageHours = (now.getTime() - new Date(backup.finishedAtUtc).getTime()) / 3600000;
  const when = `${formatDateTimeWithTimeZone(backup.finishedAtUtc)} (${backup.fileName})`;
  return ageHours <= 24
    ? t("dbOverview.backupOk", { when })
    : t("dbOverview.backupOld", { when });
}

function formatRows(value: number | null, notAnalyzed: string): string {
  return value === null ? notAnalyzed : formatCount(value);
}

export function DatabaseOverviewPage() {
  const { t } = useTranslation("admin");
  const [overview, setOverview] = useState<DatabaseOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRequest = useRef(0);

  const load = useCallback(() => {
    const request = ++loadRequest.current;
    setLoading(true);
    setError(null);
    DatabaseOverviewService.get()
      .then((data) => {
        if (request === loadRequest.current) setOverview(data);
      })
      .catch((err: unknown) => {
        const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        if (request === loadRequest.current) setError(message ?? tl("dbOverview.loadError"));
      })
      .finally(() => {
        if (request === loadRequest.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => {
      loadRequest.current += 1;
    };
  }, [load]);

  const tableColumns: DetailColumn<DatabaseOverview["topTables"][number]>[] = [
    { key: "table", label: t("dbOverview.table"), render: (tbl) => `${tbl.schema}.${tbl.name}` },
    { key: "totalSize", label: t("dbOverview.totalSize"), numeric: true, render: (tbl) => tbl.totalSizePretty },
    { key: "estimatedRows", label: t("dbOverview.estimatedRows"), numeric: true, render: (tbl) => formatRows(tbl.estimatedRows, t("dbOverview.notAnalyzed")) }
  ];

  return (
    <>
      <PageHeader title={t("dbOverview.title")} subtitle={t("dbOverview.subtitle")} />

      {error && <LoadErrorAlert message={error} onRetry={load} />}
      {loading && <TableSkeleton rows={6} cols={3} />}

      {overview && (
        <Stack spacing={2}>
          <Box component="section" aria-label={t("dbOverview.size")}>
            <SectionTitle>{t("dbOverview.size")}</SectionTitle>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h5" component="p" sx={{ fontVariantNumeric: "tabular-nums" }}>{overview.databaseSizePretty}</Typography>
              <Typography variant="body2" color="text.secondary">{t("dbOverview.bytes", { bytes: formatCount(overview.databaseSizeBytes) })}</Typography>
            </Paper>
          </Box>

          <Alert severity={backupStatusTone(overview.latestBackup, new Date()) === "success" ? "success" : "warning"}>
            {backupMessage(overview.latestBackup, new Date(), t)}
          </Alert>

          <Box component="section" aria-label={t("dbOverview.largestTables")}>
            <SectionTitle>{t("dbOverview.largestTables")}</SectionTitle>
            <DetailTable
              label={t("dbOverview.largestTables")}
              columns={tableColumns}
              rows={overview.topTables}
              getRowId={(tbl) => `${tbl.schema}.${tbl.name}`}
              hover={false}
            />
          </Box>
        </Stack>
      )}
    </>
  );
}
