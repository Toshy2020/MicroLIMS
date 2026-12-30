import { useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from "@mui/material";
import { Ltr } from "../../components/Ltr";
import { useTranslation } from "../../i18n";
import { useReportDialogWrite } from "../../components/DialogBusyContext";
import { serverMessage } from "./benchSave";
import { TestWorkflowService } from "./services/TestWorkflowService";
import type { CurrentStepResponse, CurrentStepLocationItem } from "./types/testWorkflowTypes";

export interface LocationResultsPanelProps {
  testOrderId: number;
  displayName?: string;
  testCode?: string;
  current: CurrentStepResponse;
  onRecorded?: () => Promise<void> | void;
  onDone?: () => Promise<void> | void;
  onClose?: () => void;
}

export function formatLocationLimit(loc: CurrentStepLocationItem): string {
  if (loc.specLimit) return loc.specLimit;
  if (loc.limitType === "Qualitative") return loc.expectedResultText ?? "—";
  if (loc.limitType === "Range") {
    if (loc.lowerLimit != null && loc.upperLimit != null) return `${loc.lowerLimit} \u2013 ${loc.upperLimit}`;
    if (loc.lowerLimit != null) return `NLT ${loc.lowerLimit}`;
    if (loc.upperLimit != null) return `NMT ${loc.upperLimit}`;
    return "—";
  }
  if (loc.limitType === "NotMoreThan") {
    return loc.upperLimit != null ? `NMT ${loc.upperLimit}` : "—";
  }
  if (loc.limitType === "NotLessThan") {
    return loc.lowerLimit != null ? `NLT ${loc.lowerLimit}` : "—";
  }
  return loc.expectedResultText ?? "—";
}

export function LocationResultsPanel({
  testOrderId,
  displayName,
  testCode,
  current,
  onRecorded,
  onDone,
  onClose
}: LocationResultsPanelProps) {
  const { t } = useTranslation("testingWorkspace");
  const locations = current.locations ?? [];
  const [submitting, setSubmitting] = useState(false);
  useReportDialogWrite(submitting);
  const inFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const [values, setValues] = useState<Record<number, { value: string; text: string }>>(() => {
    const init: Record<number, { value: string; text: string }> = {};
    for (const loc of locations) {
      init[loc.sampleLocationId] = {
        value: loc.value != null ? String(loc.value) : "",
        text: loc.text ?? ""
      };
    }
    return init;
  });

  const updateValue = (id: number, val: string) => {
    setValues((prev) => ({
      ...prev,
      [id]: { value: val, text: "" }
    }));
  };

  const updateText = (id: number, text: string) => {
    setValues((prev) => ({
      ...prev,
      [id]: { value: "", text }
    }));
  };

  const handleSubmit = async () => {
    if (inFlightRef.current || submitting) return;
    setError(null);
    for (const loc of locations) {
      const entry = values[loc.sampleLocationId];
      if (loc.limitType === "Qualitative") {
        if (!entry?.text || entry.text.trim() === "") {
          setError(t("locationGrid.panel.enterTextFor", { location: loc.name }));
          return;
        }
      } else {
        if (!entry?.value || entry.value.trim() === "" || Number.isNaN(Number(entry.value))) {
          setError(t("locationGrid.panel.enterNumericFor", { location: loc.name }));
          return;
        }
      }
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = locations.map((loc) => {
        const entry = values[loc.sampleLocationId];
        return {
          sampleLocationId: loc.sampleLocationId,
          value: loc.limitType === "Qualitative" ? null : Number(entry.value),
          text: loc.limitType === "Qualitative" ? entry.text.trim() : null
        };
      });

      await TestWorkflowService.recordLocationResults(testOrderId, payload);
      if (onRecorded) {
        await onRecorded();
      } else if (onDone) {
        await onDone();
      }
    } catch (err: unknown) {
      setError(serverMessage(err) ?? t("locationGrid.panel.recordFailed"));
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Stack spacing={2.5} sx={{ p: 2 }}>
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 600 }}>
          {displayName || testCode || current.testName || t("locationGrid.panel.defaultTitle")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t("locationGrid.panel.subtitle")}
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 1.5 }}>
        <Table size="small">
          <TableHead>
            <TableRow sx={{ bgcolor: "action.hover" }}>
              <TableCell sx={{ fontWeight: 600 }}>{t("locationGrid.panel.locationCol")}</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>{t("locationGrid.panel.limitCol")}</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>{t("locationGrid.panel.unitCol")}</TableCell>
              <TableCell sx={{ fontWeight: 600, width: 220 }}>{t("locationGrid.panel.resultCol")}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {locations.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} align="center" sx={{ py: 3, color: "text.secondary" }}>
                  {t("locationGrid.panel.noLocations")}
                </TableCell>
              </TableRow>
            ) : (
              locations.map((loc) => {
                const isQualitative = loc.limitType === "Qualitative";
                const isNoPeaks =
                  isQualitative &&
                  (loc.expectedResultText?.trim().toLowerCase() === "no peaks" ||
                   loc.specLimit?.trim().toLowerCase() === "no peaks");
                const currentText = values[loc.sampleLocationId]?.text ?? "";

                return (
                  <TableRow key={loc.sampleLocationId}>
                    <TableCell sx={{ fontWeight: 600 }}>{loc.name}</TableCell>
                    <TableCell>
                      <Ltr>{formatLocationLimit(loc)}</Ltr>
                      {loc.limitOfFirstResult && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          {t("locationGrid.panel.firstResultLimit")}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{loc.unit ? <Ltr>{loc.unit}</Ltr> : "—"}</TableCell>
                    <TableCell>
                      {isQualitative ? (
                        isNoPeaks ? (
                          <Stack direction="row" spacing={1}>
                            <Button
                              size="small"
                              variant={currentText === "No peaks" ? "contained" : "outlined"}
                              color="primary"
                              onClick={() => updateText(loc.sampleLocationId, "No peaks")}
                              aria-label={t("locationGrid.panel.noPeaksAria", { location: loc.name })}
                              aria-pressed={currentText === "No peaks"}
                            >
                              {t("locationGrid.panel.noPeaks")}
                            </Button>
                            <Button
                              size="small"
                              variant={currentText === "Peaks detected" ? "contained" : "outlined"}
                              color="error"
                              onClick={() => updateText(loc.sampleLocationId, "Peaks detected")}
                              aria-label={t("locationGrid.panel.peaksDetectedAria", { location: loc.name })}
                              aria-pressed={currentText === "Peaks detected"}
                            >
                              {t("locationGrid.panel.peaksDetected")}
                            </Button>
                          </Stack>
                        ) : (
                          <TextField
                            size="small"
                            fullWidth
                            placeholder={t("locationGrid.panel.resultTextPlaceholder")}
                            value={values[loc.sampleLocationId]?.text ?? ""}
                            onChange={(e) => updateText(loc.sampleLocationId, e.target.value)}
                            slotProps={{
                              htmlInput: {
                                "aria-label": t("locationGrid.panel.resultAria", { location: loc.name })
                              }
                            }}
                          />
                        )
                      ) : (
                        <TextField
                          size="small"
                          fullWidth
                          type="number"
                          placeholder={t("locationGrid.panel.valuePlaceholder")}
                          value={values[loc.sampleLocationId]?.value ?? ""}
                          onChange={(e) => updateValue(loc.sampleLocationId, e.target.value)}
                          slotProps={{
                            htmlInput: {
                              "aria-label": t("locationGrid.panel.resultAria", { location: loc.name }),
                              step: "any",
                              dir: "ltr"
                            }
                          }}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Stack direction="row" spacing={1.5} sx={{ justifyContent: "flex-end" }}>
        {onClose && (
          <Button variant="outlined" onClick={onClose} disabled={submitting}>
            {t("locationGrid.panel.cancel")}
          </Button>
        )}
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={submitting || locations.length === 0}
          startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {submitting ? t("locationGrid.panel.submitting") : t("locationGrid.panel.submit")}
        </Button>
      </Stack>
    </Stack>
  );
}

export default LocationResultsPanel;
