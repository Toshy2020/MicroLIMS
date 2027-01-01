import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControl,
  FormHelperText,
  InputLabel,
  ListItemText,
  MenuItem,
  OutlinedInput,
  Select,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import axios from "axios";
import { toast } from "sonner";
import { FormDialog } from "../../../components/lab";
import { DraftGuard } from "../../../components/DraftGuard";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { mergeReloadedFields } from "../conflictMerge";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage } from "../../../utils/errorMessage";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import {
  ChromatographyColumnService,
  type ChromatographyColumnDto
} from "./services/ChromatographyColumnService";

export interface ChromatographyEquipmentOption {
  id: number;
  name: string;
  code: string;
  type?: string | number;
  location?: string | null;
  vendor?: string | null;
  cdsSoftware?: string | number | null;
  sectionId?: number | null;
}

export function chromatographyTypeLabel(type: ChromatographyEquipmentOption["type"]): string {
  const t = String(type ?? "").toLowerCase();
  if (t === "gc") return "GC";
  if (t === "hplc") return "HPLC";
  return "";
}

interface ColumnFormState {
  code: string;
  name: string;
  serialNumber: string;
  uspDesignation: string;
  sectionId: number | "";
  compatibleEquipmentIds: number[];
}

type FieldKey = "code" | "name" | "serial" | "usp" | "section";

const EMPTY_FORM: ColumnFormState = {
  code: "",
  name: "",
  serialNumber: "",
  uspDesignation: "",
  sectionId: "",
  compatibleEquipmentIds: []
};

function toFormState(col: ChromatographyColumnDto): ColumnFormState {
  return {
    code: col.code,
    name: col.name,
    serialNumber: col.serialNumber ?? "",
    uspDesignation: col.uspDesignation ?? "",
    sectionId: col.sectionId ?? "",
    compatibleEquipmentIds: [...(col.compatibleEquipment?.map((e) => e.id) ?? [])].sort((a, b) => a - b)
  };
}

interface ChromatographyColumnDialogProps {
  open: boolean;
  editingColumn: ChromatographyColumnDto | null;
  mySections: LaboratorySection[];
  allSections: LaboratorySection[];
  chromatographyEquipment: ChromatographyEquipmentOption[];
  defaultSectionId?: number | "";
  onClose: () => void;
  onSaved: () => Promise<void>;
  onReloaded?: () => void;
}

