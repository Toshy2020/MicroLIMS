import { Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { RegisterTable } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { SectionTitle } from "../../../components/SectionTitle";
import { AuditChanges, AuditDetails } from "../components/AuditChanges";
import { auditActor, auditColumns } from "../components/auditColumns";
import { actionText } from "../auditWords";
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

  return (
    <RegisterTable
      columns={auditColumns(t)}
      rows={logs}
      getRowId={(log) => log.id}
      loading={audit.kind === "loading"}
      label={t("detail.history.title")}
      empty={{ title: t("detail.history.empty") }}
      renderPhoneCard={(log) => (
        <Stack spacing={0.25}>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>{formatUtcDateTime(log.timestamp)} · {auditActor(log, t)}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
          <Typography variant="body2">{log.reason || "—"}</Typography>
          <AuditChanges changes={log.changes} />
          <AuditDetails log={log} />
        </Stack>
      )}
    />
  );
}
