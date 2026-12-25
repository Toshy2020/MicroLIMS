import {
  Drawer,
  Box,
  Typography,
  IconButton,
  Chip,
  Button,
  useTheme
} from "@mui/material";
import { useId, type ReactNode } from "react";
import CloseIcon from "@mui/icons-material/Close";
import PersonIcon from "@mui/icons-material/Person";
import HistoryIcon from "@mui/icons-material/History";
import EventNoteIcon from "@mui/icons-material/EventNote";
import TimelineIcon from "@mui/icons-material/Timeline";
import CodeIcon from "@mui/icons-material/Code";
import { formatUtcDateTime } from "../../../utils/formatDate";
import type { AuditLogItem } from "../types/auditTypes";
import { ENTITY_DISPLAY_NAMES } from "../types/auditTypes";
import { AuditDiffViewer } from "./AuditDiffViewer";
import { AuditTraceabilityChain } from "./AuditTraceabilityChain";
import { AuditRawJsonViewer } from "./AuditRawJsonViewer";
import { useTranslation } from "../../../i18n";

interface Props {
  open: boolean;
  event: AuditLogItem | null;
  onClose: () => void;
  onViewRecordHistory: (entityName: string, entityId: string | number) => void;
  // Names the panel as a modal dialog for screen readers.
  labelled?: boolean;
  // Actions on this entry, shown under the header.
  actions?: ReactNode;
}

const ACTION_COLORS: Record<string, "success" | "warning" | "error" | "default"> = {
  Create: "success",
  Update: "warning",
  Delete: "error"
};

export function AuditEventDrawer({
  open,
  event,
  onClose,
  onViewRecordHistory,
  labelled = false,
  actions
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation("auditSearch");
  const titleId = useId();
  if (!event) return null;

  const friendlyEntity = ENTITY_DISPLAY_NAMES[event.entityName] ?? event.entityName;

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      slotProps={{
        paper: {
          ...(labelled ? { role: "dialog", "aria-modal": true, "aria-labelledby": titleId } : {}),
          sx: {
            width: { xs: "100%", sm: 540, md: 580 },
            p: 0,
            boxShadow: theme.palette.mode === "dark" ? "-4px 0 20px rgba(0,0,0,0.4)" : "-4px 0 20px rgba(0,0,0,0.08)"
          }
        }
      }}
    >
      {/* Header */}
      <Box
        sx={{
          p: 2.5,
          bgcolor: theme.custom.status.purple.bg,
          borderBottom: "1px solid",
          borderColor: theme.custom.status.purple.border,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start"
        }}
      >
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5, flexWrap: "wrap" }}>
            <Typography id={labelled ? titleId : undefined} variant="h6" sx={{ fontWeight: 700, color: theme.palette.primary.main }}>
              {t("drawer.title", { id: event.id })}
            </Typography>
            <Chip
              label={event.action.toUpperCase()}
              size="small"
              color={ACTION_COLORS[event.action] ?? "default"}
              sx={{ fontWeight: 700, fontSize: 12 }}
            />
          </Box>
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
            {friendlyEntity} · ID: <span style={{ fontFamily: "monospace" }}>{event.entityId}</span>
          </Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.25 }}>
            {t("drawer.timestamp", { time: formatUtcDateTime(event.timestamp) })}
          </Typography>
        </Box>

        <IconButton aria-label={t("drawer.closeAria")} size="small" onClick={onClose} sx={{ color: "text.secondary" }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      {actions && (
        <Box sx={{ px: 2.5, py: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>{actions}</Box>
      )}

      {/* Drawer Body */}
      <Box sx={{ p: 2.5, overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
        {/* SECTION 1 — User Identity */}
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
            <PersonIcon sx={{ fontSize: 18, color: "primary.main" }} />
            <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary" }}>
              {t("drawer.userIdentity")}
            </Typography>
          </Box>
          <Box
            sx={{
              p: 2,
              bgcolor: "background.default",
              borderRadius: 1.5,
              border: "1px solid",
              borderColor: "divider"
            }}
          >
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: "text.primary" }}>
              {event.userName}
            </Typography>
            <Typography sx={{ fontSize: 12, color: "primary.main", fontWeight: 600 }}>
              {event.userCurrentRole ? t("results.currentRole", { role: event.userCurrentRole }) : t("results.userFallback")}
            </Typography>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5, fontFamily: "monospace" }}>
              {t("drawer.userId", { id: event.userId })} {event.userUsername ? `(${event.userUsername})` : ""}
            </Typography>
          </Box>
        </Box>

        {/* SECTION 2 — Changed Fields (Diff) */}
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
            <EventNoteIcon sx={{ fontSize: 18, color: "primary.main" }} />
            <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary" }}>
              {t("drawer.changedInline")}
            </Typography>
          </Box>
          <AuditDiffViewer
            action={event.action}
            previousValue={event.previousValue}
            newValue={event.newValue}
            entityName={event.entityName}
            compact={false}
          />
        </Box>

        {/* SECTION 3 — Record Traceability */}
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
            <TimelineIcon sx={{ fontSize: 18, color: "primary.main" }} />
            <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary" }}>
              {t("drawer.traceability")}
            </Typography>
          </Box>
          <AuditTraceabilityChain
            auditLogId={event.id}
            entityName={event.entityName}
            entityId={event.entityId}
            onOpenEntityHistory={onViewRecordHistory}
          />
        </Box>

        {/* SECTION 4 — Raw Stored Audit Values */}
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
            <CodeIcon sx={{ fontSize: 18, color: "primary.main" }} />
            <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary" }}>
              {t("drawer.rawStorage")}
            </Typography>
          </Box>
          <AuditRawJsonViewer
            previousValue={event.previousValue}
            newValue={event.newValue}
          />
        </Box>

        {/* Action button */}
        <Box sx={{ pt: 1, pb: 2 }}>
          <Button
            fullWidth
            variant="outlined"
            startIcon={<HistoryIcon />}
            onClick={() => onViewRecordHistory(event.entityName, event.entityId)}
            sx={{ textTransform: "none", fontWeight: 600 }}
          >
            {t("drawer.viewHistory", { entity: event.entityName, id: event.entityId })}
          </Button>
        </Box>
      </Box>
    </Drawer>
  );
}
