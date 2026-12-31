import { Box, Typography } from "@mui/material";
import { ToneBadge } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";
import type { StatusTone } from "../../../theme/statusTokens";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import type { TrainingMatrixCellDto } from "../types/trainingMatrixTypes";

const TONES: Record<string, StatusTone> = {
  Qualified: "notDetected",
  Pending: "info",
  Overdue: "detected",
  TrainedOnSupersededOnly: "inconclusive"
};

/** One person and one document: the server's state in words and an icon, with its date. */
export function TrainingCellBadge({ status, count }: { status: string; count?: number }) {
  const { t } = useTranslation("documentControl");
  const label = t(`trainingMatrix.statuses.${status}`, { defaultValue: status });
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
      {count !== undefined && <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>{count}</Typography>}
      <ToneBadge tone={TONES[status] ?? "pending"} label={label} />
    </Box>
  );
}

export function TrainingCell({ cell }: { cell: TrainingMatrixCellDto }) {
  const { t } = useTranslation("documentControl");
  if (cell.cellStatus === "NotAssigned") {
    return <Typography variant="body2" sx={{ color: "text.secondary" }}>— {t("trainingMatrix.statuses.NotAssigned")}</Typography>;
  }
  const note = cell.acknowledgedAtUtc
    ? t("trainingMatrix.acknowledged", { date: formatUtcDateTime(cell.acknowledgedAtUtc) })
    : cell.cellStatus === "TrainedOnSupersededOnly"
      ? t("trainingMatrix.earlierRead")
      : cell.dueDateUtc
        ? t("trainingMatrix.due", { date: formatLabCalendarDate(cell.dueDateUtc) })
        : null;
  return (
    <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 0.25 }}>
      <TrainingCellBadge status={cell.cellStatus} />
      {note && <Typography variant="caption" sx={{ color: "text.secondary" }}>{note}</Typography>}
    </Box>
  );
}
