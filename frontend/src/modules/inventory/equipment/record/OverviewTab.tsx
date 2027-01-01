import { useCallback, useState } from "react";
import { Box, Link, Stack } from "@mui/material";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { RecordFacts, type Fact } from "../../../../components/RecordFacts";
import { Ltr } from "../../../../components/Ltr";
import { useTranslation } from "../../../../i18n";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../../utils/formatDate";
import { QualityRecordsPanel } from "../../../quality/components/QualityRecordsPanel";
import { RaiseDeviationButton } from "../../../quality/components/RaiseDeviationButton";
import { useStabilityRead } from "../../../stability/useStabilityRead";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import type { EquipmentItem, EquipmentStatusHistoryItem, IntervalUnit } from "../types/equipmentTypes";
import { UseStatusBadge } from "../components/equipmentCells";
import { CARD_GRID, SectionCard } from "./SectionCard";
import { openCertificate } from "./openCertificate";

interface Props {
  equipment: EquipmentItem;
  laboratory?: string;
  // The newest status change; undefined while unread or when it could not be read.
  statusHistory: EquipmentStatusHistoryItem[] | undefined;
  statusHistoryFailed: boolean;
  onRetryStatusHistory: () => void;
  // Grows after every signed write, so the certificate and dates are read again.
  revision: number;
  qualityRevision: number;
  onRaised: () => void;
  onDeviationDirty: (dirty: boolean) => void;
}

export function useIntervalText() {
  const { t } = useTranslation("inventory");
  return (value: number | null | undefined, unit: IntervalUnit | null | undefined) =>
    value && unit ? t("equipment.record.every", { interval: t(`equipment.record.interval.${unit}`, { count: value }) }) : "—";
}

const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "—");

export function OverviewTab({
  equipment, laboratory, statusHistory, statusHistoryFailed, onRetryStatusHistory, revision, qualityRevision, onRaised, onDeviationDirty
}: Props) {
  const { t } = useTranslation("inventory");
  const interval = useIntervalText();
  const id = equipment.id;
  const loadCalibrations = useCallback(
    (signal: AbortSignal) => EquipmentInventoryService.getCalibrations(id, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, revision]
  );
  const calibrations = useStabilityRead(loadCalibrations);
  // The server's next maintenance date; the browser never adds an interval to a date.
  const [year] = useState(() => new Date().getFullYear());
  const loadPlan = useCallback(
    (_signal: AbortSignal) => EquipmentPlanService.getInstrumentHistory(id, year),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, year, revision]
  );
  const plan = useStabilityRead(loadPlan);
  const certificate = calibrations.data?.find((c) => c.certificateDocumentId != null);

  const fact = (key: string, value: React.ReactNode): Fact<React.ReactNode> => ({
    label: t(`equipment.record.facts.${key}`),
    value: value === null || value === undefined || value === "" ? "—" : value
  });
  const latest = statusHistory && statusHistory.length > 0
    ? [...statusHistory].sort((a, b) => b.changedAt.localeCompare(a.changedAt))[0]
    : undefined;

  const identity = [
    fact("type", equipment.instrumentType),
    fact("manufacturer", equipment.manufacturerName),
    fact("serial", equipment.serialNumber ? <Ltr>{equipment.serialNumber}</Ltr> : null),
    fact("firmware", equipment.firmwareVersion ? <Ltr>{equipment.firmwareVersion}</Ltr> : null),
    fact("location", equipment.location),
    fact("laboratory", laboratory),
    // 0 is a temperature like any other.
    ...(equipment.setPointTemperature !== null && equipment.setPointTemperature !== undefined
      ? [fact("setPoint", t("equipment.record.celsius", { value: equipment.setPointTemperature }))]
      : [])
  ];
  const calibration = [
    fact("lastCalibrated", date(equipment.lastCalibrationDate)),
    fact("nextDue", date(equipment.calibrationDueDate)),
    fact("interval", interval(equipment.calibrationIntervalValue, equipment.calibrationIntervalUnit)),
    fact("certificate",
      calibrations.error !== undefined ? t("equipment.record.notLoaded")
      : !calibrations.data ? "…"
      : certificate && certificate.certificateDocumentId != null ? (
        <Box component="span" sx={{ display: "flex", flexWrap: "wrap", columnGap: 1 }}>
          <span>{certificate.certificateFileName ?? "—"}</span>
          <Link
            component="button"
            type="button"
            aria-label={t("equipment.record.openCertificateNamed", { name: certificate.certificateFileName ?? "" })}
            sx={{ minHeight: 24, minWidth: 24 }}
            onClick={() => void openCertificate(certificate.certificateDocumentId as number, id, t("equipment.documents.retrieveError"))}
          >
            {t("equipment.record.open")}
          </Link>
        </Box>
      ) : null),
    fact("nextMaintenance", plan.error !== undefined ? t("equipment.record.notLoaded") : !plan.data ? "…" : date(plan.data.nextPmDue))
  ];
  const service = [
    fact("status", <UseStatusBadge status={equipment.useStatus} />),
    ...(statusHistoryFailed
      ? [fact("since", t("equipment.record.notLoaded"))]
      : latest
        ? [
            fact("since", formatUtcDateTime(latest.changedAt)),
            fact("changedBy", latest.changedByName || t(latest.changedByUserId == null ? "equipment.details.systemAutomatic" : "equipment.details.unknownUser")),
            fact("reason", latest.comment),
            ...(latest.signatureMeaning ? [fact("meaning", latest.signatureMeaning)] : [])
          ]
        : [])
  ];

  return (
    <Stack spacing={2}>
      {statusHistoryFailed && <LoadErrorAlert message={t("equipment.record.statusHistoryFailed")} onRetry={onRetryStatusHistory} />}
      <Box sx={CARD_GRID}>
        <SectionCard title={t("equipment.record.cards.identity")}><RecordFacts facts={identity} /></SectionCard>
        <SectionCard title={t("equipment.record.cards.calibration")}><RecordFacts facts={calibration} /></SectionCard>
        <SectionCard title={t("equipment.record.cards.service")}><RecordFacts facts={service} /></SectionCard>
      </Box>
      <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
        <Box sx={{ width: "100%" }}>
          <QualityRecordsPanel targetType="RegisteredInstrument" targetId={id} refreshKey={qualityRevision} compact />
        </Box>
        <RaiseDeviationButton
          targetType="RegisteredInstrument"
          targetId={id}
          sectionId={equipment.sectionId}
          onRaised={onRaised}
          onDirtyChange={onDeviationDirty}
        />
      </Stack>
    </Stack>
  );
}