export function ChromatographyColumnDialog({
  open,
  editingColumn,
  mySections,
  allSections,
  chromatographyEquipment,
  defaultSectionId = "",
  onClose,
  onSaved,
  onReloaded
}: ChromatographyColumnDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const reloadAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => reloadAbortRef.current?.abort(), []);

  // The copy fetched by "Reload latest" replaces the one the window was opened with.
  const [reloaded, setReloaded] = useState<{ source: ChromatographyColumnDto; value: ChromatographyColumnDto } | null>(null);
  const record = reloaded && reloaded.source === editingColumn ? reloaded.value : editingColumn;
  // The window cannot be closed while a reload runs, so a late answer never lands in another column's form.
  const [reloading, setReloading] = useState(false);

  const [form, setForm] = useState<ColumnFormState>(EMPTY_FORM);
  const formRef = useRef(form);
  formRef.current = form;
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState<Partial<Record<keyof ColumnFormState, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [saving, setSaving] = useState(false);

  const initialSnapshotRef = useRef<string>(JSON.stringify(EMPTY_FORM));
  const wasOpenRef = useRef(false);
  const lastEditIdRef = useRef<number | null>(null);

  useEffect(() => {
    const editId = record?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedRecord = open && editId !== lastEditIdRef.current;
    wasOpenRef.current = open;
    lastEditIdRef.current = editId;

    if (!justOpened && !switchedRecord) return;

    const next: ColumnFormState = record
      ? toFormState(record)
      : {
          ...EMPTY_FORM,
          sectionId: defaultSectionId !== "" ? defaultSectionId : mySections.length === 1 ? mySections[0].sectionId : ""
        };
    setForm(next);
    initialSnapshotRef.current = JSON.stringify(next);
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    setFieldErrors({});
  }, [open, record, mySections, defaultSectionId]);

  const normalizedSnapshot = JSON.stringify({
    ...form,
    compatibleEquipmentIds: [...form.compatibleEquipmentIds].sort((a, b) => a - b)
  });
  const isDirty = open && normalizedSnapshot !== initialSnapshotRef.current;
  const guard = useDiscardGuard(isDirty, onClose);

  const availableEquipmentForSection = useMemo(() => {
    const list = form.sectionId
      ? chromatographyEquipment.filter((eq) => eq.sectionId === Number(form.sectionId))
      : chromatographyEquipment;
    return [...list].sort(
      (a, b) =>
        chromatographyTypeLabel(a.type).localeCompare(chromatographyTypeLabel(b.type)) ||
        a.code.localeCompare(b.code)
    );
  }, [chromatographyEquipment, form.sectionId]);

  const sectionOptions = editingColumn ? (allSections.length > 0 ? allSections : mySections) : mySections;
  const showSectionSelect = (!editingColumn && mySections.length > 1) || (Boolean(editingColumn) && sectionOptions.length > 0);

  const formatConflictValue = (field: keyof ColumnFormState, value: unknown): string => {
    if (field === "sectionId") {
      if (value === "" || value == null) return t("chromatographyColumns.emptyValue");
      const sec = sectionOptions.find((s) => s.sectionId === Number(value));
      return sec?.sectionName ?? String(value);
    }
    if (field === "compatibleEquipmentIds" && Array.isArray(value)) {
      if (value.length === 0) return t("chromatographyColumns.noneLinked");
      return value
        .map((id) => chromatographyEquipment.find((eq) => eq.id === Number(id))?.code ?? `#${String(id)}`)
        .join(", ");
    }
    const text = String(value ?? "").trim();
    return text || t("chromatographyColumns.emptyValue");
  };

  const handleReload = async () => {
    if (!editingColumn || reloading) return;
    const controller = new AbortController();
    reloadAbortRef.current = controller;
    setReloading(true);
    let fresh: ChromatographyColumnDto;
    try {
      fresh = await ChromatographyColumnService.getById(editingColumn.id, controller.signal);
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setReloading(false);
        setDialogError(getErrorMessage(err, t("chromatographyColumns.reloadFailed")));
      }
      return;
    }
    if (controller.signal.aborted) return;
    setReloading(false);
    setReloaded({ source: editingColumn, value: fresh });
    const before = JSON.parse(initialSnapshotRef.current) as ColumnFormState;
    const next = toFormState(fresh);
    const { merged, conflicts } = mergeReloadedFields(formRef.current, before, next);
    const nextFieldConflicts: Partial<Record<keyof ColumnFormState, string>> = {};
    for (const c of conflicts) {
      nextFieldConflicts[c.field] = t("chromatographyColumns.savedByOther", {
        value: formatConflictValue(c.field, c.savedValue)
      });
    }
    setForm(merged);
    setFieldConflicts(nextFieldConflicts);
    initialSnapshotRef.current = JSON.stringify(next);
    setDialogError(null);
    setConflict(false);
    setReloadedNote(true);
    onReloaded?.();
  };

  const handleSave = async () => {
    const trimmedCode = form.code.trim().toUpperCase();
    const trimmedName = form.name.trim();
    const trimmedSerial = form.serialNumber.trim();
    const trimmedUsp = form.uspDesignation.trim();

    const errors: Partial<Record<FieldKey, string>> = {};
    if (!trimmedCode) errors.code = t("chromatographyColumns.form.codeRequired");
    if (!trimmedName) errors.name = t("chromatographyColumns.form.nameRequired");
    if (trimmedSerial.length > 100) errors.serial = t("chromatographyColumns.form.serialMax");
    if (trimmedUsp.length > 10) errors.usp = t("chromatographyColumns.form.uspMax");
    if (!record && mySections.length > 1 && !form.sectionId) {
      errors.section = t("chromatographyColumns.form.sectionRequired");
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    try {
      if (record) {
        await ChromatographyColumnService.update(
          record.id,
          {
            code: trimmedCode,
            name: trimmedName,
            serialNumber: trimmedSerial || null,
            uspDesignation: trimmedUsp || null,
            isActive: record.isActive,
            sectionId: form.sectionId ? Number(form.sectionId) : null,
            compatibleEquipmentIds: form.compatibleEquipmentIds
          },
          record.version
        );
        toast.success(t("chromatographyColumns.updatedToast", { code: trimmedCode }));
      } else {
        await ChromatographyColumnService.create({
          code: trimmedCode,
          name: trimmedName,
          serialNumber: trimmedSerial || null,
          uspDesignation: trimmedUsp || null,
          sectionId: form.sectionId ? Number(form.sectionId) : null,
          compatibleEquipmentIds: form.compatibleEquipmentIds
        });
        toast.success(t("chromatographyColumns.createdToast", { code: trimmedCode }));
      }
      onClose();
      await onSaved();
    } catch (err: unknown) {
      const isConflict = Boolean(record) && axios.isAxiosError(err) && err.response?.status === 409;
      if (isConflict) {
        setConflict(true);
      } else {
        setDialogError(getErrorMessage(err, t("chromatographyColumns.saveError")));
      }
    } finally {
      setSaving(false);
    }
  };

  const title = record ? (
    <Box component="span" sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
      <Typography component="span" sx={{ fontWeight: 700, fontSize: "1.125rem" }}>
        {t("chromatographyColumns.editTitle")}
      </Typography>
      <Typography component="span" variant="body2" sx={{ color: "text.secondary" }}>
        <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 600, color: "text.primary" }}>
          {record.code}
        </Box>{" "}
        {record.name}
      </Typography>
    </Box>
  ) : (
    t("chromatographyColumns.addDialogTitle")
  );

  return (
    <>
      <DraftGuard dirty={isDirty} />
      <FormDialog
        open={open}
        title={title}
        onClose={guard.requestClose}
        onSubmit={handleSave}
        submitLabel={
          saving
            ? t("chromatographyColumns.saving")
            : record
              ? t("common.save")
              : t("chromatographyColumns.createColumn")
        }
        submitDisabled={conflict}
        submitting={saving || reloading}
        error={dialogError}
      >
        {conflict && (
          <Alert
            severity="warning"
            icon={<WarningAmberIcon fontSize="small" />}
            role="alert"
            sx={{
              bgcolor: theme.custom.status.inconclusive.bg,
              color: theme.custom.status.inconclusive.text,
              border: `1px solid ${theme.custom.status.inconclusive.border}`
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t("chromatographyColumns.conflictTitle")}
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {t("chromatographyColumns.conflictDesc")}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={reloading}
              onClick={() => void handleReload()}
              sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border, fontWeight: 600 }}
            >
              {t("chromatographyColumns.reloadLatest")}
            </Button>
          </Alert>
        )}

        {reloadedNote && (
          <Alert severity={Object.keys(fieldConflicts).length > 0 ? "warning" : "info"} role="status">
            {Object.keys(fieldConflicts).length > 0
              ? t("chromatographyColumns.reloadedConflictNote")
              : t("chromatographyColumns.reloadedNote")}
          </Alert>
        )}

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <TextField
            label={t("chromatographyColumns.form.codeLabel")}
            value={form.code}
            onChange={(e) => {
              setFieldErrors((fe) => ({ ...fe, code: undefined }));
              setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }));
            }}
            required
            fullWidth
            size="small"
            placeholder={t("chromatographyColumns.form.codePlaceholder")}
            error={!!fieldErrors.code}
            helperText={fieldErrors.code ?? fieldConflicts.code}
            slotProps={{ htmlInput: { style: { fontFamily: monospaceFontFamily } } }}
          />

          <TextField
            label={t("chromatographyColumns.form.uspLabel")}
            value={form.uspDesignation}
            onChange={(e) => {
              setFieldErrors((fe) => ({ ...fe, usp: undefined }));
              setForm((prev) => ({ ...prev, uspDesignation: e.target.value.slice(0, 10) }));
            }}
            fullWidth
            size="small"
            placeholder={t("chromatographyColumns.form.uspPlaceholder")}
            slotProps={{ htmlInput: { maxLength: 10 } }}
            error={!!fieldErrors.usp}
            helperText={fieldErrors.usp ?? fieldConflicts.uspDesignation ?? t("chromatographyColumns.form.uspHelper")}
          />
        </Box>

        <TextField
          label={t("chromatographyColumns.form.nameLabel")}
          value={form.name}
          onChange={(e) => {
            setFieldErrors((fe) => ({ ...fe, name: undefined }));
            setForm((prev) => ({ ...prev, name: e.target.value }));
          }}
          required
          fullWidth
          size="small"
          placeholder={t("chromatographyColumns.form.namePlaceholder")}
          error={!!fieldErrors.name}
          helperText={fieldErrors.name ?? fieldConflicts.name}
        />

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: showSectionSelect ? "1fr 1fr" : "1fr" }, gap: 2 }}>
          <TextField
            label={t("chromatographyColumns.form.serialLabel")}
            value={form.serialNumber}
            onChange={(e) => {
              setFieldErrors((fe) => ({ ...fe, serial: undefined }));
              setForm((prev) => ({ ...prev, serialNumber: e.target.value }));
            }}
            fullWidth
            size="small"
            placeholder={t("chromatographyColumns.form.serialPlaceholder")}
            error={!!fieldErrors.serial}
            helperText={fieldErrors.serial ?? fieldConflicts.serialNumber}
          />

          {showSectionSelect && (
            <FormControl fullWidth size="small" required={!editingColumn && mySections.length > 1} error={!!fieldErrors.section}>
              <InputLabel id="column-form-section-label">{t("chromatographyColumns.form.sectionLabel")}</InputLabel>
              <Select<number | "">
                labelId="column-form-section-label"
                label={t("chromatographyColumns.form.sectionLabel")}
                value={form.sectionId}
                onChange={(e) => {
                  const raw = e.target.value;
                  const newSecId: number | "" = raw === "" ? "" : Number(raw);
                  setFieldErrors((fe) => ({ ...fe, section: undefined }));
                  setForm((prev) => ({
                    ...prev,
                    sectionId: newSecId,
                    compatibleEquipmentIds: newSecId
                      ? prev.compatibleEquipmentIds.filter((id) => {
                          const eq = chromatographyEquipment.find((item) => item.id === id);
                          return eq && eq.sectionId === newSecId;
                        })
                      : prev.compatibleEquipmentIds
                  }));
                }}
              >
                {sectionOptions.map((sec) => (
                  <MenuItem key={sec.sectionId} value={sec.sectionId}>
                    {sec.sectionName}
                  </MenuItem>
                ))}
              </Select>
              {(fieldErrors.section || fieldConflicts.sectionId) && (
                <FormHelperText>{fieldErrors.section ?? fieldConflicts.sectionId}</FormHelperText>
              )}
            </FormControl>
          )}
        </Box>

        <FormControl fullWidth size="small">
          <InputLabel id="compatible-equipment-select-label">
            {t("chromatographyColumns.form.compatibleLabel")}
          </InputLabel>
          <Select
            labelId="compatible-equipment-select-label"
            multiple
            value={form.compatibleEquipmentIds}
            onChange={(e) => {
              const val = e.target.value;
              setForm((prev) => ({
                ...prev,
                compatibleEquipmentIds:
                  typeof val === "string" ? val.split(",").map(Number) : (val as number[])
              }));
            }}
            input={<OutlinedInput label={t("chromatographyColumns.form.compatibleLabel")} />}
            renderValue={(selectedIds) => (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                {selectedIds.map((id) => {
                  const eq = chromatographyEquipment.find((item) => item.id === id);
                  return (
                    <Chip
                      key={id}
                      label={eq ? eq.code : `#${id}`}
                      size="small"
                      onMouseDown={(e) => e.stopPropagation()}
                      onDelete={() => {
                        setForm((prev) => ({
                          ...prev,
                          compatibleEquipmentIds: prev.compatibleEquipmentIds.filter((item) => item !== id)
                        }));
                      }}
                    />
                  );
                })}
              </Box>
            )}
          >
            {availableEquipmentForSection.length === 0 ? (
              <MenuItem disabled value="">
                <em>{t("chromatographyColumns.form.noInstrumentsInSection")}</em>
              </MenuItem>
            ) : (
              availableEquipmentForSection.map((eq) => (
                <MenuItem key={eq.id} value={eq.id}>
                  <Checkbox checked={form.compatibleEquipmentIds.includes(eq.id)} size="small" />
                  <ListItemText
                    primary={`${chromatographyTypeLabel(eq.type) ? `[${chromatographyTypeLabel(eq.type)}] ` : ""}${eq.code} - ${eq.name}`}
                    secondary={eq.location ? t("chromatographyColumns.form.locationSecondary", { location: eq.location }) : undefined}
                  />
                </MenuItem>
              ))
            )}
          </Select>
          <FormHelperText>
            {fieldConflicts.compatibleEquipmentIds ?? t("chromatographyColumns.form.compatibleHelper")}
          </FormHelperText>
        </FormControl>
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
