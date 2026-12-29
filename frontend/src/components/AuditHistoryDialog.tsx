import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Box,
  Typography,
  Stack,
  useTheme
} from "@mui/material";
import HistoryIcon from "@mui/icons-material/History";
import { useTranslation } from "../i18n";
import { formatUtcDateTime } from "../utils/formatDate";
import { FloatingDialog } from "./FloatingDialog";
import { DialogBodySkeleton } from "./DialogBodySkeleton";
import { EmptyState } from "./lab/EmptyState";
import { getErrorMessage } from "../utils/errorMessage";
import { AuditSearchService } from "../modules/auditSearch/services/AuditSearchService";
import type { AuditLogItem } from "../modules/auditSearch/types/auditTypes";
import { ENTITY_DISPLAY_NAMES } from "../modules/auditSearch/types/auditTypes";
import { AuditActionBadge } from "../modules/auditSearch/components/AuditActionBadge";
import { AuditDiffViewer } from "../modules/auditSearch/components/AuditDiffViewer";
import { AuditRawJsonViewer } from "../modules/auditSearch/components/AuditRawJsonViewer";

interface AuditHistoryDialogProps {
  open: boolean;
  onClose: () => void;
  entityName: string;
  entityId: number | string | null;
  // What people call the record (its code or number); without it the title gives the record number only.
  recordName?: string | null;
  // Says what this history covers, where a record's related entries are kept elsewhere.
  note?: string;
}

interface AuditHistoryListProps {
  entityName: string;
  entityId: number | string | null;
  note?: string;
  // False while the window that holds the list is closed: nothing is read then.
  active?: boolean;
}

// The record's audit entries, in a window (AuditHistoryDialog) or on the record's own page.
export function AuditHistoryList({ entityName, entityId, note, active = true }: AuditHistoryListProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<AuditLogItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  // A failed load used to be stored as an empty list, so the dialog stated
  // "No audit log entries recorded" for a record whose trail simply could
  // not be fetched - a false statement about a GMP record.
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (active && entityId != null) {
      setLoading(true);
      setEntries(null);
      setError(null);
      AuditSearchService.getForEntity(entityName, entityId)
        .then((res) => setEntries(res))
        .catch((err) => setError(getErrorMessage(err, t("components.auditHistoryDialog.loadFailed"))))
        .finally(() => setLoading(false));
    }
  }, [active, entityName, entityId, reloadKey, t]);

  return (
    <>
      {note && <Typography variant="body2" sx={{ mb: 1.5 }}>{note}</Typography>}
      {loading || (entries === null && !error) ? (
        <DialogBodySkeleton blocks={5} blockHeight={32} />
      ) : error ? (
        <Alert
          severity="error"
          action={<Button color="inherit" size="small" onClick={() => setReloadKey((k) => k + 1)}>{t("actions.retry")}</Button>}
        >
          {error}
        </Alert>
      ) : !entries || entries.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon />}
          title={t("components.auditHistoryDialog.emptyTitle")}
          description={t("components.auditHistoryDialog.emptyDescription")}
        />
      ) : (
        // Newest first as the server returns them. Each entry answers who,
        // what (action + field changes) and when, in that order.
        <Stack component="ol" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {entries.map((entry) => (
            <Box
              component="li"
              key={entry.id}
              sx={{
                p: 2,
                bgcolor: "background.paper",
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: "divider"
              }}
            >
              {/* Event header: action, who, when */}
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  mb: 1.5,
                  flexWrap: "wrap",
                  gap: 1
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                  <AuditActionBadge action={entry.action} />
                  <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                    {entry.userName}
                  </Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary", fontFamily: "monospace" }}>
                    {t("components.auditHistoryDialog.userId", { id: entry.userId })}
                  </Typography>
                </Box>

                <Typography component="time" dateTime={entry.timestamp} sx={{ fontSize: 12.5, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                  {formatUtcDateTime(entry.timestamp, { seconds: true })}
                </Typography>
              </Box>

              {/* Why, when the change was saved with a reason */}
              {entry.reason && (
                <Typography variant="body2" sx={{ mb: 1.5, overflowWrap: "anywhere", whiteSpace: "pre-line" }}>
                  <Box component="span" sx={{ fontWeight: 600 }}>{t("components.auditHistoryDialog.reason")}</Box> {entry.reason}
                </Typography>
              )}

              {/* Field-level diff */}
              <Box sx={{ mb: 0.5 }}>
                <AuditDiffViewer
                  action={entry.action}
                  previousValue={entry.previousValue}
                  newValue={entry.newValue}
                  entityName={entityName}
                  compact={false}
                />
              </Box>

              {/* Collapsible raw data */}
              <Box>
                <AuditRawJsonViewer
                  previousValue={entry.previousValue}
                  newValue={entry.newValue}
                />
              </Box>
            </Box>
          ))}
        </Stack>
      )}
    </>
  );
}

export function AuditHistoryDialog({
  open,
  onClose,
  entityName,
  entityId,
  recordName,
  note
}: AuditHistoryDialogProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const friendlyEntity = ENTITY_DISPLAY_NAMES[entityName] ?? entityName;
  const trimmedName = recordName?.trim() || null;

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      titleSx={{ pb: 1.5, bgcolor: theme.custom.status.purple.bg }}
      title={
        <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <HistoryIcon sx={{ color: theme.palette.primary.main }} />
          <Typography component="span" variant="h6" sx={{ fontWeight: 700, color: theme.palette.primary.main }}>
            {trimmedName
              ? t("components.auditHistoryDialog.titleNamed", { entity: friendlyEntity, name: trimmedName, id: entityId })
              : t("components.auditHistoryDialog.title", { entity: friendlyEntity, id: entityId })}
          </Typography>
        </Box>
      }
      actions={
        <Button onClick={onClose} color="inherit">
          {t("actions.close")}
        </Button>
      }
    >
      <AuditHistoryList entityName={entityName} entityId={entityId} note={note} active={open} />
    </FloatingDialog>
  );
}
