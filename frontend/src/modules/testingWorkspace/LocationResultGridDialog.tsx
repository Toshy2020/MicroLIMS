import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { Box, Table, TableHead, TableRow, TableCell, TableBody, IconButton, Button, Stack, Alert, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import { toast } from "sonner";
import { Trans } from "react-i18next";
import { FloatingDialog } from "../../components/FloatingDialog";
import { LocationIsolatesButton } from "../identification/LocationIsolatesButton";
import { PhotoStrip } from "../../components/photos/PhotoStrip";
import { Ltr } from "../../components/Ltr";
import { StatusBadge } from "../../components/StatusBadge";
import { TableSkeleton } from "../../components/TableSkeleton";
import { BenchDialog } from "../../components/bench/BenchDialog";
import { DraftRestoreNotice } from "../../components/bench/DraftRestoreNotice";
import { NumericEntryField } from "../../components/bench/NumericEntryField";
import { useTranslation } from "../../i18n";
import { useBenchDraft } from "../../hooks/useBenchDraft";
import { useBenchMode } from "../../theme/BenchModeContext";
import { OfflineDraftNotice, classifySaveFailure, draftHeaderArgs, serverMessage, useKeptOffline } from "./benchSave";
import { TestWorkflowService } from "./services/TestWorkflowService";
import { useLocationPaste } from "./useLocationPaste";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";

interface LocationRow {
  id: number;
  locationType: string;
  locationName: string;
  gradeClassification: string | null;
  alertLimit: string | null;
  actionLimit: string | null;
  specLimit: string | null;
  cfuResult: number | null;
  calculatedResult: number | null;
  reportedResult: string | null;
  rawReadings: string | null;
  status: string | null;
  enteredAt: string | null;
  limitOfFirstResult?: boolean;
}

interface Props {
  open: boolean;
  testOrderId: number;
  testCode: string;
  displayName: string;
  stepName?: string;
  photoRequired?: boolean;
  minReadyAt: Date | null;
  minimumDurationOverridden?: boolean;
  onClose: () => void;
  onSubmitted: () => void;
}

interface EmGridDraftValues {
  readingsByLocation: Record<number, string[]>;
}

function pickEmGridDraft(values: EmGridDraftValues): Partial<EmGridDraftValues> {
  return { readingsByLocation: values.readingsByLocation };
}

// Same Spec -> Action -> Alert precedence (most severe first) as the
// backend's TestWorkflowEngine.Compare - mirrored here only for the
// live preview as the analyst types; the server recomputes and is the
// authority on the persisted Status.
function compareStatus(value: number, alert: string | null, action: string | null, spec: string | null): string {
  const specLimit = spec !== null && spec.trim() !== "" ? Number(spec) : NaN;
  if (!Number.isNaN(specLimit) && value > specLimit) return "OutOfSpecification";
  const actionLimit = action !== null && action.trim() !== "" ? Number(action) : NaN;
  if (!Number.isNaN(actionLimit) && value > actionLimit) return "ActionLimitExceeded";
  const alertLimit = alert !== null && alert.trim() !== "" ? Number(alert) : NaN;
  if (!Number.isNaN(alertLimit) && value > alertLimit) return "AlertLimitExceeded";
  if (Number.isNaN(specLimit) && Number.isNaN(actionLimit) && Number.isNaN(alertLimit)) return "LimitsNotConfigured";
  return "WithinLimits";
}

function reportedResult(calculated: number): string {
  return calculated < 1 ? "<1" : Math.round(calculated).toString();
}

function isRowEntered(readings: string[] | undefined): boolean {
  const values = (readings ?? []).filter((v) => v !== "").map(Number);
  return values.length > 0 && values.every((v) => !Number.isNaN(v));
}

// EM/After Cleaning are direct-count categories - dilution factor is
// always 1 server-side (RecordBatchResultsAsync), never free-typed for
// the whole batch. Each location takes multiple raw plate readings,
// averaged the same way RecordCountTestAsync averages a single order's
// RawPlateReadings - same multi-reading model Water has always used,
// mirrored here (see WaterLocationResultGridDialog.tsx).
export function LocationResultGridDialog({ open, testOrderId, testCode, displayName, stepName, photoRequired, minReadyAt, minimumDurationOverridden, onClose, onSubmitted }: Props) {
  const { t } = useTranslation("testingWorkspace");
  const { benchMode } = useBenchMode();
  const isTimeReady = !minReadyAt || new Date() >= minReadyAt || !!minimumDurationOverridden;
  const [rows, setRows] = useState<LocationRow[] | null>(null);
  const [resolvedStepName, setResolvedStepName] = useState<string>(stepName?.trim() ?? "");
  const [resolvedPhotoRequired, setResolvedPhotoRequired] = useState<boolean>(Boolean(photoRequired));
  const [readingsByLocation, setReadingsByLocation] = useState<Record<number, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [keptOffline, setKeptOffline] = useKeptOffline();
  const dialogTitle = t("locationGrid.title", { testCode, displayName });

  const draft = useBenchDraft<EmGridDraftValues>({
    formKey: "em-grid",
    recordKey: String(testOrderId),
    recordVersion: null,
    title: dialogTitle,
    values: { readingsByLocation },
    pick: pickEmGridDraft,
    enabled: benchMode && open && rows !== null
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRows(null);
    setError(null);
    setReadingsByLocation({});
    setKeptOffline(false);
    setResolvedStepName(stepName?.trim() ?? "");
    setResolvedPhotoRequired(Boolean(photoRequired));
    if (!stepName?.trim() && typeof TestWorkflowService.getCurrentStep === "function") {
      void Promise.resolve(TestWorkflowService.getCurrentStep(testOrderId))
        .then((cur) => {
          if (cancelled || !cur?.step?.stepName.trim()) return;
          setResolvedStepName(cur.step.stepName.trim());
          setResolvedPhotoRequired(Boolean(cur.step.photoRequired));
        })
        .catch(() => {
          // Best-effort fallback when stepName prop was not passed.
        });
    }
    TestWorkflowService.getLocations(testOrderId).then((data) => {
      if (cancelled) return;
      setRows(data);
      const initial: Record<number, string[]> = {};
      data.forEach((r: LocationRow) => {
        initial[r.id] = r.rawReadings ? r.rawReadings.split(",") : [""];
      });
      setReadingsByLocation(initial);
    });
    return () => {
      cancelled = true;
    };
  }, [open, testOrderId, stepName, photoRequired, setKeptOffline]);

  const restoreDraft = () => {
    const saved = draft.acceptRestore();
    if (!saved?.readingsByLocation) return;
    setReadingsByLocation((prev) => {
      const next: Record<number, string[]> = { ...prev };
      for (const [idStr, arr] of Object.entries(saved.readingsByLocation ?? {})) {
        const id = Number(idStr);
        if (!Number.isNaN(id) && Array.isArray(arr) && arr.every((v) => typeof v === "string")) {
          next[id] = arr.length > 0 ? arr : [""];
        }
      }
      return next;
    });
  };

  const updateReading = (locationId: number, i: number, value: string) =>
    setReadingsByLocation((m) => ({ ...m, [locationId]: (m[locationId] ?? [""]).map((v, idx) => (idx === i ? value : v)) }));
  const addReading = (locationId: number) =>
    setReadingsByLocation((m) => ({ ...m, [locationId]: [...(m[locationId] ?? [""]), ""] }));
  const removeReading = (locationId: number, i: number) =>
    setReadingsByLocation((m) => {
      const current = m[locationId] ?? [""];
      return { ...m, [locationId]: current.length > 1 ? current.filter((_, idx) => idx !== i) : current };
    });

  const paste = useLocationPaste(
    rows
      ? rows.map((r) => ({
          name: r.locationName,
          enteredReadings: (readingsByLocation[r.id] ?? []).filter((v) => v.trim() !== "").length
        }))
      : null,
    t("locationGrid.locationCol"),
    (rowIndex, count) => {
      const target = rows?.[rowIndex];
      if (target) setReadingsByLocation((m) => ({ ...m, [target.id]: [count] }));
    }
  );

  const computed = useMemo(() => {
    if (!rows) return [];
    return rows.map((r) => {
      const raw = readingsByLocation[r.id] ?? [];
      const values = raw.filter((v) => v !== "").map(Number);
      if (values.length === 0 || values.some(Number.isNaN)) {
        return { ...r, liveCalculated: null as number | null, liveReported: null as string | null, liveStatus: null as string | null };
      }
      const average = values.reduce((a, b) => a + b, 0) / values.length;
      // Dilution factor is always 1 - calculated equals the average directly.
      const status = compareStatus(average, r.alertLimit, r.actionLimit, r.specLimit);
      return { ...r, liveCalculated: average, liveReported: reportedResult(average), liveStatus: status };
    });
  }, [rows, readingsByLocation]);

  const enteredCount = rows ? rows.filter((r) => isRowEntered(readingsByLocation[r.id])).length : 0;
  const allEntered = rows !== null && rows.length > 0 && enteredCount === rows.length;
  const dirty = rows !== null && Object.values(readingsByLocation).some((arr) => arr.some((v) => v.trim() !== ""));

  const conformCount = computed.filter((r) => r.liveStatus === "WithinLimits").length;
  const worstStatus = computed.reduce<string>((worst, r) => {
    const order = ["WithinLimits", "LimitsNotConfigured", "AlertLimitExceeded", "ActionLimitExceeded", "OutOfSpecification"];
    if (!r.liveStatus) return worst;
    return order.indexOf(r.liveStatus) > order.indexOf(worst) ? r.liveStatus : worst;
  }, "WithinLimits");

  const submit = async () => {
    if (!rows) return;
    setError(null);
    setSubmitting(true);
    try {
      await TestWorkflowService.recordBatchResults(
        testOrderId,
        rows.map((r) => ({
          sampleLocationId: r.id,
          readings: (readingsByLocation[r.id] ?? []).filter((v) => v !== "").map(Number)
        })),
        ...(benchMode ? draftHeaderArgs(draft.submitHeaders()) : [])
      );
      if (benchMode) await draft.onSubmitted();
      setKeptOffline(false);
      onSubmitted();
    } catch (e) {
      if (!benchMode) {
        setError(serverMessage(e) ?? t("locationGrid.recordBatchFailed"));
        return;
      }
      const failure = classifySaveFailure(e);
      if (failure.kind === "network") {
        setKeptOffline(true);
      } else if (failure.kind === "conflict") {
        await draft.onRejected(failure.message);
        setError(failure.message);
      } else {
        setError(failure.message ?? t("locationGrid.recordBatchFailed"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const closeGrid = async () => {
    if (benchMode && dirty && !draft.restored) await draft.discard();
    setKeptOffline(false);
    setError(null);
    onClose();
  };

  const keepDraft = () => {
    toast.info(t("locationGrid.draftKeptOffline"));
    onClose();
  };

  const submitDisabledReason = !rows
    ? t("locationGrid.loadingLocations")
    : !allEntered
      ? t("locationGrid.enterAtLeastOne")
      : !isTimeReady && minReadyAt
        ? t("locationGrid.cannotSubmitBefore", { time: formatDateTimeWithTimeZone(minReadyAt) })
        : undefined;

  const content = (
    <>
      {!rows && !error && <TableSkeleton rows={5} cols={5} hasContainer={false} />}
      {error && !rows && <Alert severity="error">{error}</Alert>}
      {rows && (
        <Stack spacing={2}>
          {benchMode && <DraftRestoreNotice startedAt={draft.restoredStartedAt} onRestore={restoreDraft} onDiscard={() => void draft.discard()} />}
          {benchMode && keptOffline && <OfflineDraftNotice onTryAgain={() => setKeptOffline(false)} />}
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body2" aria-live="polite" role="status" sx={{ fontVariantNumeric: "tabular-nums" }}>
            <Trans
              i18nKey="locationGrid.enteredProgress"
              ns="testingWorkspace"
              values={{ entered: enteredCount, total: rows.length }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("locationGrid.pasteTip")}
          </Typography>
          <Box sx={{ overflowX: "auto" }} onPaste={paste.onPaste}>
            <Table size={benchMode ? "medium" : "small"}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ position: "sticky", insetInlineStart: 0, zIndex: 2, bgcolor: "background.paper" }}>{t("locationGrid.locationCol")}</TableCell>
                  <TableCell>{t("locationGrid.limitsCol")}</TableCell>
                  <TableCell>{t("locationGrid.plateReadingsCol")}</TableCell>
                  <TableCell>{t("locationGrid.calculatedResultCol")}</TableCell>
                  <TableCell>{t("locationGrid.statusCol")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {computed.map((r) => (
                  <TableRow
                    key={r.id}
                    onFocus={(e) => e.currentTarget.scrollIntoView?.({ block: "nearest" })}
                  >
                    <TableCell sx={{ position: "sticky", insetInlineStart: 0, zIndex: 1, bgcolor: "background.paper" }}>
                      {r.locationName}{r.gradeClassification ? ` (${r.gradeClassification})` : ""}
                      {open && <LocationIsolatesButton id={r.id} name={r.locationName} entered={!!r.enteredAt} />}
                      {open && resolvedStepName && (
                        <Box sx={{ mt: 1 }}>
                          <PhotoStrip
                            compact
                            target={{ targetType: "Location", targetId: r.id, stepName: resolvedStepName }}
                            photoRequired={resolvedPhotoRequired}
                            requireAddedLaterReason={Boolean(r.enteredAt)}
                          />
                        </Box>
                      )}
                    </TableCell>
                    <TableCell sx={{ fontSize: 12, color: "text.secondary" }}>
                      <Ltr>{`${r.alertLimit ?? "—"} / ${r.actionLimit ?? "—"} / ${r.specLimit ?? "—"}`}</Ltr>
                      {r.limitOfFirstResult && (
                        <Typography variant="caption" sx={{ display: "block" }}>{t("locationGrid.panel.firstResultLimit")}</Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Stack spacing={1}>
                        {(readingsByLocation[r.id] ?? [""]).map((v, i) => (
                          <Stack direction="row" spacing={1} key={i} sx={{ alignItems: "center", width: "100%" }}>
                            <Box sx={{ flex: 1, minWidth: 120 }}>
                              <NumericEntryField
                                label={t("locationGrid.readingLabel", { location: r.locationName, index: i + 1 })}
                                aria-label={t("locationGrid.readingLabel", { location: r.locationName, index: i + 1 })}
                                kind="count"
                                value={v}
                                onChange={(val) => updateReading(r.id, i, val)}
                              />
                            </Box>
                            <IconButton
                              aria-label={t("locationGrid.removeReadingAria", { index: i + 1, location: r.locationName })}
                              size={benchMode ? "large" : "small"}
                              onClick={() => removeReading(r.id, i)}
                            >
                              <CloseIcon fontSize="small" />
                            </IconButton>
                          </Stack>
                        ))}
                        <Button
                          size={benchMode ? "large" : "small"}
                          startIcon={<AddIcon />}
                          aria-label={t("locationGrid.addReadingAria", { location: r.locationName })}
                          onClick={() => addReading(r.id)}
                          sx={{ alignSelf: "flex-start" }}
                        >
                          {t("locationGrid.addPlate")}
                        </Button>
                      </Stack>
                    </TableCell>
                    <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{r.liveReported != null ? <Ltr>{r.liveReported}</Ltr> : "—"}</TableCell>
                    <TableCell>{r.liveStatus ? <StatusBadge status={r.liveStatus} /> : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          <Typography sx={{ fontSize: 13 }}>
            <Trans
              i18nKey="locationGrid.withinSpecSummary"
              ns="testingWorkspace"
              values={{ conform: conformCount, total: rows.length }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />{" "}
            <StatusBadge status={worstStatus} />
          </Typography>
          {!isTimeReady && minReadyAt && (
            <Alert severity="warning">
              <Trans
                i18nKey="locationGrid.cannotSubmitBeforeTrans"
                ns="testingWorkspace"
                values={{ time: formatDateTimeWithTimeZone(minReadyAt) }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            </Alert>
          )}
          {!benchMode && (
            <Stack direction="row" sx={{ justifyContent: "flex-end" }}>
              <Button variant="contained" disabled={!allEntered || !isTimeReady || submitting} onClick={submit}>
                {submitting ? t("locationGrid.submitting") : t("locationGrid.submitResults")}
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </>
  );

  const withPaste = (dialog: ReactElement) => (
    <>
      {dialog}
      {paste.pasteDialog}
    </>
  );

  if (benchMode) {
    return withPaste(
      <BenchDialog
        open={open}
        title={dialogTitle}
        onClose={() => void closeGrid()}
        onSave={keptOffline ? keepDraft : () => void submit()}
        saving={submitting}
        saveLabel={keptOffline ? t("locationGrid.keepDraft") : t("locationGrid.submitResults")}
        saveDisabledReason={keptOffline ? undefined : submitDisabledReason}
        dirty={dirty}
        maxWidth="lg"
      >
        {content}
      </BenchDialog>
    );
  }

  return withPaste(
    <FloatingDialog open={open} busy={submitting} title={dialogTitle} onClose={onClose}>
      {content}
    </FloatingDialog>
  );
}
