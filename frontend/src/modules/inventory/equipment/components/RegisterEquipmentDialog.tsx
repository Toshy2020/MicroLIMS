import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Box,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Typography,
  Divider,
  Alert,
  useTheme
} from "@mui/material";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import type { EquipmentFormState, EquipmentItem, UpdateEquipmentRecordRequest } from "../types/equipmentTypes";
import { serverMessage } from "../../../../utils/errorMessage";
import { brandColors } from "../../../../theme";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useMyLabs } from "../../../../hooks/useMyLabs";
import { useLaboratorySections } from "../../../../hooks/useLaboratorySections";
import { DateField } from "../../../../components/DateField";
import { useTranslation } from "../../../../i18n";
import { DraftGuard } from "../../../../components/DraftGuard";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useReloadedRecord } from "../../../../hooks/useReloadedRecord";
import { keepTypedFields } from "../keepTypedFields";

interface RegisterEquipmentDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
  editingItem: EquipmentItem | null;
  onDirtyChange?: (dirty: boolean) => void;
  guardSearch?: boolean;
  // Told when the record was read again after a conflict, so the page can read it too.
  onReloaded?: () => void;
}

const INITIAL_FORM: EquipmentFormState = {
  instrumentType: "",
  manufacturerName: "",
  serialNumber: "",
  firmwareVersion: "",
  code: "",
  location: "",
  calibrationDueDate: "",
  sectionId: ""
};

const toForm = (item: EquipmentItem): EquipmentFormState => ({
  instrumentType: item.instrumentType,
  manufacturerName: item.manufacturerName ?? "",
  serialNumber: item.serialNumber ?? "",
  firmwareVersion: item.firmwareVersion ?? "",
  code: item.code,
  location: item.location,
  calibrationDueDate: item.calibrationDueDate?.slice(0, 10) ?? "",
  sectionId: item.sectionId ?? ""
});

