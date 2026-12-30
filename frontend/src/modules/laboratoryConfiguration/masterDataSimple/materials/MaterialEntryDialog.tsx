import { useEffect, useState } from "react";
import { Alert, Box, Button, FormControl, FormHelperText, InputLabel, MenuItem, Paper, Select, TextField, Typography } from "@mui/material";
import axios from "axios";
import { toast } from "sonner";
import { FormDialog } from "../../../../components/lab";
import { LoadFailuresAlert } from "../../../../components/LoadErrorAlert";
import { RecordChangedBanner } from "../../../../components/RecordChangedBanner";
import { noteOwnSave } from "../../../../hooks/useRecordChanged";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../../utils/errorMessage";
import type { MaterialUnit } from "../../../inventory/materials/types/materialTypes";
import { mergeReloadedFields } from "../../conflictMerge";
import type { MaterialCategory } from "../services/MaterialCategoryService";
import { MaterialMasterService, type MaterialMasterCategory, type MaterialMasterEntry } from "../services/MaterialMasterService";
import { emptyForm, formFromEntry, payloadFromForm, type MaterialForm } from "./materialForm";
import { codePrefixFor, MATERIAL_UNITS } from "./materialOptions";

type FieldErrors = Partial<Record<"code" | "name" | "unit" | "section" | "range" | "materialCategory", string>>;
type SavedByOther = Partial<Record<keyof MaterialForm, string>>;

interface Props {
  open: boolean;
  // The record the window was opened with; null = new entry.
  entry: MaterialMasterEntry | null;
  categoryOptions: { value: MaterialMasterCategory; label: string }[];
  materialCategories: MaterialCategory[];
  mySections: LaboratorySection[];
  sections: LaboratorySection[];
  failedLists: string[];
  categoriesFailed: boolean;
  onRetryLists: () => void;
  onClose: () => void;
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function MaterialEntryDialog({
  open,
  entry,
  categoryOptions,
  materialCategories,
  mySections,
  sections,
  failedLists,
  categoriesFailed,
  onRetryLists,
  onClose,
  onSaved,
  onDirtyChange
}: Props) {
  const { t } = useTranslation("masterData");
  const [start] = useState<MaterialForm>(() =>
    entry
      ? formFromEntry(entry)
      : emptyForm(categoryOptions[0]?.value ?? "Reagent", mySections.length === 1 ? mySections[0].sectionId : "")
  );
  // The record and its version: replaced only by a reload.
  const [record, setRecord] = useState(entry);
  const [initial, setInitial] = useState(start);
  const [form, setForm] = useState(start);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [savedByOther, setSavedByOther] = useState<SavedByOther>({});
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);

