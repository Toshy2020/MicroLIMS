import { useCallback, useEffect, useState } from "react";
import { Box, Button, FormControl, InputLabel, MenuItem, Select, Stack, Typography } from "@mui/material";
import { AuditHistoryList } from "../../../../components/AuditHistoryDialog";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../../components/TableSkeleton";
import { StatusBadge } from "../../../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { useAuth } from "../../../../contexts/AuthContext";
import { useTranslation } from "../../../../i18n";
import { PERMISSIONS } from "../../../../routes/routes";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../../utils/formatDate";
import { useStabilityRead } from "../../../stability/useStabilityRead";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import type { EquipmentItem, EquipmentStatusHistoryItem, EquipmentTaskItem, InstrumentHistoryResponse } from "../types/equipmentTypes";
import { secondLine } from "../components/equipmentCells";

interface Props {
  equipment: EquipmentItem;
  statusHistory: EquipmentStatusHistoryItem[] | undefined;
  statusHistoryFailed: boolean;
  onRetryStatusHistory: () => void;
  revision: number;
  // The year record to put on paper: the page prints it instead of itself. null = nothing to print.
  onPrintable: (record: InstrumentHistoryResponse | null) => void;
}

const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "—");

export function HistoryTab({ equipment, statusHistory, statusHistoryFailed, onRetryStatusHistory, revision, onPrintable }: Props) {
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canSeeAudit = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const id = equipment.id;
  const [currentYear] = useState(() => new Date().getFullYear());
  const [year, setYear] = useState(currentYear);
  const [auditOpen, setAuditOpen] = useState(false);
  const load = useCallback(
    (_signal: AbortSignal) => EquipmentPlanService.getInstrumentHistory(id, year),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, year, revision]
  );
  const record = useStabilityRead(load);
  const history = record.data;
  // Only a record read for the chosen year is printed.
  const printable = history && !record.stale ? history : null;
  useEffect(() => {
    onPrintable(printable);
    return () => onPrintable(null);
  }, [printable, onPrintable]);

  const statusColumns: DetailColumn<EquipmentStatusHistoryItem>[] = [
    { key: "when", label: t("equipment.historyTab.when"), rowHeader: true, render: (h) => formatUtcDateTime(h.changedAt) },
    {
      key: "change", label: t("equipment.historyTab.change"),
      render: (h) => `${t(`equipment.status.${h.previousStatus}`)} → ${t(`equipment.status.${h.newStatus}`)}`
    },
    { key: "reason", label: t("equipment.historyTab.reason"), render: (h) => h.comment || "—" },
    {
      key: "by", label: t("equipment.historyTab.changedBy"),
      render: (h) => (
        <>
          <Box component="span" sx={{ display: "block" }}>
            {h.changedByName || t(h.changedByUserId == null ? "equipment.details.systemAutomatic" : "equipment.details.unknownUser")}
          </Box>
          {h.signatureMeaning && <Box component="span" sx={secondLine}>{h.signatureMeaning}</Box>}
        </>
      )
    }
  ];
  const taskColumns: DetailColumn<EquipmentTaskItem>[] = [
    { key: "task", label: t("equipment.historyTab.task"), rowHeader: true, render: (task) => t(`equipment.historyTab.taskTypes.${task.type}`, { defaultValue: task.type }) },
    { key: "planned", label: t("equipment.historyTab.planned"), render: (task) => date(task.originalDueDate) },
    { key: "done", label: t("equipment.historyTab.done"), render: (task) => date(task.completedOn) },
    { key: "status", label: t("equipment.historyTab.status"), render: (task) => <StatusBadge status={task.status} /> },
    { key: "evidence", label: t("equipment.historyTab.evidence"), render: (task) => task.evidenceLabel || "—" }
  ];

  return (
    <Stack spacing={2}>
        <Typography component="h2" variant="subtitle1" id="equip-status-changes" sx={{ fontWeight: 700 }}>
          {t("equipment.historyTab.statusChanges")}
        </Typography>
        {statusHistoryFailed ? (
          <LoadErrorAlert message={t("equipment.record.statusHistoryFailed")} onRetry={onRetryStatusHistory} />
        ) : !statusHistory ? (
          <TableSkeleton rows={2} cols={4} />
        ) : statusHistory.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t("equipment.details.noStatusHistory")}</Typography>
        ) : (
          <DetailTable labelledBy="equip-status-changes" columns={statusColumns} rows={statusHistory} getRowId={(h) => h.id} dense={false} />
        )}

        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Typography component="h2" variant="subtitle1" id="equip-planned-done" sx={{ fontWeight: 700 }}>
            {t("equipment.historyTab.plannedAndDone")}
          </Typography>
          <FormControl size="small" sx={{ minWidth: 120 }}>
            <InputLabel id="equip-record-year-label">{t("equipment.historyTab.year")}</InputLabel>
            <Select
              labelId="equip-record-year-label"
              label={t("equipment.historyTab.year")}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {[currentYear - 2, currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <MenuItem key={y} value={y}>{y}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <Button variant="outlined" size="small" disabled={!printable} onClick={() => window.print()}>
            {t("equipment.historyTab.print")}
          </Button>
        </Stack>
        {record.error !== undefined ? (
          <LoadErrorAlert message={t("equipment.historyTab.recordFailed")} onRetry={record.retry} />
        ) : !history ? (
          <TableSkeleton rows={3} cols={5} />
        ) : history.tasks.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t("equipment.historyTab.noTasks")}</Typography>
        ) : (
          <DetailTable labelledBy="equip-planned-done" columns={taskColumns} rows={history.tasks} getRowId={(task) => task.id} dense={false} />
        )}

        {canSeeAudit && (
          <Box>
            <Button variant="text" aria-expanded={auditOpen} onClick={() => setAuditOpen((v) => !v)}>
              {t(auditOpen ? "equipment.historyTab.hideAudit" : "equipment.historyTab.showAudit")}
            </Button>
            {auditOpen && <AuditHistoryList key={equipment.version} entityName="EquipmentInventory" entityId={id} />}
          </Box>
        )}
    </Stack>
  );
}
