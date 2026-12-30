import { Box, Chip, Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { SectionTitle } from "../../../components/SectionTitle";
import { AuditChanges, AuditDetails } from "../components/AuditChanges";
import { actionText, categoryText } from "../auditWords";
import type { DocumentAuditItemDto } from "../types/documentControlTypes";

export type AuditState =
  | { kind: "loading" }
  | { kind: "ready"; logs: DocumentAuditItemDto[] }
  | { kind: "refused"; reason: string }
  | { kind: "failed" };

export function HistoryTab({ audit, onRetry }: { audit: AuditState; onRetry: () => void }) {
  const { t } = useTranslation("documentControl");

  if (audit.kind === "refused") {
    return (
      <Paper variant="outlined" sx={{ p: 2 }}>
        <SectionTitle flush>{t("detail.history.title")}</SectionTitle>
        <Typography sx={{ fontWeight: 700 }}>{t("detail.history.refused")}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("detail.history.whoSees")}</Typography>
        {audit.reason && <Typography variant="body2" sx={{ mt: 1 }}>{audit.reason}</Typography>}
      </Paper>
    );
  }
  if (audit.kind === "failed") return <LoadErrorAlert message={t("detail.history.loadError")} onRetry={onRetry} />;

  const logs = audit.kind === "ready" ? audit.logs : [];
  const actor = (log: DocumentAuditItemDto) => log.userName || log.systemProcessName || t("common.system");
  const columns: RegisterColumn<DocumentAuditItemDto>[] = [
    { key: "timestamp", label: t("detail.audit.columns.timestamp"), render: (log) => formatUtcDateTime(log.timestamp) },
    {
      key: "userName",
      label: t("dashboard.recentAudit.columns.user"),
      render: (log) => (
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
          {actor(log)}
          {log.actorType === "System" && <Chip label={t("detail.audit.auto")} size="small" variant="outlined" />}
        </Box>
      )
    },
    {
      key: "action",
      label: t("dashboard.recentAudit.columns.action"),
      render: (log) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
          {log.actionCategory && <Chip label={categoryText(log.actionCategory, t)} size="small" variant="outlined" />}
          {log.sourceContext && (
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
              {t("detail.audit.ctx", { context: log.sourceContext })}
            </Typography>
          )}
          <AuditDetails log={log} />
        </Box>
      )
    },
    { key: "reason", label: t("dashboard.recentAudit.columns.reason"), render: (log) => log.reason || "—" },
    { key: "changes", label: t("dashboard.recentAudit.columns.changes"), render: (log) => <AuditChanges changes={log.changes} /> }
  ];

  return (
    <RegisterTable
      columns={columns}
      rows={logs}
      getRowId={(log) => log.id}
      loading={audit.kind === "loading"}
      label={t("detail.history.title")}
      empty={{ title: t("detail.history.empty") }}
      renderPhoneCard={(log) => (
        <Stack spacing={0.25}>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>{formatUtcDateTime(log.timestamp)} · {actor(log)}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
          <Typography variant="body2">{log.reason || "—"}</Typography>
          <AuditChanges changes={log.changes} />
          <AuditDetails log={log} />
        </Stack>
      )}
    />
  );
}
