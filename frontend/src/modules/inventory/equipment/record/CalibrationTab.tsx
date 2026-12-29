import { useCallback, useState } from "react";
import { Box, Button, Link, Stack, Typography } from "@mui/material";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { RecordFacts, type Fact } from "../../../../components/RecordFacts";
import { StatusBadge, ToneBadge } from "../../../../components/StatusBadge";
import { TableSkeleton } from "../../../../components/TableSkeleton";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { useTranslation } from "../../../../i18n";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../../utils/formatDate";
import { useStabilityRead } from "../../../stability/useStabilityRead";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { EquipmentDocumentList } from "../components/EquipmentDocumentList";
import { UploadEquipmentDocumentDialog } from "../components/UploadEquipmentDocumentDialog";
import type { CalibrationRecord, EquipmentItem } from "../types/equipmentTypes";
import { secondLine } from "../components/equipmentCells";
import { useIntervalText } from "./OverviewTab";
import { SectionCard } from "./SectionCard";
import { openCertificate } from "./openCertificate";

interface Props {
  equipment: EquipmentItem;
  revision: number;
  // The record is being read again: its version must not be used for a write.
  blocked: boolean;
  onChangePlan: (part: "calibration" | "maintenance") => void;
  onDocumentsChanged: (message?: string) => void;
  onDocumentsDirty: (dirty: boolean) => void;
}

const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "—");

export function CalibrationTab({ equipment, revision, blocked, onChangePlan, onDocumentsChanged, onDocumentsDirty }: Props) {
  const { t } = useTranslation("inventory");
  const interval = useIntervalText();
  const id = equipment.id;
  const load = useCallback(
    (signal: AbortSignal) => EquipmentInventoryService.getCalibrations(id, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, revision]
  );
  const read = useStabilityRead(load);
  const [year] = useState(() => new Date().getFullYear());
  const loadPlan = useCallback(
    (_signal: AbortSignal) => EquipmentPlanService.getInstrumentHistory(id, year),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, year, revision]
  );
  const plan = useStabilityRead(loadPlan);
  const [uploadOpen, setUploadOpen] = useState(false);

  const fact = (key: string, value: string): Fact => ({ label: t(`equipment.record.facts.${key}`), value });

  const columns: DetailColumn<CalibrationRecord>[] = [
    { key: "calibratedOn", label: t("equipment.record.calibrations.calibratedOn"), rowHeader: true, render: (c) => date(c.calibratedOn) },
    { key: "nextDue", label: t("equipment.record.calibrations.nextDue"), render: (c) => date(c.nextDueOn) },
    {
      key: "certificate", label: t("equipment.record.calibrations.certificate"),
      render: (c) => c.certificateDocumentId != null ? (
        <Link
          component="button"
          type="button"
          onClick={() => void openCertificate(c.certificateDocumentId as number, id, t("equipment.documents.retrieveError"))}
          sx={{ textAlign: "start", minHeight: 24 }}
        >
          {c.certificateFileName ?? t("equipment.record.open")}
        </Link>
      ) : "—"
    },
    {
      key: "signed", label: t("equipment.record.calibrations.signedBy"),
      render: (c) => (
        <>
          <Box component="span" sx={{ display: "block" }}>{c.signedByName ?? t("equipment.notRecorded")}</Box>
          {c.signedAt && <Box component="span" sx={secondLine}>{formatUtcDateTime(c.signedAt)}</Box>}
        </>
      )
    },
    {
      key: "status", label: t("equipment.record.calibrations.status"),
      render: (c) => {
        const label = t(`equipment.record.calibrations.statuses.${c.status}`);
        if (c.status === "InDate") return <ToneBadge tone="notDetected" label={label} />;
        if (c.status === "NotKnown") return <ToneBadge tone="pending" label={label} />;
        if (c.status === "Superseded") return <ToneBadge tone="pending" label={label} />;
        return <StatusBadge status="Expired" label={label} />;
      }
    }
  ];

  return (
    <Stack spacing={2}>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))" } }}>
        <SectionCard title={t("equipment.record.cards.calibrationPlan")}>
          <RecordFacts facts={[
            fact("interval", interval(equipment.calibrationIntervalValue, equipment.calibrationIntervalUnit)),
            fact("lastCalibrated", date(equipment.lastCalibrationDate)),
            fact("nextDue", date(equipment.calibrationDueDate))
          ]} />
          <Button variant="outlined" size="small" disabled={blocked} onClick={() => onChangePlan("calibration")} sx={{ mt: 1.5 }}>
            {t("equipment.record.changeCalibrationPlan")}
          </Button>
        </SectionCard>
        <SectionCard title={t("equipment.record.cards.maintenancePlan")}>
          <RecordFacts facts={[
            fact("interval", interval(equipment.pmIntervalValue, equipment.pmIntervalUnit)),
            fact("lastDone", date(equipment.lastMaintenanceDate)),
            fact("nextDue", plan.error !== undefined ? t("equipment.record.notLoaded") : !plan.data ? "…" : date(plan.data.nextPmDue))
          ]} />
          <Button variant="outlined" size="small" disabled={blocked} onClick={() => onChangePlan("maintenance")} sx={{ mt: 1.5 }}>
            {t("equipment.record.changeMaintenancePlan")}
          </Button>
        </SectionCard>
      </Box>

      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <Typography component="h2" variant="subtitle1" id="equip-calibrations-heading" sx={{ fontWeight: 700 }}>
          {t("equipment.record.calibrations.title")}
        </Typography>
        <Button variant="outlined" size="small" startIcon={<UploadFileIcon fontSize="small" />} onClick={() => setUploadOpen(true)}>
          {t("equipment.details.uploadCertificate")}
        </Button>
      </Stack>
      {read.error !== undefined ? (
        <LoadErrorAlert message={t("equipment.record.calibrations.loadFailed")} onRetry={read.retry} />
      ) : !read.data ? (
        <TableSkeleton rows={2} cols={5} />
      ) : read.data.length === 0 ? (
        <Typography variant="body2" color="text.secondary">{t("equipment.record.calibrations.none")}</Typography>
      ) : (
        <DetailTable labelledBy="equip-calibrations-heading" columns={columns} rows={read.data} getRowId={(c) => c.taskId} dense={false} />
      )}

      <SectionCard title={t("equipment.details.certificatesTitle")}>
        <EquipmentDocumentList
          equipmentId={id}
          refreshKey={revision}
          onDirtyChange={onDocumentsDirty}
          onDocumentChanged={() => onDocumentsChanged()}
        />
      </SectionCard>

      <UploadEquipmentDocumentDialog
        open={uploadOpen}
        equipmentId={id}
        onClose={() => setUploadOpen(false)}
        onDirtyChange={onDocumentsDirty}
        onSuccess={() => {
          setUploadOpen(false);
          onDocumentsChanged(t("equipment.details.certificateUploaded"));
        }}
      />
    </Stack>
  );
}
