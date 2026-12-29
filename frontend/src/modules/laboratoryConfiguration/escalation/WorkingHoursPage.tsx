import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormHelperText,
  Link as MuiLink,
  Paper,
  Skeleton,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { toast } from "sonner";
import { i18n, useTranslation } from "../../../i18n";
import { TimeField24 } from "../../../components/TimeField24";
import { LabPage } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { SectionTitle } from "../../../components/SectionTitle";
import { DraftGuard } from "../../../components/DraftGuard";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { Pill } from "../../../components/StatusBadge";
import { APP_ROUTES } from "../../../routes/routes";
import { mergeReloadedFields } from "../conflictMerge";
import { getErrorMessage } from "../../../utils/errorMessage";
import { errorsByField, errorsByRow } from "../../../utils/fieldErrors";
import {
  type DayOfWeekName,
  type UpdateWorkingHoursDayRequest,
  type WorkingHoursDayDto,
  type WorkingHoursDto,
  workingHoursService
} from "./services/workingHoursService";

interface DraftDayRow {
  dayOfWeek: DayOfWeekName;
  isWorkingDay: boolean;
  startTime: string;
  endTime: string;
}

interface RowFieldErrors {
  dayOfWeek?: string;
  startMinute?: string;
  endMinute?: string;
}

interface DayFieldConflicts {
  isWorkingDay?: string;
  startTime?: string;
  endTime?: string;
}

const DAY_MERGE_KEYS = ["isWorkingDay", "startTime", "endTime"] as const;

