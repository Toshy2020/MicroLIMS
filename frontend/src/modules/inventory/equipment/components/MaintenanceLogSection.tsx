import { useEffect, useRef, useState } from "react";
import {
  Box,
  Typography,
  Button,
  Alert,
  TextField,
  Stack
} from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../../components/TableSkeleton";
import { StatusBadge, ToneBadge } from "../../../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../../utils/formatDate";
import type { MaintenanceLogEntryResponse } from "../types/equipmentTypes";
import { useTranslation } from "../../../../i18n";
import { secondLine } from "./equipmentCells";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";

interface Props {
  equipmentId: number;
  equipmentCode?: string;
  // Raised by the page after it added an entry, so the list is read again.
  refreshKey?: number;
  onLogChanged?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function MaintenanceLogSection({ equipmentId, equipmentCode = "", refreshKey = 0, onLogChanged, onDirtyChange }: Props) {
  const { t } = useTranslation("inventory");
  const [entries, setEntries] = useState<MaintenanceLogEntryResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Voiding state
  const [voidTarget, setVoidTarget] = useState<MaintenanceLogEntryResponse | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidSigning, setVoidSigning] = useState(false);
  const voidMeaning = useSignatureMeaning(voidTarget && voidSigning ? "MaintenanceEntryVoided" : null);
  const [voidError, setVoidError] = useState<string | null>(null);

  const isDirty = Boolean(voidTarget) && (voidReason.length > 0 || voidSigning);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  const loadRef = useRef<AbortController | null>(null);
  const loadEntries = async () => {
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    try {
      setLoading(true);
      setError(null);
      const data = await EquipmentPlanService.getMaintenanceLog(equipmentId, controller.signal);
      if (controller.signal.aborted) return;
      setEntries(data);
    } catch {
      if (!controller.signal.aborted) setError(t("equipment.maintenance.loadError"));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    void loadEntries();
    return () => loadRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equipmentId, refreshKey]);

  const handleVoidSign = async (password: string) => {
    if (!voidTarget) return;
    await EquipmentPlanService.voidLogEntry(voidTarget.id, {
      reason: voidReason.trim(),
      password
    });
    setVoidSigning(false);
    setVoidTarget(null);
    setVoidReason("");
    await loadEntries();
    onLogChanged?.();
  };

  const handleVoidCancel = () => {
    setVoidTarget(null);
    setVoidReason("");
    setVoidError(null);
    setVoidSigning(false);
  };

  const cancelRef = useRef<HTMLButtonElement>(null);
  const voidGuard = useDiscardGuard(isDirty, handleVoidCancel);

  const openVoid = (entry: MaintenanceLogEntryResponse) => {
    setVoidTarget(entry);
    setVoidReason("");
    setVoidSigning(false);
    setVoidError(null);
  };

