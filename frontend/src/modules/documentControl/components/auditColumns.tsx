import { Box, Chip, Link, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import type { TFunction } from "i18next";
import type { RegisterColumn } from "../../../components/lab";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { actionText, categoryText, recordTypeText } from "../auditWords";
import type { DocumentAuditItemDto } from "../types/documentControlTypes";
import { AuditChanges, AuditDetails } from "./AuditChanges";

export const auditActor = (log: DocumentAuditItemDto, t: TFunction) => log.userName || log.systemProcessName || t("common.system");

/** The record an event is about: the document and revision by their own numbers, where the event has them. */
export function AuditRecord({ log }: { log: DocumentAuditItemDto }) {
  const { documentCode, revisionNumber, documentMasterId } = log;
  return documentCode && documentMasterId ? (
    <Link component={RouterLink} to={`/document-control/documents/${documentMasterId}`}
      sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}>
      {revisionNumber ? `${documentCode} · ${revisionNumber}` : documentCode}
    </Link>
  ) : null;
}

/** The history table of the record page and of the audit trail page. */
export function auditColumns(t: TFunction, options: { record?: boolean } = {}): RegisterColumn<DocumentAuditItemDto>[] {
  const record: RegisterColumn<DocumentAuditItemDto> = {
    key: "record",
    label: t("audit.columns.record"),
    render: (log) => (
      <Box>
        <AuditRecord log={log} />
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
          {recordTypeText(log.entityName, t)}{log.entityId ? ` ${log.entityId}` : ""}
        </Typography>
      </Box>
    )
  };
  return [
    {
      key: "timestamp",
      label: t("detail.audit.columns.timestamp"),
      render: (log) => (
        <Box sx={{ fontVariantNumeric: "tabular-nums" }}>
          {formatUtcDateTime(log.timestamp)}
          {options.record && (
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontFamily: monospaceFontFamily }}>
              {log.eventUid ? log.eventUid.substring(0, 16) : `#${log.id}`}
            </Typography>
          )}
        </Box>
      )
    },
    {
      key: "userName",
      label: t("dashboard.recentAudit.columns.user"),
      render: (log) => (
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
          {auditActor(log, t)}
          {log.actorType === "System" && <Chip label={t("detail.audit.auto")} size="small" variant="outlined" />}
        </Box>
      )
    },
    ...(options.record ? [record] : []),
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
}