function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.trunc(minutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function toDraftRows(days: WorkingHoursDayDto[]): DraftDayRow[] {
  return days.map((day) => ({
    dayOfWeek: day.dayOfWeek,
    isWorkingDay: day.isWorkingDay,
    startTime: minutesToTime(day.startMinute),
    endTime: minutesToTime(day.endMinute)
  }));
}

function rowDiffers(a: DraftDayRow, b?: DraftDayRow): boolean {
  if (!b) return false;
  if (a.isWorkingDay !== b.isWorkingDay) return true;
  if (!a.isWorkingDay) return false;
  return a.startTime !== b.startTime || a.endTime !== b.endTime;
}

export function WorkingHoursPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const dayName = (day: string) => t(`escalation.workingHours.days.${day}`, { defaultValue: day });

  const [data, setData] = useState<WorkingHoursDto | null>(null);
  const [rows, setRows] = useState<DraftDayRow[]>([]);
  const [initialRows, setInitialRows] = useState<DraftDayRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [dayConflicts, setDayConflicts] = useState<Record<number, DayFieldConflicts>>({});
  const [conflictSummary, setConflictSummary] = useState<string[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<number, RowFieldErrors>>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  // What is on screen when a reload answers, not when it was asked for.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const fetchSchedule = useCallback((signal: AbortSignal) => {
    setLoading(true);
    setLoadError(null);

    workingHoursService
      .get(signal)
      .then((res) => {
        if (signal.aborted) return;
        const draft = toDraftRows(res.days);
        setData(res);
        setRows(draft);
        setInitialRows(draft);
        setRowErrors({});
        setDayConflicts({});
        setConflictSummary([]);
        setSaveError(null);
        setConflict(false);
        setReloadedNote(false);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (signal.aborted || axios.isCancel(err)) return;
        const message = getErrorMessage(err, i18n.t("escalation.workingHours.loadError", { ns: "labConfig" }));
        setLoadError(message);
        setLoading(false);
        toast.error(message);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    fetchSchedule(controller.signal);
    return () => controller.abort();
  }, [fetchSchedule, reloadToken]);

  const changedCount = useMemo(
    () => rows.filter((row, idx) => rowDiffers(row, initialRows[idx])).length,
    [rows, initialRows]
  );
  const isDirty = changedCount > 0;

  const describeChange = (row: DraftDayRow, baseline?: DraftDayRow): string | null => {
    if (!baseline || !rowDiffers(row, baseline)) return null;
    if (row.isWorkingDay !== baseline.isWorkingDay) {
      return t("escalation.workingHours.changedFromState", {
        state: baseline.isWorkingDay
          ? t("escalation.workingHours.open")
          : t("escalation.workingHours.closed")
      });
    }
    const diffs: string[] = [];
    if (row.startTime !== baseline.startTime) diffs.push(baseline.startTime);
    if (row.endTime !== baseline.endTime) diffs.push(baseline.endTime);
    return t("escalation.workingHours.changedFrom", { value: diffs.join(" – ") });
  };

  const clearRowError = (index: number) => {
    setRowErrors((prev) => {
      if (!(index in prev)) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
    if (saveError) setSaveError(null);
  };

  const updateRow = (index: number, patch: Partial<DraftDayRow>) => {
    setRows((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
    clearRowError(index);
    setReloadedNote(false);
  };

  const handleReloadLatest = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const fresh = await workingHoursService.get(controller.signal);
      if (controller.signal.aborted) return;
      const freshDraft = toDraftRows(fresh.days);
      setData(fresh);
      const nextConflicts: Record<number, DayFieldConflicts> = {};
      const summaryLines: string[] = [];
      // Merge per field (working day, start time, end time), not per day.
      const mergedRows = freshDraft.map((freshRow, idx) => {
        const beforeRow = initialRows[idx];
        const typedRow = rowsRef.current[idx];
        if (!beforeRow || !typedRow) return freshRow;
        const { merged, conflicts } = mergeReloadedFields(typedRow, beforeRow, freshRow, DAY_MERGE_KEYS);
        if (conflicts.length > 0) {
          const entry: DayFieldConflicts = {};
          const dayLabel = dayName(freshRow.dayOfWeek);
          for (const c of conflicts) {
            const savedText =
              c.field === "isWorkingDay"
                ? c.savedValue
                  ? t("escalation.workingHours.open")
                  : t("escalation.workingHours.closed")
                : String(c.savedValue);
            const fieldLabel =
              c.field === "isWorkingDay"
                ? t("escalation.workingHours.columns.workingDay")
                : c.field === "startTime"
                  ? t("escalation.workingHours.columns.start")
                  : t("escalation.workingHours.columns.end");
            entry[c.field] = t("escalation.workingHours.savedByOther", { value: savedText });
            summaryLines.push(
              t("escalation.workingHours.savedByOtherDay", {
                day: dayLabel,
                field: fieldLabel,
                value: savedText
              })
            );
          }
          nextConflicts[idx] = entry;
        }
        // Open/closed and the times depend on each other: a closed day hides its times, so a change that
        // disappears behind "Closed" is named here instead of being saved over unseen.
        if (!merged.isWorkingDay) {
          const dayLabel = dayName(freshRow.dayOfWeek);
          if (freshRow.isWorkingDay) {
            for (const key of ["startTime", "endTime"] as const) {
              if (freshRow[key] === beforeRow[key] || conflicts.some((c) => c.field === key)) continue;
              summaryLines.push(
                t("escalation.workingHours.savedByOtherDay", {
                  day: dayLabel,
                  field: t(`escalation.workingHours.columns.${key === "startTime" ? "start" : "end"}`),
                  value: freshRow[key]
                })
              );
            }
          } else if (
            beforeRow.isWorkingDay &&
            (typedRow.startTime !== beforeRow.startTime || typedRow.endTime !== beforeRow.endTime) &&
            typedRow.isWorkingDay
          ) {
            const closed = t("escalation.workingHours.closed");
            nextConflicts[idx] = {
              ...nextConflicts[idx],
              isWorkingDay: t("escalation.workingHours.savedByOther", { value: closed })
            };
            summaryLines.push(
              t("escalation.workingHours.savedByOtherDay", {
                day: dayLabel,
                field: t("escalation.workingHours.columns.workingDay"),
                value: closed
              })
            );
          }
        }
        return merged;
      });
      setRows(mergedRows);
      setDayConflicts(nextConflicts);
      setConflictSummary(summaryLines);
      setInitialRows(freshDraft);
      setConflict(false);
      setSaveError(null);
      setRowErrors({});
      setReloadedNote(true);
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setSaveError(getErrorMessage(err, t("escalation.workingHours.loadError")));
    }
  };

  const handleDiscard = () => {
    setRows(initialRows);
    setRowErrors({});
    setDayConflicts({});
    setConflictSummary([]);
    setSaveError(null);
    setConflict(false);
    setReloadedNote(false);
    setConfirmDiscardOpen(false);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || conflict || rows.length === 0) return;

    const localErrors: Record<number, RowFieldErrors> = {};
    const payload: UpdateWorkingHoursDayRequest[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const parsedStart = timeToMinutes(row.startTime);
      const parsedEnd = timeToMinutes(row.endTime);

      if (row.isWorkingDay) {
        if (parsedStart === null) {
          localErrors[i] = { ...localErrors[i], startMinute: t("escalation.workingHours.startRequired") };
        }
        if (parsedEnd === null) {
          localErrors[i] = { ...localErrors[i], endMinute: t("escalation.workingHours.endRequired") };
        }
      }

      payload.push({
        dayOfWeek: row.dayOfWeek,
        isWorkingDay: row.isWorkingDay,
        startMinute: parsedStart ?? 0,
        endMinute: parsedEnd ?? 0
      });
    }

    if (Object.keys(localErrors).length > 0) {
      setRowErrors(localErrors);
      setSaveError(t("escalation.workingHours.validTimes"));
      return;
    }

    setSaving(true);
    setSaveError(null);
    setConflict(false);
    setReloadedNote(false);
    setDayConflicts({});
    setConflictSummary([]);
    setRowErrors({});

    try {
      const updated = await workingHoursService.update(payload, data?.version);
      const nextDraft = toDraftRows(updated.days);
      setData(updated);
      setRows(nextDraft);
      setInitialRows(nextDraft);
      toast.success(t("escalation.workingHours.saved"));
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
        toast.error(t("escalation.workingHours.conflictTitle"));
      } else {
        const message = getErrorMessage(err, t("escalation.workingHours.saveError"));
        const byRow = errorsByRow(err);
        const top = errorsByField(err);
        const nextRowErrors: Record<number, RowFieldErrors> = {};

        for (const [rowKey, fields] of Object.entries(byRow)) {
          const idx = Number(rowKey);
          if (!Number.isNaN(idx)) {
            nextRowErrors[idx] = {
              dayOfWeek: fields.dayOfWeek,
              startMinute: fields.startMinute,
              endMinute: fields.endMinute
            };
          }
        }

        setRowErrors(nextRowErrors);
        const topMessages = Object.values(top).filter((m) => m.trim().length > 0);
        setSaveError(topMessages.length > 0 ? topMessages.join(" ") : message);
        toast.error(message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <LabPage
      title={t("escalation.workingHours.title")}
      subtitle={t("escalation.workingHours.subtitle")}
    >
      <DraftGuard dirty={isDirty} />

      {loading && (
        <Stack spacing={2} role="status" aria-live="polite">
          <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
            <Skeleton variant="text" width={180} height={26} />
            <Skeleton variant="text" width="60%" />
          </Paper>
          <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
            <Skeleton variant="text" width={160} height={28} sx={{ mb: 1.5 }} />
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} variant="rectangular" height={40} sx={{ mb: 1, borderRadius: 1 }} />
            ))}
          </Paper>
        </Stack>
      )}

      {!loading && loadError && (
        <LoadErrorAlert message={loadError} onRetry={() => setReloadToken((n) => n + 1)} />
      )}

      {!loading && !loadError && data && (
        <Stack spacing={2}>
          <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
            <SectionTitle>{t("escalation.workingHours.timeZoneTitle")}</SectionTitle>
            <Stack spacing={0.5} sx={{ mt: 0.5 }}>
              <Typography variant="body2">
                <Box component="strong" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  {data.timeZoneId}
                </Box>
                {data.timeZoneDisplayName && data.timeZoneDisplayName !== data.timeZoneId ? (
                  <Box component="span" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                    {" "}{data.timeZoneDisplayName}
                  </Box>
                ) : null}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                <Trans
                  i18nKey="escalation.workingHours.clocksNote"
                  ns="labConfig"
                  components={{
                    lnk: <MuiLink component={RouterLink} to={APP_ROUTES.MONITORING_PLAN} underline="hover">{null}</MuiLink>
                  }}
                />
              </Typography>
            </Stack>
          </Paper>

          {!data.isConfigured && (
            <Alert severity="info">
              {t("escalation.workingHours.notConfigured")}
            </Alert>
          )}

          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
            <Box component="form" onSubmit={handleSubmit} noValidate>
              {/* Card Header */}
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={1}
                sx={{
                  px: 2.5,
                  py: 1.75,
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  bgcolor: "background.default",
                  alignItems: { sm: "center" },
                  justifyContent: "space-between"
                }}
              >
                <Stack direction="row" spacing={1.25} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <Typography component="h2" sx={{ fontSize: "1rem", fontWeight: 700 }}>
                    {t("escalation.workingHours.weeklySchedule")}
                  </Typography>
                  {isDirty && (
                    <Pill tone="inconclusive" shape="waiting">
                      {t("escalation.workingHours.notSavedYet")}
                    </Pill>
                  )}
                </Stack>
                {isDirty && (
                  <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                    {t("escalation.workingHours.unsavedCount", { count: changedCount })}
                  </Typography>
                )}
              </Stack>

              {conflict && (
                <Box sx={{ p: 2, pb: 0 }}>
                  <Alert
                    severity="warning"
                    icon={<WarningAmberIcon fontSize="small" />}
                    role="alert"
                    sx={{
                      bgcolor: theme.custom.status.inconclusive.bg,
                      color: theme.custom.status.inconclusive.text,
                      border: `1px solid ${theme.custom.status.inconclusive.border}`
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {t("escalation.workingHours.conflictTitle")}
                    </Typography>
                    <Typography variant="body2" sx={{ mt: 0.5 }}>
                      {t("escalation.workingHours.conflictDesc")}
                    </Typography>
                    <Button
                      type="button"
                      size="small"
                      variant="outlined"
                      color="inherit"
                      onClick={() => void handleReloadLatest()}
                      sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border, fontWeight: 600 }}
                    >
                      {t("escalation.workingHours.reloadLatest")}
                    </Button>
                  </Alert>
                </Box>
              )}

              {reloadedNote && (
                <Box sx={{ p: 2, pb: 0 }}>
                  <Alert severity={conflictSummary.length > 0 ? "warning" : "info"} role="status">
                    <Typography variant="body2">
                      {conflictSummary.length > 0
                        ? t("escalation.workingHours.reloadedConflictNote")
                        : t("escalation.workingHours.reloadedNote")}
                    </Typography>
                    {conflictSummary.length > 0 && (
                      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                        {conflictSummary.map((line) => (
                          <li key={line}>
                            <Typography variant="body2">{line}</Typography>
                          </li>
                        ))}
                      </Box>
                    )}
                  </Alert>
                </Box>
              )}

              {saveError && (
                <Box sx={{ p: 2, pb: 0 }}>
                  <Alert severity="error" role="alert">
                    {saveError}
                  </Alert>
                </Box>
              )}

              {isPhone ? (
                <Stack divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
                  {rows.map((row, index) => {
                    const err = rowErrors[index];
                    const conflicts = dayConflicts[index];
                    const baseline = initialRows[index];
                    const changed = rowDiffers(row, baseline);
                    const startChanged = Boolean(baseline && row.startTime !== baseline.startTime);
                    const endChanged = Boolean(baseline && row.endTime !== baseline.endTime);
                    const changeText = describeChange(row, baseline);
                    const changedBorderSx = {
                      "& .MuiOutlinedInput-notchedOutline": {
                        borderColor: theme.custom.status.inconclusive.border
                      }
                    };
                    return (
                      <Box
                        key={row.dayOfWeek}
                        sx={{
                          px: 2,
                          py: 1.75,
                          bgcolor: changed ? theme.custom.status.inconclusive.bg : "transparent"
                        }}
                      >
                        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                          <Box>
                            <Typography sx={{ fontWeight: 700 }}>{dayName(row.dayOfWeek)}</Typography>
                            {err?.dayOfWeek && <FormHelperText error>{err.dayOfWeek}</FormHelperText>}
                            {conflicts?.isWorkingDay && (
                              <FormHelperText sx={{ color: theme.custom.status.inconclusive.text, fontWeight: 600 }}>
                                {conflicts.isWorkingDay}
                              </FormHelperText>
                            )}
                          </Box>
                          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", minHeight: 44 }}>
                            <Switch
                              checked={row.isWorkingDay}
                              disabled={saving}
                              onChange={(e) => updateRow(index, { isWorkingDay: e.target.checked })}
                              slotProps={{
                                input: { "aria-label": t("escalation.workingHours.workingDayAria", { day: dayName(row.dayOfWeek) }) }
                              }}
                            />
                            <Typography variant="body2" color="text.secondary">
                              {row.isWorkingDay ? t("escalation.workingHours.open") : t("escalation.workingHours.closed")}
                            </Typography>
                          </Stack>
                        </Stack>

                        {row.isWorkingDay && (
                          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5, mt: 1.25 }}>
                            <Box>
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
                                {t("escalation.workingHours.columns.startShort")}
                              </Typography>
                              <TimeField24
                                value={row.startTime}
                                disabled={saving}
                                error={Boolean(err?.startMinute)}
                                helperText={err?.startMinute ?? conflicts?.startTime}
                                onChange={(value) => updateRow(index, { startTime: value })}
                                ariaLabel={t("escalation.workingHours.startAria", { day: dayName(row.dayOfWeek) })}
                                sx={{ width: "100%", fontVariantNumeric: "tabular-nums", ...(startChanged && !err?.startMinute ? changedBorderSx : null) }}
                              />
                            </Box>
                            <Box>
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
                                {t("escalation.workingHours.columns.endShort")}
                              </Typography>
                              <TimeField24
                                value={row.endTime}
                                disabled={saving}
                                error={Boolean(err?.endMinute)}
                                helperText={err?.endMinute ?? conflicts?.endTime}
                                onChange={(value) => updateRow(index, { endTime: value })}
                                ariaLabel={t("escalation.workingHours.endAria", { day: dayName(row.dayOfWeek) })}
                                sx={{ width: "100%", fontVariantNumeric: "tabular-nums", ...(endChanged && !err?.endMinute ? changedBorderSx : null) }}
                              />
                            </Box>
                          </Box>
                        )}

                        {changeText && (
                          <Typography variant="caption" sx={{ display: "block", mt: 0.75, fontWeight: 600, color: theme.custom.status.inconclusive.text }}>
                            {changeText}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              ) : (
                <TableContainer>
                  <Table aria-label={t("escalation.workingHours.tableAria")} size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>{t("escalation.workingHours.columns.day")}</TableCell>
                        <TableCell>{t("escalation.workingHours.columns.workingDay")}</TableCell>
                        <TableCell>{t("escalation.workingHours.columns.start")}</TableCell>
                        <TableCell>{t("escalation.workingHours.columns.end")}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.map((row, index) => {
                        const err = rowErrors[index];
                        const conflicts = dayConflicts[index];
                        const baseline = initialRows[index];
                        const changed = rowDiffers(row, baseline);
                        const startChanged = Boolean(baseline && row.startTime !== baseline.startTime);
                        const endChanged = Boolean(baseline && row.endTime !== baseline.endTime);
                        const changeText = describeChange(row, baseline);
                        const changedBorderSx = {
                          "& .MuiOutlinedInput-notchedOutline": {
                            borderColor: theme.custom.status.inconclusive.border
                          }
                        };
                        return (
                          <TableRow
                            key={row.dayOfWeek}
                            sx={{
                              bgcolor: changed ? theme.custom.status.inconclusive.bg : "transparent"
                            }}
                          >
                            <TableCell sx={{ fontWeight: 600, verticalAlign: "top", pt: 1.75 }}>
                              {dayName(row.dayOfWeek)}
                              {changeText && (
                                <Typography variant="caption" sx={{ display: "block", color: theme.custom.status.inconclusive.text, fontWeight: 500 }}>
                                  {changeText}
                                </Typography>
                              )}
                              {err?.dayOfWeek && <FormHelperText error>{err.dayOfWeek}</FormHelperText>}
                            </TableCell>
                            <TableCell sx={{ verticalAlign: "top", pt: 1.25 }}>
                              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                                <Switch
                                  checked={row.isWorkingDay}
                                  disabled={saving}
                                  onChange={(e) => updateRow(index, { isWorkingDay: e.target.checked })}
                                  slotProps={{
                                    input: { "aria-label": t("escalation.workingHours.workingDayAria", { day: dayName(row.dayOfWeek) }) }
                                  }}
                                />
                                <Typography variant="body2" color="text.secondary">
                                  {row.isWorkingDay ? t("escalation.workingHours.open") : t("escalation.workingHours.closed")}
                                </Typography>
                              </Stack>
                              {conflicts?.isWorkingDay && (
                                <FormHelperText sx={{ color: theme.custom.status.inconclusive.text, fontWeight: 600 }}>
                                  {conflicts.isWorkingDay}
                                </FormHelperText>
                              )}
                            </TableCell>
                            <TableCell sx={{ verticalAlign: "top", py: 1.25 }}>
                              {row.isWorkingDay ? (
                                <TimeField24
                                  value={row.startTime}
                                  disabled={saving}
                                  error={Boolean(err?.startMinute)}
                                  helperText={err?.startMinute ?? conflicts?.startTime}
                                  onChange={(value) => updateRow(index, { startTime: value })}
                                  ariaLabel={t("escalation.workingHours.startAria", { day: dayName(row.dayOfWeek) })}
                                  sx={{ minWidth: 140, fontVariantNumeric: "tabular-nums", ...(startChanged && !err?.startMinute ? changedBorderSx : null) }}
                                />
                              ) : (
                                <Typography variant="body2" color="text.secondary" sx={{ pt: 0.75 }}>—</Typography>
                              )}
                            </TableCell>
                            <TableCell sx={{ verticalAlign: "top", py: 1.25 }}>
                              {row.isWorkingDay ? (
                                <TimeField24
                                  value={row.endTime}
                                  disabled={saving}
                                  error={Boolean(err?.endMinute)}
                                  helperText={err?.endMinute ?? conflicts?.endTime}
                                  onChange={(value) => updateRow(index, { endTime: value })}
                                  ariaLabel={t("escalation.workingHours.endAria", { day: dayName(row.dayOfWeek) })}
                                  sx={{ minWidth: 140, fontVariantNumeric: "tabular-nums", ...(endChanged && !err?.endMinute ? changedBorderSx : null) }}
                                />
                              ) : (
                                <Typography variant="body2" color="text.secondary" sx={{ pt: 0.75 }}>—</Typography>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              {/* Footer */}
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={1.5}
                sx={{
                  px: 2.5,
                  py: 1.75,
                  borderTop: "1px solid",
                  borderColor: "divider",
                  bgcolor: "background.default",
                  alignItems: { sm: "center" },
                  justifyContent: "space-between"
                }}
              >
                <Typography variant="body2" color="text.secondary">
                  {t("escalation.workingHours.unsavedNotice")}
                </Typography>
                <Stack direction="row" spacing={1.5} sx={{ justifyContent: "flex-end", width: { xs: "100%", sm: "auto" } }}>
                  {isDirty && (
                    <Button
                      type="button"
                      color="inherit"
                      disabled={saving}
                      onClick={() => setConfirmDiscardOpen(true)}
                      sx={{ minHeight: { xs: 44, sm: undefined } }}
                    >
                      {t("escalation.workingHours.discard")}
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="contained"
                    disabled={saving || conflict}
                    startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
                    sx={{ flex: { xs: 1, sm: "none" }, whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}
                  >
                    {saving ? t("escalation.workingHours.saving") : t("escalation.workingHours.save")}
                  </Button>
                </Stack>
              </Stack>
            </Box>
          </Paper>
        </Stack>
      )}

      <ConfirmationDialog
        open={confirmDiscardOpen}
        destructive
        title={t("escalation.workingHours.discardTitle")}
        message={t("escalation.workingHours.discardMessage")}
        confirmText={t("escalation.workingHours.discard")}
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={handleDiscard}
      />
    </LabPage>
  );
}
