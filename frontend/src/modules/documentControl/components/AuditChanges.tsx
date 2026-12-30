import { Box, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { fieldText, shownChanges, valueText } from "../auditWords";
import type { DocumentAuditItemDto } from "../types/documentControlTypes";

const line = { display: "block", overflowWrap: "anywhere" } as const;

/** What an audit event changed, in plain words. Internal ids are left to the full details. */
export function AuditChanges({ changes }: { changes: DocumentAuditItemDto["changes"] }) {
  const { t } = useTranslation("documentControl");
  const shown = shownChanges(changes);
  if (shown.length === 0) return <>—</>;
  return (
    <Box>
      {shown.map((change, index) => (
        <Typography key={index} variant="caption" sx={line}>
          {fieldText(change.fieldName, t)}: {valueText(change.fieldName, change.previousValue, t)} → {valueText(change.fieldName, change.newValue, t)}
        </Typography>
      ))}
    </Box>
  );
}

/** The event exactly as recorded: its code and every field with its stored name and value. */
export function AuditDetails({ log }: { log: DocumentAuditItemDto }) {
  const { t } = useTranslation("documentControl");
  return (
    <Box component="details" sx={{ "& > summary": { cursor: "pointer", fontSize: 12, minHeight: { xs: 44, sm: 24 }, display: "flex", alignItems: "center", color: "primary.main" } }}>
      <summary>{t("auditWords.allFields")}</summary>
      <Typography variant="caption" sx={{ ...line, fontFamily: monospaceFontFamily }}>{log.actionCode || log.action}</Typography>
      {(log.changes ?? []).map((change, index) => (
        <Typography key={index} variant="caption" sx={{ ...line, fontFamily: monospaceFontFamily }}>
          {change.fieldName}: {change.previousValue ?? "null"} → {change.newValue ?? "null"}
        </Typography>
      ))}
    </Box>
  );
}
