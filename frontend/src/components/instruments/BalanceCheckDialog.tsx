import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import { FloatingDialog } from "../FloatingDialog";
import { StatusBadge } from "../StatusBadge";
import { useTranslation } from "../../i18n";
import { getErrorMessage } from "../../utils/errorMessage";
import {
  instrumentService,
  type BalanceCheckConfigDto,
  type BalanceCheckRecordDto,
  type CapturedValueInput,
  type InstrumentEquipmentOption
} from "../../services/instrumentService";
import { CapturedValueFieldCore } from "./CapturedValueFieldCore";

export interface BalanceCheckDialogProps {
  open: boolean;
  equipmentId: number;
  equipmentCode?: string;
  equipmentName?: string;
  onClose: () => void;
  onPassed: (record: BalanceCheckRecordDto) => void;
}

interface WeightEntryState {
  valueText: string;
  captureInput: CapturedValueInput | null;
}

export function BalanceCheckDialog({
  open,
  equipmentId,
  equipmentCode,
  equipmentName,
  onClose,
  onPassed
}: BalanceCheckDialogProps) {
  const { t } = useTranslation("instruments");
  const theme = useTheme();

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [config, setConfig] = useState<BalanceCheckConfigDto | null>(null);
  const [recentRecords, setRecentRecords] = useState<BalanceCheckRecordDto[]>([]);
  const [entries, setEntries] = useState<Record<number, WeightEntryState>>({});
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [latestOutcome, setLatestOutcome] = useState<BalanceCheckRecordDto | null>(null);

  const loadConfig = useCallback(async () => {
    if (!open || !equipmentId) return;
    setLoading(true);
    setLoadError(null);
    setSubmitError(null);
    setLatestOutcome(null);
    setPassword("");
    try {
      const [cfg, records] = await Promise.all([
        instrumentService.getBalanceCheckConfig(equipmentId),
        instrumentService.listBalanceCheckRecords(equipmentId, 5).catch(() => [] as BalanceCheckRecordDto[])
      ]);
      setConfig(cfg);
      setRecentRecords(records);
      const initial: Record<number, WeightEntryState> = {};
      for (const w of cfg.weights) {
        initial[w.id] = { valueText: "", captureInput: null };
      }
      setEntries(initial);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, t("balanceCheck.loadError")));
    } finally {
      setLoading(false);
    }
  }, [open, equipmentId, t]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const singleEquipmentOption = useMemo<InstrumentEquipmentOption[]>(() => {
    if (!config) return [];
    return [
      {
        id: config.equipmentId,
        code: config.equipmentCode,
        name: config.equipmentName,
        type: "Balance",
        hasActiveFormat: true,
        minimumWeight: config.minimumWeight ?? null,
        minimumWeightUnit: config.minimumWeightUnit ?? null
      }
    ];
  }, [config]);

  const sortedWeights = useMemo(
    () => (config?.weights ?? []).slice().sort((a, b) => a.displayOrder - b.displayOrder),
    [config]
  );

  const allWeightsFilled = useMemo(() => {
    if (!config || sortedWeights.length === 0) return false;
    return sortedWeights.every((w) => {
      const entry = entries[w.id];
      if (!entry) return false;
      const num = Number(entry.valueText);
      return entry.valueText.trim() !== "" && Number.isFinite(num);
    });
  }, [config, sortedWeights, entries]);

  const handleSubmit = async () => {
    if (!config) return;
    setSubmitError(null);

    if (!allWeightsFilled) {
      setSubmitError(t("balanceCheck.allWeightsRequired"));
      return;
    }
    if (!password) {
      setSubmitError(t("balanceCheck.passwordRequired"));
      return;
    }

    setSubmitting(true);
    try {
      const weights = sortedWeights.map((w) => {
        const entry = entries[w.id];
        const parsed = Number(entry.valueText);
        const input: CapturedValueInput = entry.captureInput
          ? {
              ...entry.captureInput,
              equipmentId: entry.captureInput.equipmentId ?? equipmentId,
              unit: entry.captureInput.unit ?? w.unit,
              value: entry.captureInput.readingId != null ? entry.captureInput.value ?? parsed : parsed
            }
          : {
              value: parsed,
              unit: w.unit,
              equipmentId
            };
        return {
          weightId: w.id,
          input
        };
      });

      const record = await instrumentService.recordBalanceCheck(equipmentId, {
        weights,
        password
      });
      setLatestOutcome(record);
      setPassword("");
      setRecentRecords((prev) => [record, ...prev.filter((r) => r.id !== record.id)].slice(0, 5));

      if (record.passed) {
        onPassed(record);
      }
    } catch (err: unknown) {
      setSubmitError(getErrorMessage(err, t("balanceCheck.recordError")));
    } finally {
      setSubmitting(false);
    }
  };

  const displayCode = config?.equipmentCode ?? equipmentCode ?? `#${equipmentId}`;
  const displayName = config?.equipmentName ?? equipmentName ?? "";

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      busy={submitting}
      maxWidth="md"
      title={
        <Box component="span" sx={{ display: "block" }}>
          <Typography variant="h6" component="span" sx={{ fontWeight: 700, display: "block" }}>
            {t("balanceCheck.title")}
          </Typography>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
            {t("balanceCheck.subtitle", { code: displayCode, name: displayName })}
          </Typography>
        </Box>
      }
      actions={
        <>
          <Button onClick={onClose} disabled={submitting}>
            {latestOutcome?.passed ? t("balanceCheck.close") : t("balanceCheck.cancel")}
          </Button>
          {config && config.dailyCheckEnabled && sortedWeights.length > 0 && !latestOutcome?.passed && (
            <Button
              variant="contained"
              onClick={() => void handleSubmit()}
              disabled={submitting || !allWeightsFilled || !password}
            >
              {submitting ? t("balanceCheck.submitting") : t("balanceCheck.submit")}
            </Button>
          )}
        </>
      }
    >
      <Stack spacing={2}>
        {loading && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 2 }}>
            <CircularProgress size={20} />
            <Typography variant="body2">{t("balanceCheck.loading")}</Typography>
          </Box>
        )}

        {loadError && <Alert severity="error">{loadError}</Alert>}
        {submitError && <Alert severity="error">{submitError}</Alert>}

        {latestOutcome && (
          <Alert severity={latestOutcome.passed ? "success" : "error"}>
            {latestOutcome.passed ? t("balanceCheck.passedBanner") : t("balanceCheck.failedBanner")}
          </Alert>
        )}

        {!loading && config && !config.dailyCheckEnabled && (
          <Alert severity="info">{t("balanceCheck.disabledNotice")}</Alert>
        )}

        {!loading && config && config.dailyCheckEnabled && sortedWeights.length === 0 && (
          <Alert severity="warning">{t("balanceCheck.noWeights")}</Alert>
        )}

        {!loading && config && config.minimumWeight != null && config.minimumWeightUnit && (
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {t("balanceCheck.minimumWeight", {
              value: config.minimumWeight,
              unit: config.minimumWeightUnit
            })}
          </Typography>
        )}

        {!loading && config && config.dailyCheckEnabled && sortedWeights.length > 0 && (
          <TableContainer sx={{ border: `1px solid ${theme.palette.divider}`, borderRadius: 1 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t("balanceCheck.weightColumn")}</TableCell>
                  <TableCell>{t("balanceCheck.toleranceColumn")}</TableCell>
                  <TableCell>{t("balanceCheck.measuredColumn")}</TableCell>
                  {latestOutcome && <TableCell>{t("balanceCheck.outcomeColumn")}</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedWeights.map((w) => {
                  const entry = entries[w.id] ?? { valueText: "", captureInput: null };
                  const resultRow = latestOutcome?.results.find((r) => r.weightId === w.id);
                  const toleranceText =
                    w.limitType === "Percent"
                      ? t("balanceCheck.tolerancePercent", { limit: w.limit })
                      : t("balanceCheck.toleranceAbsolute", { limit: w.limit, unit: w.unit });

                  return (
                    <TableRow key={w.id}>
                      <TableCell sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {t("balanceCheck.nominalLabel", { nominal: w.nominal, unit: w.unit })}
                      </TableCell>
                      <TableCell sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {toleranceText}
                      </TableCell>
                      <TableCell sx={{ minWidth: 280 }}>
                        <CapturedValueFieldCore
                          kind="Weight"
                          targetUnit={w.unit}
                          equipmentOptions={singleEquipmentOption}
                          defaultEquipmentId={equipmentId}
                          value={entry.valueText}
                          captureValue={entry.captureInput}
                          onChange={(nextVal, nextCapture) =>
                            setEntries((prev) => ({
                              ...prev,
                              [w.id]: { valueText: nextVal, captureInput: nextCapture }
                            }))
                          }
                          label={t("balanceCheck.nominalLabel", { nominal: w.nominal, unit: w.unit })}
                          disabled={submitting || Boolean(latestOutcome?.passed)}
                          disableBalanceCheckPrompt
                          compact
                        />
                      </TableCell>
                      {latestOutcome && (
                        <TableCell>
                          {resultRow ? (
                            <StatusBadge
                              status={resultRow.passed ? "Passed" : "Failed"}
                              label={resultRow.passed ? t("balanceCheck.passed") : t("balanceCheck.failed")}
                            />
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {!loading && config && config.dailyCheckEnabled && sortedWeights.length > 0 && !latestOutcome?.passed && (
          <TextField
            type="password"
            autoComplete="current-password"
            size="small"
            fullWidth
            required
            label={t("balanceCheck.passwordLabel")}
            helperText={t("balanceCheck.passwordHelper")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
          />
        )}

        {!loading && recentRecords.length > 0 && (
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.75 }}>
              {t("balanceCheck.recentChecksTitle")}
            </Typography>
            <Stack spacing={0.5}>
              {recentRecords.map((rec) => (
                <Box
                  key={rec.id}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    px: 1.5,
                    py: 0.75,
                    borderRadius: 1,
                    border: `1px solid ${theme.palette.divider}`
                  }}
                >
                  <Typography variant="caption" sx={{ fontVariantNumeric: "tabular-nums" }}>
                    {rec.labDate} · {rec.performedByName}
                  </Typography>
                  <StatusBadge
                    status={rec.passed ? "Passed" : "Failed"}
                    label={rec.passed ? t("balanceCheck.passed") : t("balanceCheck.failed")}
                  />
                </Box>
              ))}
            </Stack>
          </Box>
        )}
      </Stack>
    </FloatingDialog>
  );
}
