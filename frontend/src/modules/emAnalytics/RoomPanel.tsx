import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Divider,
  Drawer,
  IconButton,
  Link as MuiLink,
  List,
  ListItem,
  ListItemText,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { APP_ROUTES } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmFloraReport,
  type EmGradeDto,
  type EmRoomPanel
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { EmMarkerStateBadge } from "./EmMarkerStateBadge";

interface RoomPanelProps {
  roomId: number | null;
  from: string;
  to: string;
  grades: EmGradeDto[];
  onClose: () => void;
}

export function RoomPanel({ roomId, from, to, grades, onClose }: RoomPanelProps) {
  const { t } = useTranslation("emAnalytics");
  const [panel, setPanel] = useState<EmRoomPanel | null>(null);
  const [flora, setFlora] = useState<EmFloraReport | null>(null);
  const [floraError, setFloraError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (roomId == null) {
      setPanel(null);
      setFlora(null);
      setFloraError(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setFloraError(null);
    Promise.allSettled([
      emAnalyticsService.getRoomPanel(roomId, from, to, controller.signal),
      emAnalyticsService.getFlora({ roomId, from, to }, controller.signal)
    ]).then(([panelOutcome, floraOutcome]) => {
      if (controller.signal.aborted) return;
      if (panelOutcome.status === "rejected") {
        setPanel(null);
        setFlora(null);
        setFloraError(null);
        setError(getErrorMessage(panelOutcome.reason, t("roomPanel.loadError")));
        setLoading(false);
        return;
      }
      setPanel(panelOutcome.value);
      if (floraOutcome.status === "fulfilled") {
        setFlora(floraOutcome.value);
        setFloraError(null);
      } else {
        setFlora(null);
        setFloraError(getErrorMessage(floraOutcome.reason, t("roomPanel.floraLoadError")));
      }
      setLoading(false);
    });
    return () => controller.abort();
  }, [roomId, from, to, attempt, t]);

  const gradeName =
    panel?.gradeId != null
      ? grades.find((g) => g.id === panel.gradeId)?.name ?? `#${panel.gradeId}`
      : t("roomPanel.unmappedGrade");

  return (
    <Drawer
      anchor="right"
      open={roomId != null}
      onClose={onClose}
      slotProps={{ paper: { sx: { width: { xs: "100%", sm: 480 }, p: 2.5 } } }}
    >
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
          <Box>
            <Typography variant="h6" component="h2">
              {panel?.name ?? t("roomPanel.title")}
            </Typography>
            {panel && (
              <Typography variant="body2" color="text.secondary">
                {t("roomPanel.gradeLabel", { grade: gradeName })}
              </Typography>
            )}
          </Box>
          <IconButton aria-label={t("roomPanel.close")} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Stack>

        <Divider />

        {loading && (
          <Stack spacing={1}>
            <Skeleton variant="rounded" height={40} />
            <Skeleton variant="rounded" height={120} />
          </Stack>
        )}

        {error && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>
                {t("common.retry")}
              </Button>
            }
          >
            {error}
          </Alert>
        )}

        {!loading && !error && panel && (
          <>
            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t("roomPanel.latestResults")}
              </Typography>
              {panel.latestResults.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("roomPanel.noResults")}
                </Typography>
              ) : (
                <Table size="small" aria-label={t("roomPanel.latestResults")}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t("roomPanel.columns.testCode")}</TableCell>
                      <TableCell>{t("roomPanel.columns.result")}</TableCell>
                      <TableCell>{t("roomPanel.columns.state")}</TableCell>
                      <TableCell>{t("roomPanel.columns.sampledAt")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {panel.latestResults.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.testCode}</TableCell>
                        <TableCell>{r.reportedResult ?? "—"}</TableCell>
                        <TableCell>
                          <EmMarkerStateBadge state={r.state} />
                        </TableCell>
                        <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>
                          {formatDateTimeWithTimeZone(r.sampledAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t("roomPanel.openExcursions")}
              </Typography>
              {panel.openExcursions.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("roomPanel.noExcursions")}
                </Typography>
              ) : (
                <List dense disablePadding>
                  {panel.openExcursions.map((exc) => (
                    <ListItem key={exc.id} disableGutters>
                      <MuiLink component={Link} to={`${APP_ROUTES.OOS_TRACKING}/${exc.id}`} underline="hover">
                        {exc.number}
                      </MuiLink>
                    </ListItem>
                  ))}
                </List>
              )}
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t("roomPanel.openDeviations")}
              </Typography>
              {panel.deviations.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("roomPanel.noDeviations")}
                </Typography>
              ) : (
                <List dense disablePadding>
                  {panel.deviations.map((devId) => (
                    <ListItem key={devId} disableGutters>
                      <MuiLink component={Link} to={APP_ROUTES.MONITORING_PLAN} underline="hover">
                        {t("roomPanel.deviationLink", { id: devId })}
                      </MuiLink>
                    </ListItem>
                  ))}
                </List>
              )}
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle2" gutterBottom>
                {t("roomPanel.recentFlora")}
              </Typography>
              {floraError ? (
                <Alert severity="warning">{floraError}</Alert>
              ) : flora ? (
                <Stack spacing={1}>
                  <Typography variant="caption" color="text.secondary">
                    {flora.note || t("flora.identifiedOnlyNote")}
                  </Typography>
                  {flora.groups.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      {t("roomPanel.noFlora")}
                    </Typography>
                  ) : (
                    <List dense disablePadding>
                      {flora.groups.map((g) => (
                        <ListItem key={`${g.level}:${g.name}`} disableGutters>
                          <ListItemText
                            primary={t("roomPanel.floraItem", {
                              name: g.name,
                              level: t(`flora.levels.${g.level}`, { defaultValue: g.level }),
                              count: g.count
                            })}
                          />
                        </ListItem>
                      ))}
                    </List>
                  )}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {t("roomPanel.noFlora")}
                </Typography>
              )}
            </Box>
          </>
        )}
      </Stack>
    </Drawer>
  );
}
