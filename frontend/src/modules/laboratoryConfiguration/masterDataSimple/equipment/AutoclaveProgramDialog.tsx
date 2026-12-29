import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import axios from "axios";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import {
  EquipmentConfigurationService,
  type AutoclaveProgram,
  type ConfiguredEquipmentSummary,
  type SaveAutoclaveProgramRequest
} from "../services/EquipmentConfigurationService";

interface ProgramFormState {
  programCode: string;
  programName: string;
  loadType: string;
  temperature: string;
  cycleTimeMinutes: string;
  isActive: boolean;
  comment: string;
}

const toForm = (p: AutoclaveProgram): ProgramFormState => ({
  programCode: p.programCode,
  programName: p.programName,
  loadType: p.loadType,
  temperature: String(p.temperature),
  cycleTimeMinutes: String(p.cycleTimeMinutes),
  isActive: p.isActive,
  comment: ""
});

interface AutoclaveProgramDialogProps {
  open: boolean;
  equipment: ConfiguredEquipmentSummary | null;
  editingProgram: AutoclaveProgram | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onExited?: () => void;
}

export function AutoclaveProgramDialog({
  open,
  equipment,
  editingProgram,
  onSaved,
  onClose,
  onDirtyChange,
  onExited
}: AutoclaveProgramDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const reloadAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => reloadAbortRef.current?.abort(), []);

  const [form, setForm] = useState<ProgramFormState>({
    programCode: "",
    programName: "",
    loadType: "Media",
    temperature: "121",
    cycleTimeMinutes: "15",
    isActive: true,
    comment: ""
  });
  const formRef = useRef(form);
  formRef.current = form;
  const [baseVersion, setBaseVersion] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState<Partial<Record<keyof ProgramFormState, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<{ temperature?: string; cycleTimeMinutes?: string }>({});
  const [saving, setSaving] = useState(false);

  const initialRef = useRef<ProgramFormState>(form);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    const next: ProgramFormState = editingProgram
      ? toForm(editingProgram)
      : { programCode: "", programName: "", loadType: "Media", temperature: "121", cycleTimeMinutes: "15", isActive: true, comment: "" };
    setForm(next);
    initialRef.current = next;
    setBaseVersion(editingProgram?.version);
    setError(null);
    setFieldErrors({});
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
  }, [open, editingProgram]);

  const isDirty = open && JSON.stringify(form) !== JSON.stringify(initialRef.current);
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      if (isDirty) onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);
  const guard = useDiscardGuard(isDirty && !reloading && !saving, onClose);

  const handleReload = async () => {
    if (!editingProgram || reloading) return;
    const controller = new AbortController();
    reloadAbortRef.current = controller;
    setReloading(true);
    try {
      const freshList = await EquipmentConfigurationService.getAutoclavePrograms(editingProgram.equipmentId, undefined, controller.signal);
      if (controller.signal.aborted) return;
      const fresh = freshList.find((p) => p.id === editingProgram.id);
      if (!fresh) {
        setError(t("equipmentSettings.reloadFailed"));
        return;
      }
      setBaseVersion(fresh.version);
      const freshForm = toForm(fresh);
      const { merged, conflicts } = mergeReloadedFields(formRef.current, initialRef.current, freshForm, [
        "programCode",
        "programName",
        "loadType",
        "temperature",
        "cycleTimeMinutes",
        "isActive"
      ]);
      const nextConflicts: Partial<Record<keyof ProgramFormState, string>> = {};
      for (const c of conflicts) {
        nextConflicts[c.field] = t("equipmentSettings.record.programDialog.savedByOther", {
          value: typeof c.savedValue === "boolean" ? (c.savedValue ? t("common.active") : t("common.inactive")) : String(c.savedValue)
        });
      }
      setForm({ ...merged, comment: formRef.current.comment });
      setFieldConflicts(nextConflicts);
      initialRef.current = freshForm;
      setConflict(false);
      setError(null);
      setReloadedNote(true);
      await onSaved();
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setError(getErrorMessage(err, t("equipmentSettings.reloadFailed")));
      }
    } finally {
      if (!controller.signal.aborted) setReloading(false);
    }
  };

  const handleSubmit = async () => {
    if (saving || reloading || conflict) return;
    const nextFieldErrors: { temperature?: string; cycleTimeMinutes?: string } = {};
    const tempVal = Number(form.temperature);
    const cycleVal = Number(form.cycleTimeMinutes);
    if (!form.temperature.trim() || !Number.isFinite(tempVal)) {
      nextFieldErrors.temperature = t("equipmentSettings.record.programDialog.temperatureInvalid");
    }
    if (!form.cycleTimeMinutes.trim() || !Number.isFinite(cycleVal) || !Number.isInteger(cycleVal)) {
      nextFieldErrors.cycleTimeMinutes = t("equipmentSettings.record.programDialog.cycleTimeInvalid");
    }
    setFieldErrors(nextFieldErrors);
    if (!form.programCode.trim() || !form.programName.trim() || !form.loadType.trim()) {
      setError(t("equipmentPage.autoclave.requiredFields"));
      return;
    }
    if (Object.keys(nextFieldErrors).length > 0) return;
    if (editingProgram && !form.comment.trim()) {
      setError(t("equipmentSettings.record.programDialog.reasonRequired"));
      return;
    }
    const targetEquipmentId = editingProgram?.equipmentId ?? equipment?.id;
    if (!targetEquipmentId) return;

    const req: SaveAutoclaveProgramRequest = {
      id: editingProgram?.id,
      equipmentId: targetEquipmentId,
      programCode: form.programCode.trim(),
      programName: form.programName.trim(),
      loadType: form.loadType.trim(),
      temperature: tempVal,
      cycleTimeMinutes: cycleVal,
      isActive: form.isActive,
      comment: form.comment.trim() || (editingProgram ? undefined : "Initial program configuration")
    };

    setSaving(true);
    setError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    try {
      await EquipmentConfigurationService.saveAutoclaveProgram(targetEquipmentId, req, baseVersion);
      onClose();
      await onSaved();
    } catch (err: unknown) {
      if (editingProgram && axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
      } else {
        setError(getErrorMessage(err, t("equipmentPage.autoclave.saveError")));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <FloatingDialog
        open={open}
        busy={saving || reloading}
        onClose={() => { if (!reloading && !saving) guard.requestClose(); }}
        onExited={onExited}
        maxWidth="sm"
        titleSx={{ fontWeight: 700 }}
        title={
          editingProgram
            ? t("equipmentSettings.record.programDialog.editTitle", { code: editingProgram.programCode })
            : t("equipmentSettings.record.programDialog.addTitle")
        }
        actions={
          <>
            <Button onClick={guard.requestClose} variant="outlined" disabled={saving || reloading} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void handleSubmit()} variant="contained" disabled={saving || reloading || conflict} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
              {saving ? t("common.saving") : t("equipmentPage.autoclave.saveProgram")}
            </Button>
          </>
        }
      >
        {conflict && (
          <Alert severity="warning" icon={<WarningAmberIcon fontSize="small" />} role="alert" sx={{ mb: 2, bgcolor: theme.custom.status.inconclusive.bg, color: theme.custom.status.inconclusive.text, border: `1px solid ${theme.custom.status.inconclusive.border}` }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("equipmentSettings.record.programDialog.conflictTitle")}</Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>{t("equipmentSettings.record.programDialog.conflictDesc")}</Typography>
            <Button size="small" variant="outlined" color="inherit" disabled={reloading} onClick={() => void handleReload()} sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border }}>
              {t("equipmentSettings.reloadLatest")}
            </Button>
          </Alert>
        )}
        {reloadedNote && (
          <Alert severity={Object.keys(fieldConflicts).length > 0 ? "warning" : "info"} role="status" sx={{ mb: 2 }}>
            {Object.keys(fieldConflicts).length > 0
              ? t("equipmentSettings.record.programDialog.reloadedConflictNote")
              : t("equipmentSettings.record.programDialog.reloadedNote")}
          </Alert>
        )}
        {error && <Alert severity="error" role="alert" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <Box>
            <Typography variant="caption" color="text.secondary">{t("equipmentPage.autoclave.autoclaveEquipment")}</Typography>
            <Typography variant="body1" sx={{ fontWeight: 700 }}>
              {editingProgram ? `${editingProgram.autoclaveCode}: ${editingProgram.autoclaveName}` : `${equipment?.code ?? ""}: ${equipment?.name ?? ""}`}
            </Typography>
          </Box>
          <TextField label={t("equipmentPage.autoclave.programCodeLabel")} value={form.programCode} onChange={(e) => setForm((p) => ({ ...p, programCode: e.target.value }))} helperText={fieldConflicts.programCode} fullWidth required slotProps={{ inputLabel: { required: false } }} />
          <TextField label={t("equipmentPage.autoclave.programNameLabel")} value={form.programName} onChange={(e) => setForm((p) => ({ ...p, programName: e.target.value }))} helperText={fieldConflicts.programName} fullWidth required slotProps={{ inputLabel: { required: false } }} />
          <TextField label={t("equipmentPage.autoclave.loadTypeLabel")} value={form.loadType} onChange={(e) => setForm((p) => ({ ...p, loadType: e.target.value }))} helperText={fieldConflicts.loadType} fullWidth required slotProps={{ inputLabel: { required: false } }} />
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
            <TextField label={t("equipmentPage.autoclave.temperatureLabel")} type="number" value={form.temperature} onChange={(e) => { setForm((p) => ({ ...p, temperature: e.target.value })); setFieldErrors((p) => ({ ...p, temperature: undefined })); }} error={Boolean(fieldErrors.temperature)} helperText={fieldErrors.temperature ?? fieldConflicts.temperature} required slotProps={{ inputLabel: { required: false } }} />
            <TextField label={t("equipmentPage.autoclave.cycleTimeLabel")} type="number" value={form.cycleTimeMinutes} onChange={(e) => { setForm((p) => ({ ...p, cycleTimeMinutes: e.target.value })); setFieldErrors((p) => ({ ...p, cycleTimeMinutes: undefined })); }} error={Boolean(fieldErrors.cycleTimeMinutes)} helperText={fieldErrors.cycleTimeMinutes ?? fieldConflicts.cycleTimeMinutes} required slotProps={{ inputLabel: { required: false } }} />
          </Box>
          <FormControl fullWidth size="small">
            <InputLabel id="autoclave-program-status-label">{t("equipmentPage.autoclave.programStatusAria")}</InputLabel>
            <Select labelId="autoclave-program-status-label" label={t("equipmentPage.autoclave.programStatusAria")} value={form.isActive ? "Active" : "Inactive"} onChange={(e) => setForm((p) => ({ ...p, isActive: e.target.value === "Active" }))}>
              <MenuItem value="Active">{t("common.active")}</MenuItem>
              <MenuItem value="Inactive">{t("common.inactive")}</MenuItem>
            </Select>
          </FormControl>
          <TextField
            label={editingProgram ? t("equipmentSettings.record.programDialog.reasonLabel") : t("equipmentSettings.record.programDialog.commentLabel")}
            value={form.comment}
            onChange={(e) => setForm((p) => ({ ...p, comment: e.target.value }))}
            required={Boolean(editingProgram)}
            multiline
            rows={2}
            fullWidth
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </Stack>
      </FloatingDialog>
      {guard.confirmation}
    </>
  );
}
