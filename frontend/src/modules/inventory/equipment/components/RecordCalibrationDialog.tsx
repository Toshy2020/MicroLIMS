import { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Typography,
  Alert,
  AlertTitle,
  Link,
  Stack
} from "@mui/material";
import { toast } from "sonner";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { Ltr } from "../../../../components/Ltr";
import { monospaceFontFamily } from "../../../../theme/palette";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { UploadEquipmentDocumentDialog } from "./UploadEquipmentDocumentDialog";
import { formatLabCalendarDate, formatLabDate } from "../../../../utils/formatDate";
import type {
  EquipmentDocument,
  EquipmentTaskResponse,
  RecordCalibrationRequest,
  IntervalUnit
} from "../types/equipmentTypes";
import { DateField } from "../../../../components/DateField";
import { useTranslation } from "../../../../i18n";

interface Props {
  open: boolean;
  equipmentId: number;
  equipmentCode?: string;
  instrumentType?: string;
  // The calibration plan, for the "after you sign" sentence.
  intervalValue?: number | null;
  intervalUnit?: IntervalUnit | null;
  // The server's answer: only an overdue instrument returns to service by signing.
  returnsToService?: boolean;
  // The instrument's current calibration due date, if it has one.
  dueDate?: string | null;
  onClose: () => void;
  onSuccess: (task: EquipmentTaskResponse) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function RecordCalibrationDialog({
  open,
  equipmentId,
  equipmentCode = "",
  instrumentType,
  intervalValue,
  intervalUnit,
  returnsToService = false,
  dueDate,
  onClose,
  onSuccess,
  onDirtyChange
}: Props) {
  const { t } = useTranslation("inventory");
  const [documents, setDocuments] = useState<EquipmentDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [calibratedOn, setCalibratedOn] = useState<string>("");
  const [certificateNextDue, setCertificateNextDue] = useState<string>("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(open && signing ? "CalibrationRecorded" : null);
  const [error, setError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadDirty, setUploadDirty] = useState(false);

  const isDirty = open && (Boolean(selectedDocId || calibratedOn || certificateNextDue || signing) || uploadDirty);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  const loadRef = useRef<AbortController | null>(null);
  const loadDocuments = async (autoSelectNewest = false) => {
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    try {
      setLoadingDocs(true);
      const docs = await EquipmentInventoryService.getDocuments(equipmentId, controller.signal);
      if (controller.signal.aborted) return;
      const currentCerts = docs.filter(
        (d) => d.status === "Current" && d.documentType === "CalibrationCertificate"
      );
      setDocuments(currentCerts);
      if (autoSelectNewest && currentCerts.length > 0) {
        // Find latest uploaded
        const sorted = [...currentCerts].sort(
          (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
        );
        setSelectedDocId(sorted[0].id.toString());
      }
    } catch {
      if (!controller.signal.aborted) setError(t("equipment.recordCalibrationDialog.errors.loadError"));
    } finally {
      if (!controller.signal.aborted) setLoadingDocs(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadDocuments();
      setSelectedDocId("");
      setCalibratedOn("");
      setCertificateNextDue("");
      setSigning(false);
      setError(null);
    }
    return () => loadRef.current?.abort();
  }, [open, equipmentId]);

  // Without an interval the system cannot work out the next due date, and a due date is not dropped.
  const nextDueRequired = Boolean(dueDate) && !(intervalValue && intervalUnit);
  const canContinue = Boolean(selectedDocId && calibratedOn && (!nextDueRequired || certificateNextDue));

  const handleContinueToSign = () => {
    setError(null);

    if (!selectedDocId) {
      setError(t("equipment.recordCalibrationDialog.errors.certificateRequired"));
      return;
    }
    if (!calibratedOn) {
      setError(t("equipment.recordCalibrationDialog.errors.dateRequired"));
      return;
    }

    setSigning(true);
  };

  const guard = useDiscardGuard(isDirty, onClose);

  const openCertificate = async () => {
    try {
      const blob = await EquipmentInventoryService.getDocumentContent(Number(selectedDocId), equipmentId);
      window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("equipment.documents.retrieveError"), { duration: Infinity });
    }
  };

  const selectedDoc = documents.find((d) => d.id.toString() === selectedDocId);
  const fileName = selectedDoc?.originalFileName ?? "";

  const handleSignConfirm = async (password: string) => {
    const payload: RecordCalibrationRequest = {
      certificateDocumentId: Number(selectedDocId),
      calibratedOn,
      certificateNextDue: certificateNextDue || null,
      password
    };
    const task = await EquipmentPlanService.recordCalibration(equipmentId, payload);
    setSigning(false);
    onSuccess(task);
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open && !signing}
        title={t("equipment.recordCalibrationDialog.title")}
        onClose={guard.requestClose}
        maxWidth="sm"
        actions={
          <>
            <Button onClick={guard.requestClose} color="inherit">
              {t("common.cancel")}
            </Button>
            <Button
              id="record-calibration-submit"
              variant="contained"
              onClick={handleContinueToSign}
              disabled={!canContinue || loadingDocs}
            >
              {t("equipment.recordCalibrationDialog.continueToSign")}
            </Button>
          </>
        }
      >
        <Typography variant="body2" sx={{ mb: 0.5 }}>
          <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}><Ltr>{equipmentCode}</Ltr></Box>{" "}
          <Box component="span" sx={{ color: "text.secondary" }}>{instrumentType}</Box>
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 2 }}>
          {t("equipment.recordCalibrationDialog.step")}
        </Typography>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        <Stack spacing={2.5}>
          {/* Certificate Selection + Upload Button */}
          <Box>
            <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
              <FormControl size="small" fullWidth>
                <InputLabel id="cert-select-label">{t("equipment.recordCalibrationDialog.certificateLabel")}</InputLabel>
                <Select
                  labelId="cert-select-label"
                  id="record-cal-cert-select"
                  value={selectedDocId}
                  label={t("equipment.recordCalibrationDialog.certificateLabel")}
                  onChange={(e) => setSelectedDocId(e.target.value)}
                  disabled={loadingDocs}
                >
                  {documents.length === 0 ? (
                    <MenuItem value="" disabled>
                      {loadingDocs ? t("equipment.recordCalibrationDialog.loadingCertificates") : t("equipment.recordCalibrationDialog.noCertificates")}
                    </MenuItem>
                  ) : (
                    documents.map((d) => (
                      <MenuItem key={d.id} value={d.id.toString()}>
                        {d.originalFileName} ({formatLabDate(d.uploadedAt)})
                      </MenuItem>
                    ))
                  )}
                </Select>
              </FormControl>
              <Button
                variant="outlined"
                size="small"
                startIcon={<UploadFileIcon fontSize="small" />}
                onClick={() => setUploadOpen(true)}
                sx={{ minWidth: 140, height: 40, textTransform: "none", fontSize: 12 }}
              >
                {t("equipment.recordCalibrationDialog.uploadNew")}
              </Button>
            </Box>
            {selectedDocId && (
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                <Link component="button" type="button" onClick={() => void openCertificate()} sx={{ verticalAlign: "baseline", minHeight: 24 }}>
                  {t("equipment.recordCalibrationDialog.openCertificate")}
                </Link>{" "}
                <Box component="span" sx={{ color: "text.secondary" }}>{t("equipment.recordCalibrationDialog.compare")}</Box>
              </Typography>
            )}
            {documents.length === 0 && !loadingDocs && (
              <Typography sx={(theme) => ({ fontSize: 12, color: theme.custom.status.inconclusive.text, mt: 0.5 })}>
                {t("equipment.recordCalibrationDialog.certificateRequiredHint")}
              </Typography>
            )}
          </Box>

          {/* Calibration Date */}
          <DateField
            label={t("equipment.recordCalibrationDialog.calibrationDate")}
            required
            fullWidth
            value={calibratedOn}
            onChange={(v) => setCalibratedOn(v)}
            helperText={t("equipment.recordCalibrationDialog.calibrationDateHelper")}
          />

          {/* Certificate Next-Due Date (Optional) */}
          <DateField
            label={t(nextDueRequired ? "equipment.recordCalibrationDialog.nextDueRequiredLabel" : "equipment.recordCalibrationDialog.nextDueLabel")}
            fullWidth
            required={nextDueRequired}
            value={certificateNextDue}
            onChange={(v) => setCertificateNextDue(v)}
            helperText={t(nextDueRequired ? "equipment.recordCalibrationDialog.nextDueRequiredHelper" : "equipment.recordCalibrationDialog.nextDueHelper")}
          />

          <Alert severity="info">
            <AlertTitle>{t("equipment.recordCalibrationDialog.afterTitle")}</AlertTitle>
            <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }}>
              <li>
                {intervalValue && intervalUnit
                  ? t("equipment.recordCalibrationDialog.afterNextDue", {
                      interval: t(`equipment.record.interval.${intervalUnit}`, { count: intervalValue })
                    })
                  : t("equipment.recordCalibrationDialog.afterNextDueNoPlan")}
              </li>
              {returnsToService && <li>{t("equipment.recordCalibrationDialog.afterReturns", { code: equipmentCode })}</li>}
            </Box>
          </Alert>
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={open && signing}
        stepName={t("signature.recordCalStep")}
        confirmLabel={t("signature.signAndRecord")}
        details={{
          facts: [
            ...(equipmentCode ? [{ label: t("signature.equipment"), value: equipmentCode }] : []),
            ...(calibratedOn ? [{ label: t("signature.calibrationDate"), value: formatLabCalendarDate(calibratedOn) }] : []),
            ...(fileName ? [{ label: t("signature.certificate"), value: fileName }] : []),
            ...(certificateNextDue
              ? [{ label: t("signature.nextDueDate"), value: formatLabCalendarDate(certificateNextDue) }]
              : [])
          ]
        }}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => setSigning(false)}
        onConfirm={handleSignConfirm}
      />

      {guard.confirmation}

      <UploadEquipmentDocumentDialog
        open={uploadOpen}
        equipmentId={equipmentId}
        onClose={() => setUploadOpen(false)}
        onDirtyChange={setUploadDirty}
        onSuccess={() => {
          setUploadOpen(false);
          loadDocuments(true);
        }}
      />
    </>
  );
}
