import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import RateReviewOutlinedIcon from "@mui/icons-material/RateReviewOutlined";
import RemoveCircleOutlinedIcon from "@mui/icons-material/RemoveCircleOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { Pill } from "../../components/StatusBadge";
import { useTranslation } from "../../i18n";
import type { EmMarkerState } from "../../services/emAnalyticsService";
import { EM_MARKER_STATE_TOKENS, type EmMarkerIconKey } from "../../theme/statusTokens";

function StateIcon({ iconKey }: { iconKey: EmMarkerIconKey }) {
  const sx = { fontSize: 15, flexShrink: 0 };
  switch (iconKey) {
    case "within":
      return <CheckCircleOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-within" />;
    case "overdue":
      return <ScheduleOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-overdue" />;
    case "needsReview":
      return <RateReviewOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-needsReview" />;
    case "alert":
      return <WarningAmberOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-alert" />;
    case "action":
      return <ErrorOutlineOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-action" />;
    case "adverseTrend":
      return <TrendingUpIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-adverseTrend" />;
    default:
      return <RemoveCircleOutlinedIcon sx={sx} aria-hidden="true" data-testid="em-state-icon-noData" />;
  }
}

/**
 * Displays an EM marker or reading state with colour token, icon, and text label
 * (WCAG 2.2 AA: never conveys state by colour alone). Thin adapter over shared Pill.
 */
export function EmMarkerStateBadge({ state }: { state: EmMarkerState }) {
  const { t } = useTranslation("emAnalytics");
  const meta = EM_MARKER_STATE_TOKENS[state];

  return (
    <Pill tone={meta.tone} icon={<StateIcon iconKey={meta.iconKey} />}>
      {t(`states.${state}`)}
    </Pill>
  );
}