  const set = (patch: Partial<MaterialForm>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = open && JSON.stringify(form) !== JSON.stringify(initial);
  const guard = useDiscardGuard(dirty, onClose);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const selectedMaterialCategory = materialCategories.find((c) => c.id === form.materialCategoryId);
  const formPrefix = codePrefixFor(form.category, selectedMaterialCategory);

  // Active categories offered to the entry's owner lab (a category with no sections is offered to every lab);
  // an entry being edited keeps showing its current category even if it has since been deactivated.
  const ownerSectionId = entry ? entry.sectionId : form.sectionId ? Number(form.sectionId) : null;
  const pickableCategories = materialCategories.filter(
    (c) =>
      c.id === form.materialCategoryId ||
      (c.isActive && (ownerSectionId == null || c.sectionIds.length === 0 || c.sectionIds.includes(ownerSectionId)))
  );

  const describe = (field: keyof MaterialForm, value: unknown): string => {
    let text = String(value ?? "");
    if (field === "materialCategoryId") text = materialCategories.find((c) => c.id === value)?.name ?? text;
    if (field === "sectionId") text = sections.find((s) => s.sectionId === Number(value))?.sectionName ?? text;
    if (field === "category") text = categoryOptions.find((c) => c.value === value)?.label ?? text;
    return t("materialMaster.savedByOther", { value: text || t("materialMaster.emptyValue") });
  };

  // The window stays closed to Cancel while this runs, so the answer cannot reach another entry.
  const reload = async () => {
    if (!record || reloading) return;
    setReloading(true);
    try {
      const fresh = await MaterialMasterService.getById(record.id);
      const next = formFromEntry(fresh);
      const { merged, conflicts } = mergeReloadedFields(form, initial, next);
      // A code frozen by stock can no longer keep what was typed.
      if (fresh.hasStock) merged.code = next.code;
      setRecord(fresh);
      setInitial(next);
      setForm(merged);
      setSavedByOther(Object.fromEntries(conflicts.map((c) => [c.field, describe(c.field, c.savedValue)])));
      setFieldErrors({});
      setDialogError(null);
      setConflict(false);
    } catch (err: unknown) {
      setDialogError(getErrorMessage(err, t("materialMaster.reloadError")));
    } finally {
      setReloading(false);
    }
  };

  const save = async () => {
    const payload = payloadFromForm(form);
    const errors: FieldErrors = {};
    if (form.category === "Other" && !form.materialCategoryId) errors.materialCategory = t("materialMaster.form.materialCategoryRequired");
    if (!payload.code) errors.code = t("materialMaster.form.codeRequired");
    // Prefix applies to new codes and changed codes; an unchanged older code is grandfathered.
    else if (formPrefix && (!record || payload.code !== record.code) && !payload.code.startsWith(formPrefix)) {
      errors.code = t("materialMaster.form.codePrefixError", {
        category: categoryOptions.find((c) => c.value === form.category)?.label ?? form.category,
        prefix: formPrefix
      });
    }
    if (!payload.name) errors.name = t("materialMaster.form.nameRequired");
    if (!form.baseUnit) errors.unit = t("materialMaster.form.baseUnitRequired");
    if (!record && mySections.length > 1 && !form.sectionId) errors.section = t("materialMaster.form.ownerLabRequired");
    if (form.category === "Indicator") {
      const { transitionRangeFrom: from, transitionRangeTo: to } = payload;
      if (from != null && to != null && from > to) errors.range = t("materialMaster.form.transitionRangeError");
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    setDialogError(null);
    try {
      if (record) {
        await MaterialMasterService.update(record.id, payload, record.version);
        noteOwnSave("materialMasterEntry", record.id);
        toast.success(t("materialMaster.updatedToast", { code: payload.code }));
      } else {
        await MaterialMasterService.create(payload);
        toast.success(t("materialMaster.createdToast", { code: payload.code }));
      }
      onClose();
      onSaved();
    } catch (err: unknown) {
      if (record && axios.isAxiosError(err) && err.response?.status === 409) setConflict(true);
      else setDialogError(getErrorMessage(err, t("materialMaster.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <FormDialog
        open={open}
        title={record ? t("materialMaster.editDialogTitle", { code: record.code }) : t("materialMaster.addDialogTitle")}
        onClose={guard.requestClose}
        onSubmit={save}
        submitLabel={saving ? t("materialMaster.saving") : record ? t("common.saveChanges") : t("materialMaster.createEntry")}
        submitting={saving || reloading}
        submitDisabled={conflict}
        error={dialogError}
        maxWidth="md"
      >
        {open && record && (
          <RecordChangedBanner type="materialMasterEntry" id={record.id} dirty={dirty} onReload={() => void reload()} />
        )}
        {conflict && (
          <Alert
            severity="warning"
            action={
              <Button color="inherit" size="small" onClick={() => void reload()} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                {t("materialMaster.reloadLatest")}
              </Button>
            }
          >
            {t("materialMaster.conflict")}
          </Alert>
        )}
        <LoadFailuresAlert failed={failedLists} onRetry={onRetryLists} />
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 2 }}>
          <TextField
            label={t("materialMaster.form.codeLabel")}
            value={form.code}
            onChange={(e) => { setFieldErrors((fe) => ({ ...fe, code: undefined })); set({ code: e.target.value.toUpperCase() }); }}
            required
            fullWidth
            size="small"
            placeholder={formPrefix ? t("materialMaster.form.codePlaceholderPrefix", { prefix: formPrefix }) : t("materialMaster.form.codePlaceholderFirst")}
            disabled={Boolean(record?.hasStock)}
            error={!!fieldErrors.code}
            helperText={
              fieldErrors.code ?? savedByOther.code ??
              (record?.hasStock
                ? t("materialMaster.form.codeFrozenHelper")
                : formPrefix
                ? t("materialMaster.form.codePrefixHelper", { prefix: formPrefix })
                : t("materialMaster.form.codeCategoryHelper"))
            }
          />

          <FormControl fullWidth size="small" required>
            <InputLabel id="entry-category-select-label">{t("materialMaster.form.categoryLabel")}</InputLabel>
            <Select
              labelId="entry-category-select-label"
              label={t("materialMaster.form.categoryLabel")}
              value={form.category}
              onChange={(e) => {
                set({ category: e.target.value as MaterialMasterCategory, materialCategoryId: "" });
                setFieldErrors((fe) => ({ ...fe, materialCategory: undefined }));
              }}
            >
              {categoryOptions.map((c) => (
                <MenuItem key={c.value} value={c.value}>
                  {c.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          {form.category === "Other" && (
            <FormControl fullWidth size="small" required error={!!fieldErrors.materialCategory} sx={{ gridColumn: { xs: "1", sm: "span 2" } }}>
              <InputLabel id="entry-material-category-label">{t("materialMaster.form.materialCategoryLabel")}</InputLabel>
              <Select<number | "">
                labelId="entry-material-category-label"
                label={t("materialMaster.form.materialCategoryLabel")}
                value={form.materialCategoryId}
                onChange={(e) => {
                  const id = e.target.value === "" ? "" : Number(e.target.value);
                  setFieldErrors((fe) => ({ ...fe, materialCategory: undefined }));
                  // A new entry starts on the category's default unit; the unit stays editable.
                  const picked = materialCategories.find((c) => c.id === id);
                  set({ materialCategoryId: id, ...(picked && !entry ? { baseUnit: picked.defaultUnit } : {}) });
                }}
              >
                {pickableCategories.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.name} ({c.codePrefix}-){c.isActive ? "" : t("materialMaster.form.materialCategoryInactive")}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>
                {fieldErrors.materialCategory ?? savedByOther.materialCategoryId ??
                  (pickableCategories.length === 0 && !categoriesFailed
                    ? t("materialMaster.form.materialCategoryNone")
                    : t("materialMaster.form.materialCategoryHelper"))}
              </FormHelperText>
            </FormControl>
          )}

          <TextField
            label={t("materialMaster.form.nameLabel")}
            value={form.name}
            onChange={(e) => { setFieldErrors((fe) => ({ ...fe, name: undefined })); set({ name: e.target.value }); }}
            required
            fullWidth
            size="small"
            placeholder={t("materialMaster.form.namePlaceholder")}
            error={!!fieldErrors.name}
            helperText={fieldErrors.name ?? savedByOther.name ?? t("materialMaster.form.nameHelper")}
            sx={{ gridColumn: { xs: "1", sm: "span 2" } }}
          />

          <FormControl fullWidth size="small" required error={!!fieldErrors.unit}>
            <InputLabel id="entry-base-unit-select-label">{t("materialMaster.form.baseUnitLabel")}</InputLabel>
            <Select
              labelId="entry-base-unit-select-label"
              label={t("materialMaster.form.baseUnitLabel")}
              value={form.baseUnit}
              onChange={(e) => { setFieldErrors((fe) => ({ ...fe, unit: undefined })); set({ baseUnit: e.target.value as MaterialUnit }); }}
            >
              {MATERIAL_UNITS.map((u) => (
                <MenuItem key={u} value={u}>
                  {u}
                </MenuItem>
              ))}
            </Select>
            {(fieldErrors.unit ?? savedByOther.baseUnit) && <FormHelperText>{fieldErrors.unit ?? savedByOther.baseUnit}</FormHelperText>}
          </FormControl>

          <TextField
            label={t("materialMaster.form.gradeLabel")}
            value={form.grade}
            onChange={(e) => set({ grade: e.target.value })}
            fullWidth
            size="small"
            placeholder={t("materialMaster.form.gradePlaceholder")}
            helperText={savedByOther.grade ?? t("materialMaster.form.gradeHelper")}
          />

          <TextField
            label={t("materialMaster.form.sourceLabel")}
            value={form.source}
            onChange={(e) => set({ source: e.target.value })}
            fullWidth
            size="small"
            placeholder={t("materialMaster.form.sourcePlaceholder")}
            helperText={savedByOther.source ?? t("materialMaster.form.sourceHelper")}
          />

          {/* Laboratory Section Select */}
          {(!entry && mySections.length > 1) || (entry && sections.length > 0) ? (
            <FormControl fullWidth size="small" required={!entry && mySections.length > 1} error={!!fieldErrors.section}>
              <InputLabel id="entry-form-section-label">{t("materialMaster.form.ownerLabLabel")}</InputLabel>
              <Select
                labelId="entry-form-section-label"
                label={t("materialMaster.form.ownerLabLabel")}
                value={form.sectionId}
                disabled={Boolean(entry)}
                onChange={(e) => { setFieldErrors((fe) => ({ ...fe, section: undefined })); set({ sectionId: e.target.value }); }}
              >
                {(!entry && mySections.length > 1 ? mySections : sections).map((sec) => (
                  <MenuItem key={sec.sectionId} value={sec.sectionId}>
                    {sec.sectionName}
                  </MenuItem>
                ))}
              </Select>
              {fieldErrors.section && <FormHelperText>{fieldErrors.section}</FormHelperText>}
            </FormControl>
          ) : null}
        </Box>

        {/* Indicator specific fields */}
        {form.category === "Indicator" && (
          <Paper variant="outlined" sx={{ p: 2, bgcolor: "background.default", borderRadius: 1.5 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, color: "text.primary" }}>
              {t("materialMaster.form.indicatorSectionTitle")}
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 2 }}>
              <TextField
                label={t("materialMaster.form.workingConcentrationLabel")}
                value={form.workingConcentration}
                onChange={(e) => set({ workingConcentration: e.target.value })}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.workingConcentrationPlaceholder")}
                helperText={savedByOther.workingConcentration}
              />
              <TextField
                label={t("materialMaster.form.solventLabel")}
                value={form.solvent}
                onChange={(e) => set({ solvent: e.target.value })}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.solventPlaceholder")}
                helperText={savedByOther.solvent}
              />
              <TextField
                label={t("materialMaster.form.transitionFromLabel")}
                type="number"
                value={form.transitionRangeFrom}
                onChange={(e) => { setFieldErrors((fe) => ({ ...fe, range: undefined })); set({ transitionRangeFrom: e.target.value }); }}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.transitionFromPlaceholder")}
                slotProps={{ htmlInput: { step: "0.01" } }}
                error={!!fieldErrors.range}
                helperText={fieldErrors.range ?? savedByOther.transitionRangeFrom ?? t("materialMaster.form.transitionFromHelper")}
              />
              <TextField
                label={t("materialMaster.form.transitionToLabel")}
                type="number"
                value={form.transitionRangeTo}
                onChange={(e) => { setFieldErrors((fe) => ({ ...fe, range: undefined })); set({ transitionRangeTo: e.target.value }); }}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.transitionToPlaceholder")}
                slotProps={{ htmlInput: { step: "0.01" } }}
                error={!!fieldErrors.range}
                helperText={savedByOther.transitionRangeTo ?? t("materialMaster.form.transitionToHelper")}
              />
              <TextField
                label={t("materialMaster.form.colourChangeLabel")}
                value={form.colourChange}
                onChange={(e) => set({ colourChange: e.target.value })}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.colourChangePlaceholder")}
                helperText={savedByOther.colourChange}
              />
              <TextField
                label={t("materialMaster.form.indicatorUseLabel")}
                value={form.indicatorUse}
                onChange={(e) => set({ indicatorUse: e.target.value })}
                size="small"
                fullWidth
                placeholder={t("materialMaster.form.indicatorUsePlaceholder")}
                helperText={savedByOther.indicatorUse}
              />
            </Box>
          </Paper>
        )}
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