  const columns: DetailColumn<MaintenanceLogEntryResponse>[] = [
    { key: "date", label: t("equipment.maintenance.columns.date"), rowHeader: true, render: (e) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatLabCalendarDate(e.performedOn)}</Box> },
    { key: "type", label: t("equipment.maintenance.columns.type"), render: (e) => t(`equipment.maintenance.entryTypes.${e.entryType}`) },
    { key: "work", label: t("equipment.maintenance.columns.workDone"), render: (e) => e.workDone },
    {
      key: "parts", label: t("equipment.maintenance.columns.partsAndFindings"),
      render: (e) => (
        <>
          <Box component="span" sx={{ display: "block" }}>{e.partsReplaced || "—"}</Box>
          <Box component="span" sx={secondLine}>{e.findings || "—"}</Box>
        </>
      )
    },
    {
      key: "signedBy", label: t("equipment.maintenance.columns.performedBy"),
      render: (e) => (
        <>
          <Box component="span" sx={{ display: "block" }}>{e.performedByUserName || t("equipment.maintenance.userFallback", { id: e.performedByUserId })}</Box>
          <Box component="span" sx={secondLine}>{formatUtcDateTime(e.recordedAt)}</Box>
        </>
      )
    },
    {
      key: "status", label: t("equipment.maintenance.columns.status"),
      render: (e) => e.voidedAt ? (
        <>
          <StatusBadge status="Voided" label={t("equipment.maintenance.voided")} />
          <Box component="span" sx={secondLine}>
            {t("equipment.maintenance.voidedDetail", { userId: e.voidedByUserId, reason: e.voidReason, at: formatUtcDateTime(e.voidedAt) })}
          </Box>
        </>
      ) : (
        <ToneBadge tone="notDetected" label={t("equipment.maintenance.recorded")} />
      )
    },
    {
      key: "actions", label: t("equipment.maintenance.columns.actions"), hiddenLabel: true,
      render: (e) => e.voidedAt ? null : (
        <Button
          size="small"
          color="error"
          onClick={() => openVoid(e)}
          aria-label={`${t("equipment.maintenance.voidActionTooltip")}: ${formatLabCalendarDate(e.performedOn)}`}
        >
          {t("equipment.maintenance.voidButton")}
        </Button>
      )
    }
  ];

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t("equipment.maintenance.subtitle")}
      </Typography>

      {error && <LoadErrorAlert message={error} onRetry={() => void loadEntries()} />}

      {loading && entries.length === 0 ? (
        <TableSkeleton rows={3} cols={6} />
      ) : entries.length > 0 ? (
        <DetailTable label={t("equipment.details.tabs.logbook")} columns={columns} rows={entries} getRowId={(e) => e.id} dense={false} />
      ) : error ? null : (
        <Typography variant="body2" color="text.secondary">
          {t("equipment.maintenance.empty")}
        </Typography>
      )}

      {/* Void Entry Dialog */}
      <FloatingDialog
        open={Boolean(voidTarget) && !voidSigning}
        title={t("equipment.maintenance.voidDialogTitle")}
        onClose={voidGuard.requestClose}
        maxWidth="xs"
        initialFocusRef={cancelRef}
        actions={
          <>
            <Button ref={cancelRef} onClick={voidGuard.requestClose} color="inherit">
              {t("common.cancel")}
            </Button>
            <Button
              variant="contained"
              color="error"
              onClick={() => {
                if (!voidReason.trim()) {
                  setVoidError(t("equipment.maintenance.voidReasonRequired"));
                  return;
                }
                setVoidSigning(true);
              }}
              disabled={!voidReason.trim()}
            >
              {t("equipment.maintenance.continueToSign")}
            </Button>
          </>
        }
      >
        <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 2 }}>
          {t("equipment.maintenance.voidDialogBody")}
        </Typography>

        {voidError && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setVoidError(null)}>
            {voidError}
          </Alert>
        )}

        {voidTarget && (
          <Box sx={{ mb: 2, p: 1.5, bgcolor: "background.default", borderRadius: 1 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600 }}>
              {formatLabCalendarDate(voidTarget.performedOn)} · {t(`equipment.maintenance.entryTypes.${voidTarget.entryType}`)}
            </Typography>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
              {voidTarget.workDone}
            </Typography>
          </Box>
        )}

        <Stack spacing={2}>
          <TextField
            id="void-log-reason"
            label={t("equipment.maintenance.voidReasonLabel")}
            multiline
            rows={2}
            size="small"
            required
            fullWidth
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            placeholder={t("equipment.maintenance.voidReasonPlaceholder")}
          />
        </Stack>
      </FloatingDialog>
      {voidGuard.confirmation}

      {voidTarget && (
        <SignatureDialog
          open={voidSigning}
          stepName={t("signature.voidLogStep")}
          confirmLabel={t("signature.signAndVoid")}
          confirmColor="error"
          details={{
            facts: [
              ...(equipmentCode ? [{ label: t("signature.equipment"), value: equipmentCode }] : []),
              { label: t("signature.entry"), value: `#${voidTarget.id}` },
              { label: t("signature.entryType"), value: t(`equipment.maintenance.entryTypes.${voidTarget.entryType}`) },
              { label: t("signature.datePerformed"), value: formatLabCalendarDate(voidTarget.performedOn) },
              { label: t("signature.workDone"), value: voidTarget.workDone }
            ],
            reason: { label: t("equipment.maintenance.voidReasonLabel"), value: voidReason.trim() }
          }}
          meaningStatement={voidMeaning.text ?? ""}
          onCancel={() => setVoidSigning(false)}
          onConfirm={handleVoidSign}
        />
      )}
    </Box>
  );
}
