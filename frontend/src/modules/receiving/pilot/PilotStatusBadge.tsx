import { Box, useTheme } from "@mui/material";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import ScheduleIcon from "@mui/icons-material/Schedule";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import HelpOutlineIcon from "@mui/icons-material/HelpOutlineOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import { useTranslation } from "../../../i18n";
import { statusLabel, statusTone, type StatusTone } from "../../../theme/statusTokens";
import { isKnownPilotStatus, type PilotStatusKind } from "./pilotHelpers";

function ToneIcon({ tone }: { tone: StatusTone }) {
  const sx = { fontSize: 14, flexShrink: 0 } as const;
  switch (tone) {
    case "notDetected":
      return <CheckCircleOutlineIcon sx={sx} aria-hidden="true" />;
    case "detected":
      return <CancelOutlinedIcon sx={sx} aria-hidden="true" />;
    case "inconclusive":
    case "action":
      return <WarningAmberIcon sx={sx} aria-hidden="true" />;
    case "info":
      return <InfoOutlinedIcon sx={sx} aria-hidden="true" />;
    case "purple":
    case "pale":
      return <ScheduleIcon sx={sx} aria-hidden="true" />;
    default:
      return <ScheduleIcon sx={sx} aria-hidden="true" />;
  }
}

/**
 * Renders a sample or laboratory section status with text + icon shape + semantic token.
 * Known statuses use exact backend enum values without collapsing distinct values.
 * "Closed" always uses a neutral tone and icon (never the approved tick).
 * Unknown statuses show the exact server text in a wrapping neutral outline.
 */
export function PilotStatusBadge({
  status,
  kind = "sample"
}: {
  status: string;
  kind?: PilotStatusKind;
}) {
  const theme = useTheme();
  const { t } = useTranslation(["common", "receiving"]);

  if (!isKnownPilotStatus(status, kind)) {
    return (
      <Box
        component="span"
        data-pilot-status-kind="unknown"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          px: 1,
          py: 0.125,
          borderRadius: 5,
          fontSize: 12,
          fontWeight: 600,
          lineHeight: 1.5,
          whiteSpace: "normal",
          overflowWrap: "anywhere",
          maxWidth: "100%",
          color: "text.secondary",
          bgcolor: "transparent",
          border: "1px solid",
          borderColor: "divider"
        }}
        title={t("receiving:pilot.summary.unknownStatusNote")}
      >
        <HelpOutlineIcon sx={{ fontSize: 14, flexShrink: 0 }} aria-hidden="true" />
        <span>{status}</span>
      </Box>
    );
  }

  if (status === "Closed") {
    const tokens = theme.custom.status.pending;
    return (
      <Box
        component="span"
        data-pilot-status-kind="known"
        data-pilot-status-tone="pending"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          px: 1,
          py: 0.125,
          borderRadius: 5,
          fontSize: 12,
          fontWeight: 600,
          lineHeight: 1.5,
          whiteSpace: "nowrap",
          color: tokens.text,
          bgcolor: tokens.bg,
          border: `1px solid ${tokens.border}`
        }}
      >
        <BlockOutlinedIcon sx={{ fontSize: 14, flexShrink: 0 }} aria-hidden="true" />
        <span>{statusLabel(status, t)}</span>
      </Box>
    );
  }

  const tone = statusTone(status);
  const tokens = theme.custom.status[tone];
  const label = statusLabel(status, t);

  return (
    <Box
      component="span"
      data-pilot-status-kind="known"
      data-pilot-status-tone={tone}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 1,
        py: 0.125,
        borderRadius: 5,
        fontSize: 12,
        fontWeight: 600,
        lineHeight: 1.5,
        whiteSpace: "nowrap",
        color: tokens.text,
        bgcolor: tokens.bg,
        border: `1px solid ${tokens.border}`
      }}
    >
      <ToneIcon tone={tone} />
      <span>{label}</span>
    </Box>
  );
}
