import {
  Button,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography
} from "@mui/material";
import { EmptyState } from "../../components/lab/EmptyState";
import { useTranslation } from "../../i18n";
import type { EmMarkerDto, EmMarkerReadingState } from "../../services/emAnalyticsService";
import { statusLabel } from "../../theme/statusTokens";
import { tableHeadSx } from "../../theme";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { EmMarkerStateBadge } from "./EmMarkerStateBadge";

interface FloorPlanListViewProps {
  markers: EmMarkerReadingState[];
  resolveTargetName: (marker: EmMarkerDto) => string;
  onSelectRoom: (roomId: number) => void;
  loading?: boolean;
}

export function FloorPlanListView({
  markers,
  resolveTargetName,
  onSelectRoom,
  loading = false
}: FloorPlanListViewProps) {
  const { t } = useTranslation("emAnalytics");
  const { t: tCommon } = useTranslation("common");

  if (!loading && markers.length === 0) {
    return <EmptyState title={t("floorPlan.listEmpty")} />;
  }

  return (
    <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
      <Table size="small" aria-label={t("floorPlan.listAria")}>
        <TableHead sx={tableHeadSx}>
          <TableRow>
            <TableCell>{t("floorPlan.columns.target")}</TableCell>
            <TableCell>{t("floorPlan.columns.kind")}</TableCell>
            <TableCell>{t("floorPlan.columns.state")}</TableCell>
            <TableCell>{t("floorPlan.columns.counts")}</TableCell>
            <TableCell>{t("floorPlan.columns.lastSampled")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {loading
            ? [0, 1, 2].map((i) => (
                <TableRow key={i}>
                  <TableCell colSpan={5}>
                    <Skeleton variant="text" />
                  </TableCell>
                </TableRow>
              ))
            : markers.map((entry) => {
                const name = resolveTargetName(entry.marker);
                const isRoom = entry.marker.roomId != null;
                return (
                  <TableRow key={entry.marker.id} hover>
                    <TableCell>
                      {isRoom ? (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => onSelectRoom(entry.marker.roomId!)}
                          sx={{ textTransform: "none", fontWeight: 600, p: 0, minWidth: 0 }}
                        >
                          {name}
                        </Button>
                      ) : (
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {name}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {isRoom ? t("floorPlan.targetKinds.room") : t("floorPlan.targetKinds.waterPoint")}
                    </TableCell>
                    <TableCell>
                      <EmMarkerStateBadge state={entry.state} />
                    </TableCell>
                    <TableCell>
                      {entry.counts.length === 0 ? (
                        "—"
                      ) : (
                        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
                          {entry.counts.map((c) => (
                            <Typography key={c.status} variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
                              {t("floorPlan.countEntry", {
                                status: statusLabel(c.status, tCommon),
                                count: c.count
                              })}
                            </Typography>
                          ))}
                        </Stack>
                      )}
                    </TableCell>
                    <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>
                      {entry.lastSampledAt ? formatDateTimeWithTimeZone(entry.lastSampledAt) : "—"}
                    </TableCell>
                  </TableRow>
                );
              })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
