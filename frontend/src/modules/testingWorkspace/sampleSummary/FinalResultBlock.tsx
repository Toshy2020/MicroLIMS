import { useEffect, useState } from "react";
import { Box, Typography, Stack } from "@mui/material";
import { StatusBadge } from "../../../components/StatusBadge";
import { Ltr } from "../../../components/Ltr";
import { PhotoStrip } from "../../../components/photos/PhotoStrip";
import { useTranslation } from "../../../i18n";
import type { EvidencePhotoItem } from "../../../services/evidencePhotoService";
import { TestOrderSummaryDetail } from "../types/sampleSummaryTypes";
import {
  matchBiochemicalPhotos,
  matchCountReadingPhotos,
  matchLocationPhotos,
  matchPathogenObservationPhotos
} from "../utils/photoMatching";
import { TestWorkflowService } from "../services/TestWorkflowService";
import { pathogenObservationLabel } from "../utils/pathogenObservationLabel";
import { formatDate } from "./summaryFormatting";
import { LocationResultsTable, SummaryField } from "./SummaryCards";
import { AnalysisResultBlock } from "./AnalysisBlocks";
import { OrderLocationIsolates } from "../../identification/OrderLocationIsolates";

// Final Result Section component (Separated from Incubation)
export function FinalResultBlock({
  order,
  samplePhotos,
  readOnly = true,
  showIsolates = true,
  labTimeZoneId,
  onPhotosChanged
}: {
  order: TestOrderSummaryDetail;
  samplePhotos?: EvidencePhotoItem[];
  readOnly?: boolean;
  showIsolates?: boolean;
  labTimeZoneId?: string;
  onPhotosChanged?: () => void;
}) {
  const { t } = useTranslation("testingWorkspace");
  const [locationStep, setLocationStep] = useState<{ orderId: number; name: string }>();
  const canResolveLocationStep = order.locations.length > 0 && samplePhotos !== undefined && !readOnly;
  const orderId = order.testOrderId;
  useEffect(() => {
    if (!canResolveLocationStep) return;
    const controller = new AbortController();
    void TestWorkflowService.getCurrentStep(orderId, controller.signal).then((current) => {
      const name = current.locationEntry ? current.step?.stepName : undefined;
      if (!controller.signal.aborted) setLocationStep(name?.trim() ? { orderId, name } : undefined);
    }).catch(() => {
      if (!controller.signal.aborted) setLocationStep(undefined);
    });
    return () => controller.abort();
  }, [canResolveLocationStep, orderId]);

  if (order.analysis) {
    return <AnalysisResultBlock analysis={order.analysis} provenanceSummary={order.provenanceSummary} />;
  }

  const hasLocations = order.locations.length > 0;
  const hasCountReadings = order.countTestReadings.length > 0;
  const hasPathogens = order.pathogenObservations.length > 0;
  const hasBiochemical = order.biochemicalResults.length > 0;
  const hasResults = order.results.length > 0;

  if (!hasLocations && !hasCountReadings && !hasPathogens && !hasBiochemical && !hasResults) {
    return (
      <Box sx={{ p: 2, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "background.default" }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary", mb: 0.5 }}>
          {t("sampleSummary.finalResult.title")}
        </Typography>
        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
          {t("sampleSummary.finalResult.none")}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "background.default" }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary", mb: 1.5 }}>
        {t("sampleSummary.finalResult.title")}
      </Typography>

      {hasLocations && <LocationResultsTable locations={order.locations} />}
      {hasLocations && showIsolates && <OrderLocationIsolates testOrderId={order.testOrderId} />}
      {hasLocations && samplePhotos !== undefined && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {order.locations.map((loc) => {
            if (loc.sampleLocationId == null) return null;
            const matched = matchLocationPhotos(samplePhotos, loc);
            const stepName = locationStep?.orderId === orderId ? locationStep.name : undefined;
            if ((readOnly || !stepName) && matched.length === 0) return null;
            return (
              <PhotoStrip
                key={loc.sampleLocationId}
                compact
                label={loc.locationName}
                target={stepName ? { targetType: "Location", targetId: loc.sampleLocationId, stepName } : undefined}
                photos={matched}
                readOnly={readOnly || !stepName}
                requireAddedLaterReason={Boolean(loc.enteredAt)}
                timeZone={labTimeZoneId}
                onPhotosChanged={onPhotosChanged}
              />
            );
          })}
        </Stack>
      )}

      {!hasLocations && hasCountReadings && (
        <Stack spacing={1.5}>
          {order.countTestReadings.map((r, idx) => {
            const matched = samplePhotos !== undefined ? matchCountReadingPhotos(samplePhotos, r) : [];
            const showStrip = samplePhotos !== undefined && r.id != null && (!readOnly || matched.length > 0);
            return (
              <Stack key={r.id ?? idx} spacing={1}>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: {
                      xs: "1fr",
                      sm: "repeat(2, 1fr)",
                      md: "repeat(5, 1fr)"
                    },
                    gap: 1.5
                  }}
                >
                  <SummaryField label={t("sampleSummary.finalResult.plateReadings")} value={r.plateReadings ? <Ltr>{r.plateReadings}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.dilutionFactor")} value={r.dilutionFactor != null ? <Ltr>{r.dilutionFactor}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.average")} value={r.average != null ? <Ltr>{r.average}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.calculated")} value={r.calculatedResult != null ? <Ltr>{r.calculatedResult}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.reportedResult")} value={r.reportedResult ? <Ltr>{r.reportedResult}</Ltr> : null} highlight />
                  <SummaryField
                    label={t("sampleSummary.finalResult.limits")}
                    value={<Ltr>{`${r.alertLimit ?? "—"} / ${r.actionLimit ?? "—"} / ${r.specLimit ?? "—"}`}</Ltr>}
                  />
                  <Box>
                    <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                      {t("sampleSummary.finalResult.status")}
                    </Typography>
                    <Box sx={{ mt: 0.5 }}>
                      <StatusBadge status={r.status} />
                    </Box>
                  </Box>
                  <SummaryField label={t("sampleSummary.finalResult.enteredBy")} value={r.enteredByName ? <Ltr>{r.enteredByName}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.enteredAt")} value={<Ltr>{formatDate(r.enteredAt)}</Ltr>} />
                </Box>
                {showStrip && r.id != null && (
                  <PhotoStrip
                    compact
                    target={{ targetType: "CountReading", targetId: r.id }}
                    photos={matched}
                    readOnly={readOnly}
                    requireAddedLaterReason={true}
                    timeZone={labTimeZoneId}
                    onPhotosChanged={onPhotosChanged}
                  />
                )}
              </Stack>
            );
          })}
        </Stack>
      )}

      {hasPathogens && (
        <Stack spacing={1} sx={{ mt: hasCountReadings ? 1.5 : 0 }}>
          {order.pathogenObservations.map((p, idx) => {
            const matched = samplePhotos !== undefined ? matchPathogenObservationPhotos(samplePhotos, order, p) : [];
            const showStrip =
              samplePhotos !== undefined &&
              (p.workflowStepResultId != null || matched.length > 0) &&
              (!readOnly || matched.length > 0);
            return (
              <Stack key={idx} spacing={1}>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: {
                      xs: "1fr",
                      sm: "repeat(2, 1fr)",
                      md: "repeat(4, 1fr)"
                    },
                    gap: 1.5,
                    p: 1.25,
                    bgcolor: "background.paper",
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 1
                  }}
                >
                  <SummaryField label={t("sampleSummary.finalResult.step")} value={p.stepName} />
                  <SummaryField
                    label={t("sampleSummary.finalResult.observation")}
                    value={t(`sampleSummary.observation.${p.observation}`, { defaultValue: pathogenObservationLabel(p.observation, t) })}
                    highlight
                  />
                  <SummaryField label={t("sampleSummary.finalResult.observedBy")} value={p.observedByName ? <Ltr>{p.observedByName}</Ltr> : null} />
                  <SummaryField label={t("sampleSummary.finalResult.observedAt")} value={<Ltr>{formatDate(p.observedAt)}</Ltr>} />
                </Box>
                {showStrip && (
                  <PhotoStrip
                    compact
                    label={p.stepName}
                    target={
                      p.workflowStepResultId != null
                        ? { targetType: "StepResult", targetId: p.workflowStepResultId }
                        : undefined
                    }
                    photos={matched}
                    readOnly={readOnly || p.workflowStepResultId == null}
                    requireAddedLaterReason={true}
                    timeZone={labTimeZoneId}
                    onPhotosChanged={onPhotosChanged}
                  />
                )}
              </Stack>
            );
          })}
        </Stack>
      )}

      {hasBiochemical && (
        <Stack spacing={1} sx={{ mt: (hasCountReadings || hasPathogens) ? 1.5 : 0 }}>
          {order.biochemicalResults.map((b, idx) => {
            const matched = samplePhotos !== undefined ? matchBiochemicalPhotos(samplePhotos, b) : [];
            const showStrip = samplePhotos !== undefined && b.id != null && (!readOnly || matched.length > 0);
            return (
              <Stack key={b.id ?? idx} spacing={1}>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: {
                      xs: "1fr",
                      sm: "repeat(2, 1fr)",
                      md: "repeat(4, 1fr)"
                    },
                    gap: 1.5,
                    p: 1.25,
                    bgcolor: "background.paper",
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 1
                  }}
                >
                  <SummaryField label={t("sampleSummary.finalResult.step")} value={b.stepName} />
                  <SummaryField
                    label={t("sampleSummary.finalResult.interpretation")}
                    value={
                      b.organismDetected === true
                        ? t("sampleSummary.finalResult.detected")
                        : b.organismDetected === false
                        ? t("sampleSummary.finalResult.notDetected")
                        : t("sampleSummary.finalResult.undetermined")
                    }
                    highlight
                  />
                  <SummaryField label={t("sampleSummary.finalResult.result")} value={b.biochemicalResultText} />
                  <SummaryField label={t("sampleSummary.finalResult.submittedBy")} value={b.submittedByName ? <Ltr>{b.submittedByName}</Ltr> : null} />
                </Box>
                {showStrip && b.id != null && (
                  <PhotoStrip
                    compact
                    label={b.stepName}
                    target={{ targetType: "StepResult", targetId: b.id }}
                    photos={matched}
                    readOnly={readOnly}
                    requireAddedLaterReason={true}
                    timeZone={labTimeZoneId}
                    onPhotosChanged={onPhotosChanged}
                  />
                )}
              </Stack>
            );
          })}
        </Stack>
      )}

      {hasResults && (
        <Stack spacing={1} sx={{ mt: (hasCountReadings || hasPathogens || hasBiochemical) ? 1.5 : 0 }}>
          {order.results.map((r, idx) => (
            <Box
              key={idx}
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr",
                  sm: "repeat(3, 1fr)"
                },
                gap: 1.5,
                p: 1.25,
                bgcolor: "background.paper",
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1
              }}
            >
              <SummaryField
                label={t("sampleSummary.finalResult.result")}
                value={(r.interpretedValue ?? r.rawValue) ? <Ltr>{r.interpretedValue ?? r.rawValue}</Ltr> : null}
                highlight
              />
              <SummaryField label={t("sampleSummary.finalResult.enteredBy")} value={r.enteredByName ? <Ltr>{r.enteredByName}</Ltr> : null} />
              <SummaryField label={t("sampleSummary.finalResult.enteredAt")} value={<Ltr>{formatDate(r.enteredAt)}</Ltr>} />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
