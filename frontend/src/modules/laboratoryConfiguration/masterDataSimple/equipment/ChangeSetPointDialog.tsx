import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import axios from "axios";
import { toast } from "sonner";
import { DirectionalIcon } from "../../../../components/DirectionalIcon";
import { FieldHint, hintDescribedBy } from "../../../../components/FieldHint";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { getEquipmentHints } from "../hints";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary,
  type EquipmentResponse
} from "../services/EquipmentConfigurationService";

interface ChangeSetPointDialogProps {
  open: boolean;
  equipment: ConfiguredEquipmentSummary | null;
  onClose: () => void;
  onSaved: (updated: EquipmentResponse) => Promise<void>;
  onReloaded?: (fresh: EquipmentResponse) => void | Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onExited?: () => void;
}

interface FormState {
  newSetPoint: string;
  reason: string;
}

export function ChangeSetPointDialog({
  open,
  equipment,
  onClose,
  onSaved,
  onReloaded,
  onDirtyChange,
  onExited
}: ChangeSetPointDialogProps) {
  const { t } = useTranslation("masterData");
  const hints = useMemo(() => getEquipmentHints(t), [t]);
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const reloadAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => reloadAbortRef.current?.abort(), []);

  const [step, setStep] = useState<1 | 2>(1);
  const [form, setForm] = useState<FormState>({ newSetPoint: "", reason: "" });
  const formRef = useRef(form);
  formRef.current = form;
  const [baseVersion, setBaseVersion] = useState<number | undefined>(undefined);
  const [currentSetPoint, setCurrentSetPoint] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflict, setFieldConflict] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const initialRef = useRef<FormState>({ newSetPoint: "", reason: "" });
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened || !equipment) return;
    const sp = equipment.setPointTemperature != null ? String(equipment.setPointTemperature) : "";
    const init = { newSetPoint: sp, reason: "" };
    setForm(init);
    initialRef.current = init;
    setBaseVersion(equipment.version);
    setCurrentSetPoint(equipment.setPointTemperature ?? null);
    setStep(1);
    setError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflict(null);
  }, [open, equipment]);

  const isDirty = open && JSON.stringify(form) !== JSON.stringify(initialRef.current);
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      if (isDirty) onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);
  const guard = useDiscardGuard(isDirty && !reloading && !saving, onClose);

  const handleNext = () => {
    setError(null);
    if (!form.newSetPoint.trim() || !Number.isFinite(Number(form.newSetPoint))) {
      setError(t("equipmentSettings.record.setPointDialog.invalidValue"));
      return;
    }
    if (!form.reason.trim()) {
      setError(t("equipmentSettings.record.setPointDialog.reasonRequired"));
      return;
    }
    setStep(2);
  };

  const handleReload = async () => {
    if (!equipment || reloading) return;
    const controller = new AbortController();
    reloadAbortRef.current = controller;
    setReloading(true);
    try {
      const fresh = await EquipmentConfigurationService.getEquipmentById(equipment.id, controller.signal);
      if (controller.signal.aborted) return;
      setBaseVersion(fresh.version);
      setCurrentSetPoint(fresh.setPointTemperature ?? null);
      const freshForm: FormState = {
        newSetPoint: fresh.setPointTemperature != null ? String(fresh.setPointTemperature) : "",
        reason: initialRef.current.reason
      };
      const { merged, conflicts } = mergeReloadedFields(formRef.current, initialRef.current, freshForm, ["newSetPoint"]);
      setForm((prev) => ({ ...prev, newSetPoint: merged.newSetPoint }));
      setFieldConflict(
        conflicts.length > 0
          ? t("equipmentSettings.savedByOther", {
              value: fresh.setPointTemperature != null ? t("equipmentPage.tempValue", { value: fresh.setPointTemperature }) : t("equipmentSettings.emptyValue")
            })
          : null
      );
      initialRef.current = freshForm;
      setConflict(false);
      setError(null);
      setReloadedNote(true);
      await onReloaded?.(fresh);
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setError(getErrorMessage(err, t("equipmentSettings.reloadFailed")));
      }
    } finally {
      if (!controller.signal.aborted) setReloading(false);
    }
  };

  const handleSave = async () => {
    if (!equipment || saving || reloading) return;
    setError(null);
    if (!form.newSetPoint.trim() || !Number.isFinite(Number(form.newSetPoint))) {
      setError(t("equipmentSettings.record.setPointDialog.invalidValue"));
      setStep(1);
      return;
    }
    if (!form.reason.trim()) {
      setError(t("equipmentSettings.record.setPointDialog.reasonRequired"));
      return;
    }
    setSaving(true);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflict(null);
    try {
      const updated = await EquipmentConfigurationService.updateSetPoint(
        equipment.id,
        { newSetPoint: Number(form.newSetPoint), reason: form.reason.trim() },
        baseVersion
      );
      toast.success(t("equipmentSettings.record.setPointDialog.savedToast"));
      onClose();
      await onSaved(updated);
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
      } else {
        setError(getErrorMessage(err, t("equipmentSettings.record.setPointDialog.saveError")));
      }
    } finally {
      setSaving(false);
    }
  };

  const beforeText = currentSetPoint != null
    ? t("equipmentPage.tempValue", { value: currentSetPoint })
    : t("equipmentSettings.record.incubator.notSet");
  const afterText = form.newSetPoint.trim() && !Number.isNaN(Number(form.newSetPoint))
    ? t("equipmentPage.tempValue", { value: Number(form.newSetPoint) })
    : t("equipmentSettings.emptyValue");

  return (
    <>
      <FloatingDialog
        open={open}
        busy={saving || reloading}
        onClose={() => { if (!reloading && !saving) guard.requestClose(); }}
        onExited={onExited}
        maxWidth="sm"
        title={
          <Box component="span" sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
            <Typography component="span" sx={{ fontWeight: 700, fontSize: "1.125rem" }}>
              {t("equipmentSettings.record.setPointDialog.title")}
            </Typography>
            {equipment && (
              <Typography component="span" variant="body2" color="text.secondary">
                <Box component="span" sx={{ fontWeight: 700, color: "text.primary" }}>{equipment.code}</Box>{" "}
                {equipment.name}
              </Typography>
            )}
          </Box>
        }
        actions={
          step === 1 ? (
            <>
              <Button onClick={guard.requestClose} disabled={saving || reloading} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                {t("common.cancel")}
              </Button>
              <Button variant="contained" onClick={handleNext} disabled={conflict || reloading} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                {t("equipmentSettings.record.setPointDialog.nextStep")}
              </Button>
            </>
          ) : (
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", justifyContent: "flex-end", width: "100%" }}>
              <Button variant="outlined" startIcon={<DirectionalIcon><ArrowBackIcon fontSize="small" /></DirectionalIcon>} onClick={() => setStep(1)} disabled={saving || reloading} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                {t("equipmentSettings.record.setPointDialog.backStep")}
              </Button>
              <Button onClick={guard.requestClose} disabled={saving || reloading} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                {t("common.cancel")}
              </Button>
              <Button variant="contained" onClick={() => void handleSave()} disabled={saving || reloading || conflict} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                {saving ? t("equipmentSettings.record.setPointDialog.saving") : t("equipmentSettings.record.setPointDialog.saveChange")}
              </Button>
            </Stack>
          )
        }
      >
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
          {step === 1 ? t("equipmentSettings.record.setPointDialog.step1Label") : t("equipmentSettings.record.setPointDialog.step2Label")}
        </Typography>

        {conflict && (
          <Alert
            severity="warning"
            icon={<WarningAmberIcon fontSize="small" />}
            role="alert"
            sx={{ mb: 2, bgcolor: theme.custom.status.inconclusive.bg, color: theme.custom.status.inconclusive.text, border: `1px solid ${theme.custom.status.inconclusive.border}` }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("equipmentSettings.record.setPointDialog.conflictTitle")}</Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>{t("equipmentSettings.record.setPointDialog.conflictDesc")}</Typography>
            <Button size="small" variant="outlined" color="inherit" disabled={reloading} onClick={() => void handleReload()} sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border }}>
              {t("equipmentSettings.reloadLatest")}
            </Button>
          </Alert>
        )}

        {reloadedNote && (
          <Alert severity={fieldConflict ? "warning" : "info"} role="status" sx={{ mb: 2 }}>
            {fieldConflict ?? t("equipmentSettings.reloadedNote")}
          </Alert>
        )}

        {error && <Alert severity="error" role="alert" sx={{ mb: 2 }}>{error}</Alert>}

        {step === 1 ? (
          <Stack spacing={2}>
            <Box>
              <Typography variant="caption" color="text.secondary">{t("equipmentSettings.record.setPointDialog.currentLabel")}</Typography>
              <Typography variant="body1" sx={{ fontWeight: 700, color: "primary.main", fontVariantNumeric: "tabular-nums" }}>{beforeText}</Typography>
            </Box>
            <TextField
              label={t("equipmentSettings.record.setPointDialog.newLabel")}
              type="number"
              value={form.newSetPoint}
              onChange={(e) => setForm((prev) => ({ ...prev, newSetPoint: e.target.value }))}
              fullWidth
              required
              helperText={fieldConflict ?? undefined}
              slotProps={{ htmlInput: { step: "0.1" } }}
            />
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
              <TextField
                label={t("equipmentSettings.record.setPointDialog.reasonLabel")}
                placeholder={t("equipmentSettings.record.setPointDialog.reasonPlaceholder")}
                value={form.reason}
                onChange={(e) => setForm((prev) => ({ ...prev, reason: e.target.value }))}
                multiline
                rows={3}
                fullWidth
                required
                slotProps={{ input: { "aria-describedby": hintDescribedBy("equipment-reason-for-change") } }}
                helperText={t("equipmentSettings.record.setPointDialog.reasonHelper")}
              />
              <FieldHint id="equipment-reason-for-change" label={t("equipmentPage.incubator.reasonHintLabel")} hint={hints.reasonForChange} />
            </Stack>
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Typography variant="body2">{t("equipmentSettings.record.setPointDialog.reviewIntro")}</Typography>
            {isPhone ? (
              <Box sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 2 }}>
                <Stack spacing={0.75}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                    <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.setPointDialog.fieldColumn")}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("equipmentSettings.record.setPointDialog.fieldName")}</Typography>
                  </Box>
                  <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                    <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.setPointDialog.beforeColumn")}</Typography>
                    <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{beforeText}</Typography>
                  </Box>
                  <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                    <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.setPointDialog.afterColumn")}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{afterText}</Typography>
                  </Box>
                </Stack>
              </Box>
            ) : (
              <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 2 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={tableHeadSx}>
                      <TableCell>{t("equipmentSettings.record.setPointDialog.fieldColumn")}</TableCell>
                      <TableCell>{t("equipmentSettings.record.setPointDialog.beforeColumn")}</TableCell>
                      <TableCell>{t("equipmentSettings.record.setPointDialog.afterColumn")}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>{t("equipmentSettings.record.setPointDialog.fieldName")}</TableCell>
                      <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{beforeText}</TableCell>
                      <TableCell sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{afterText}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            <TextField
              label={t("equipmentSettings.record.setPointDialog.reasonLabel")}
              value={form.reason}
              onChange={(e) => setForm((prev) => ({ ...prev, reason: e.target.value }))}
              multiline
              rows={3}
              fullWidth
              required
              helperText={t("equipmentSettings.record.setPointDialog.reasonHelper")}
            />
          </Stack>
        )}
      </FloatingDialog>
      {guard.confirmation}
    </>
  );
}
