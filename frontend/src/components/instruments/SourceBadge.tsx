import { Box, Tooltip, useTheme } from "@mui/material";
import SensorsIcon from "@mui/icons-material/Sensors";
import DocumentScannerOutlinedIcon from "@mui/icons-material/DocumentScannerOutlined";
import EditNoteIcon from "@mui/icons-material/EditNote";
import HelpOutlineIcon from "@mui/icons-material/HelpOutlineOutlined";
import { useTranslation } from "../../i18n";
import type { ValueProvenanceDto } from "../../services/instrumentService";
import type { StatusTone } from "../../theme/statusTokens";

export interface SourceBadgeProps {
  provenance?: ValueProvenanceDto | null;
  size?: "small" | "medium";
}

export function SourceBadge({ provenance, size = "small" }: SourceBadgeProps) {
  const { t } = useTranslation("instruments");
  const theme = useTheme();

  let tone: StatusTone = "pending";
  let label = t("sourceBadge.notRecorded");
  let icon = <HelpOutlineIcon sx={{ fontSize: size === "small" ? 13 : 15 }} aria-hidden="true" />;
  const tooltipParts: string[] = [];

  if (provenance?.source === "Instrument") {
    tone = "notDetected";
    label = t("sourceBadge.instrument");
    icon = <SensorsIcon sx={{ fontSize: size === "small" ? 13 : 15 }} aria-hidden="true" />;
    if (provenance.route) {
      const routeLabel = t(`sourceBadge.routes.${provenance.route}`, { defaultValue: provenance.route });
      tooltipParts.push(t("sourceBadge.tooltipRoute", { route: routeLabel }));
    }
    if (provenance.readingId != null) {
      tooltipParts.push(t("sourceBadge.tooltipReadingId", { id: provenance.readingId }));
    }
    if (provenance.equipmentId != null) {
      tooltipParts.push(t("sourceBadge.tooltipEquipmentId", { id: provenance.equipmentId }));
    }
  } else if (provenance?.source === "InstrumentOcr") {
    tone = "info";
    label = t("sourceBadge.instrumentOcr");
    icon = <DocumentScannerOutlinedIcon sx={{ fontSize: size === "small" ? 13 : 15 }} aria-hidden="true" />;
    if (provenance.equipmentId != null) {
      tooltipParts.push(t("sourceBadge.tooltipEquipmentId", { id: provenance.equipmentId }));
    }
  } else if (provenance?.source === "Manual") {
    tone = "action";
    label = t("sourceBadge.manual");
    icon = <EditNoteIcon sx={{ fontSize: size === "small" ? 14 : 16 }} aria-hidden="true" />;
    if (provenance.manualReason) {
      tooltipParts.push(t("sourceBadge.tooltipReason", { reason: provenance.manualReason }));
    }
    if (provenance.equipmentId != null) {
      tooltipParts.push(t("sourceBadge.tooltipEquipmentId", { id: provenance.equipmentId }));
    }
  }

  const customTokens = theme.custom?.status?.[tone];
  const tokens = customTokens ?? {
    bg: theme.palette.action.hover,
    text: theme.palette.text.primary,
    border: theme.palette.divider
  };
  const pill = (
    <Box
      component="span"
      data-testid="source-badge"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: size === "small" ? 0.875 : 1.125,
        py: size === "small" ? 0.125 : 0.25,
        borderRadius: 5,
        fontSize: size === "small" ? 11.5 : 12.5,
        fontWeight: 600,
        lineHeight: 1.4,
        whiteSpace: "nowrap",
        verticalAlign: "middle",
        color: tokens.text,
        bgcolor: tokens.bg,
        border: `1px solid ${tokens.border}`
      }}
    >
      {icon}
      <span>{label}</span>
    </Box>
  );

  if (tooltipParts.length === 0) {
    return pill;
  }

  return <Tooltip title={tooltipParts.join(" · ")}>{pill}</Tooltip>;
}