export function RegisterEquipmentDialog({
  open,
  onClose,
  onSuccess,
  editingItem,
  onDirtyChange,
  guardSearch = true,
  onReloaded
}: RegisterEquipmentDialogProps) {
  const theme = useTheme();
  const { t } = useTranslation("inventory");
  const [form, setForm] = useState<EquipmentFormState>(INITIAL_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  // The copy being edited: the one given, or the one read again after a conflict.
  const { current: record, reload } = useReloadedRecord(editingItem, (item) => EquipmentInventoryService.getById(item.id));

  // The laboratory select only offers the labs the caller belongs to (an
  // admin's useMyLabs codes cover both, per-lab users see just their own);
  // id/name are resolved from the full section list since useMyLabs's own
  // `labs` array doesn't always carry a real membership row for an admin.
  const { codes: myLabCodes } = useMyLabs();
  const { sections } = useLaboratorySections();
  const myLabSections = useMemo(
    () => sections.filter((s) => myLabCodes.includes(s.sectionCode)),
    [sections, myLabCodes]
  );

  // Keep the options list valid for an open editing record whose server section
  // might not be present in an asynchronously-updated myLabSections list.
  const sectionOptions = useMemo(() => {
    if (editingItem?.sectionId != null && !myLabSections.some((s) => s.sectionId === editingItem.sectionId)) {
      const serverSection = sections.find((s) => s.sectionId === editingItem.sectionId);
      if (serverSection) return [serverSection, ...myLabSections];
      return [
        {
          sectionId: editingItem.sectionId,
          sectionCode: "",
          sectionName: t("equipment.registerDialog.laboratory"),
          departmentId: 0,
          departmentCode: "",
          departmentName: ""
        },
        ...myLabSections
      ];
    }
    return myLabSections;
  }, [editingItem?.sectionId, myLabSections, sections, t]);

  const initialSnapshotRef = useRef<string>(JSON.stringify(INITIAL_FORM));
  const wasOpenRef = useRef(false);
  const lastEditIdRef = useRef<number | null>(null);

  const isDirty = open && JSON.stringify(form) !== initialSnapshotRef.current;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Initialize form ONLY when the dialog transitions open or switches record.
  // Never wipe unsaved input when lab/section lookups finish or change mid-edit.
  useEffect(() => {
    const editId = record?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedRecord = open && editId !== lastEditIdRef.current;
    wasOpenRef.current = open;
    lastEditIdRef.current = editId;

    if (!justOpened && !switchedRecord) return;

    if (record) {
      const next = toForm(record);
      setForm(next);
      initialSnapshotRef.current = JSON.stringify(next);
    } else {
      const next: EquipmentFormState = {
        ...INITIAL_FORM,
        sectionId: myLabSections.length === 1 ? myLabSections[0].sectionId : ""
      };
      setForm(next);
      initialSnapshotRef.current = JSON.stringify(next);
    }
    setError(null);
    setConflict(false);
    setReloadedNote(false);
  }, [record, open, myLabSections]);

  // For a NEW record only: once sections load, pre-select the single lab if the
  // user has not yet chosen a lab or edited any field.
  useEffect(() => {
    if (!open || editingItem || form.sectionId !== "" || myLabSections.length !== 1) return;
    if (JSON.stringify(form) !== initialSnapshotRef.current) return;
    const next: EquipmentFormState = { ...form, sectionId: myLabSections[0].sectionId };
    setForm(next);
    initialSnapshotRef.current = JSON.stringify(next);
  }, [open, editingItem, form, myLabSections]);

  const handleReload = async () => {
    const fresh = await reload();
    if (!fresh) return;
    const before = JSON.parse(initialSnapshotRef.current) as EquipmentFormState;
    const next = toForm(fresh);
    // Fields the user typed in stay; the rest follow the record as it is now.
    setForm((typed) => keepTypedFields(typed, before, next));
    initialSnapshotRef.current = JSON.stringify(next);
    setError(null);
    setConflict(false);
    setReloadedNote(true);
    onReloaded?.();
  };

  const guard = useDiscardGuard(isDirty, onClose);

  const handleSave = async () => {
    setError(null);
    setConflict(false);
    setReloadedNote(false);
    if (!form.instrumentType.trim() || !form.code.trim() || !form.location.trim()) {
      setError(t("equipment.registerDialog.errors.requiredFields"));
      return;
    }

    if (!form.sectionId) {
      setError(t("equipment.registerDialog.errors.laboratoryRequired"));
      return;
    }

    // The calibration due date and the service status change only by signature, on the instrument's page.
    const payload: UpdateEquipmentRecordRequest = {
      instrumentType: form.instrumentType.trim(),
      manufacturerName: form.manufacturerName.trim(),
      serialNumber: form.serialNumber.trim() || null,
      firmwareVersion: form.firmwareVersion.trim() || null,
      code: form.code.trim(),
      location: form.location.trim(),
      sectionId: Number(form.sectionId)
    };

    setSaving(true);
    try {
      if (record) {
        await EquipmentInventoryService.update(record.id, payload, record.version);
        onSuccess(t("equipment.registerDialog.updatedSuccess"));
      } else {
        await EquipmentInventoryService.create({ ...payload, calibrationDueDate: form.calibrationDueDate || null });
        onSuccess(t("equipment.registerDialog.createdSuccess"));
      }
      onDirtyChange?.(false);
      onClose();
    } catch (err: unknown) {
      setConflict(Boolean(editingItem) && (err as { response?: { status?: number } }).response?.status === 409);
      setError(serverMessage(err) || t("equipment.registerDialog.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <DraftGuard
      dirty={isDirty}
      guardSearch={guardSearch}
      title={t("scope.discardTitle", { ns: "common" })}
      message={t("scope.discardMessage", { ns: "common" })}
      confirmText={t("scope.discardConfirm", { ns: "common" })}
    />
    <FloatingDialog
      open={open}
      onClose={guard.requestClose}
      busy={saving}
      maxWidth="md"
      titleSx={{ pb: 1.5 }}
      title={
        <Typography component="span" variant="h6" sx={{ fontWeight: 700, color: theme.palette.primary.main }}>
          {editingItem ? t("equipment.registerDialog.editTitle") : t("equipment.registerDialog.createTitle")}
        </Typography>
      }
      actions={
        <Box sx={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
          <Button onClick={guard.requestClose} disabled={saving} color="inherit">
            {t("common.cancel")}
          </Button>
          <Button
            id="dialog-equip-save-btn"
            variant="contained"
            onClick={handleSave}
            disabled={saving || !form.sectionId}
            sx={{
              bgcolor: brandColors.sectionTitle,
              px: 3,
              "&:hover": { bgcolor: brandColors.pageTitle }
            }}
          >
            {saving ? t("equipment.registerDialog.saving") : editingItem ? t("equipment.registerDialog.saveChanges") : t("equipment.registerDialog.registerButton")}
          </Button>
        </Box>
      }
    >
      {error && (
        <Alert
          severity="error"
          sx={{ mb: 2.5 }}
          action={conflict ? (
            <Button color="inherit" size="small" onClick={() => void handleReload()}>
              {t("components.recordChangedBanner.reload", { ns: "common" })}
            </Button>
          ) : undefined}
        >
          {error}
        </Alert>
      )}
      {reloadedNote && <Alert severity="info" sx={{ mb: 2.5 }}>{t("equipment.reloadedKept")}</Alert>}

      {/* SECTION 1 — Equipment Information */}
      <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary", mb: 1.5 }}>
        {t("equipment.registerDialog.section1")}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 2, mb: 3 }}>
        <TextField
          size="small"
          required
          label={t("equipment.registerDialog.instrumentType")}
          placeholder={t("equipment.registerDialog.instrumentTypePlaceholder")}
          value={form.instrumentType}
          onChange={(e) => setForm({ ...form, instrumentType: e.target.value })}
        />

        <TextField
          size="small"
          label={t("equipment.registerDialog.manufacturer")}
          placeholder={t("equipment.registerDialog.manufacturerPlaceholder")}
          value={form.manufacturerName}
          onChange={(e) => setForm({ ...form, manufacturerName: e.target.value })}
        />

        <TextField
          size="small"
          required
          label={t("equipment.registerDialog.equipmentCode")}
          placeholder={t("equipment.registerDialog.equipmentCodePlaceholder")}
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
          slotProps={{ input: { readOnly: Boolean(record?.codeLocked) } }}
          helperText={record?.codeLocked ? t("equipment.registerDialog.codeLocked") : undefined}
        />

        <TextField
          size="small"
          required
          label={t("equipment.registerDialog.location")}
          placeholder={t("equipment.registerDialog.locationPlaceholder")}
          value={form.location}
          onChange={(e) => setForm({ ...form, location: e.target.value })}
        />

        <TextField
          size="small"
          label={t("equipment.registerDialog.serialNumber")}
          placeholder={t("equipment.registerDialog.serialNumberPlaceholder")}
          value={form.serialNumber}
          onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
        />

        <TextField
          size="small"
          label={t("equipment.registerDialog.firmwareVersion")}
          placeholder={t("equipment.registerDialog.firmwareVersionPlaceholder")}
          value={form.firmwareVersion}
          onChange={(e) => setForm({ ...form, firmwareVersion: e.target.value })}
        />

        <FormControl size="small" fullWidth required>
          <InputLabel id="dialog-equip-section-label">{t("equipment.registerDialog.laboratory")}</InputLabel>
          <Select<number | "">
            labelId="dialog-equip-section-label"
            id="dialog-equip-section-select"
            label={t("equipment.registerDialog.laboratory")}
            value={form.sectionId}
            onChange={(e) => setForm({ ...form, sectionId: e.target.value === "" ? "" : Number(e.target.value) })}
            inputProps={{ "aria-label": t("equipment.registerDialog.laboratory") }}
          >
            {sectionOptions.length === 0 && (
              <MenuItem disabled value="">
                <em>{t("equipment.registerDialog.noLaboratory")}</em>
              </MenuItem>
            )}
            {sectionOptions.map((s) => (
              <MenuItem key={s.sectionId} value={s.sectionId}>
                {s.sectionName}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Box>

      <Divider sx={{ my: 2.5 }} />

      {editingItem ? (
        <Typography variant="body2" color="text.secondary">
          {t("equipment.registerDialog.changedOnPage")}
        </Typography>
      ) : (
        <>
          {/* SECTION 2 — first calibration due date; later ones come from recorded calibrations. */}
          <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "text.secondary", mb: 1.5 }}>
            {t("equipment.registerDialog.section2")}
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 2 }}>
            <DateField
              label={t("equipment.registerDialog.calibrationDueDate")}
              value={form.calibrationDueDate}
              onChange={(v) => setForm({ ...form, calibrationDueDate: v })}
              helperText={t("equipment.registerDialog.calibrationDueHint")}
            />
          </Box>
        </>
      )}
    </FloatingDialog>
    {guard.confirmation}
    </>
  );
}
