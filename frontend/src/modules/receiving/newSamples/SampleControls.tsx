import type { ReactNode } from "react";
import { Autocomplete, Box, Button, Checkbox, CircularProgress, FormControlLabel, FormGroup, MenuItem, TextField, Typography } from "@mui/material";
import { ItemName } from "./ItemName";
import { DateField } from "../../../components/DateField";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { CLEANING_TECHNIQUES } from "../../laboratoryConfiguration/afterCleaning/cleaningTechniques";
import { RETAINED_QUANTITY_UNITS, shortLabName, type SampleRow } from "./model";
import { isChemistryCleaning, retentionLabChoices, type Problems } from "./checks";
import { errorId, SampleField } from "./SampleField";
import { controlOf, fieldLabel } from "./fieldNames";
import type { NewSamples } from "./useNewSamples";


interface Props {
  state: NewSamples;
  row: SampleRow;
  number: number;
  control: string;
  problems: Problems;
  hideCaption?: boolean;
  // Only where a date field has room for its clear button (a phone's full width).
  clearableDates?: boolean;
}

// The control of one sample field, with its caption and refusal.
export function SampleControl({ state, row, number, control, problems, hideCaption, clearableDates }: Props) {
  const { t } = useTranslation("receiving");
  const { category, labMode, master, items, update, saving } = state;
  const caption = fieldLabel(control, t);
  const name = t("newSamples.fieldName", { field: caption, number });
  const error = Object.entries(problems).find(([field]) => controlOf(field) === control)?.[1];
  const describedBy = error ? errorId(row.id, control) : undefined;
  const aria = { "aria-label": name, "aria-describedby": describedBy };
  const info = typeof row.itemId === "number" ? items.details[row.itemId] : undefined;
  const set = (patch: Partial<SampleRow>) => update(row.id, patch);
  const wrap = (children: ReactNode, required?: boolean, hint?: string) => (
    <SampleField rowId={row.id} control={control} caption={caption} required={required} hideCaption={hideCaption} error={error} hint={hint}>
      {children}
    </SampleField>
  );

  const text = (field: "batchNumber" | "controlNumber" | "sampleQuantity" | "previousProductBatchNumber", placeholder: string, required?: boolean) =>
    wrap(
      <TextField size="small" fullWidth value={row[field] ?? ""} error={!!error} disabled={saving} placeholder={placeholder}
        onChange={(e) => set({ [field]: e.target.value })} slotProps={{ htmlInput: { ...aria, dir: "ltr" } }} />,
      required
    );

  const select = (value: number | string, options: Array<{ value: number | string; label: string }>, placeholder: string, onPick: (v: string) => void, required?: boolean, hint?: string) =>
    wrap(
      <TextField select size="small" fullWidth value={value} error={!!error} disabled={saving}
        onChange={(e) => onPick(String(e.target.value))} slotProps={{ select: { displayEmpty: true, SelectDisplayProps: aria } }}>
        <MenuItem value="">
          <em>{placeholder}</em>
        </MenuItem>
        {options.map((o) => (
          <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>
        ))}
      </TextField>,
      required,
      hint
    );
  const named = (list: Array<{ id: number; name: string }>) => list.map((o) => ({ value: o.id, label: o.name }));

  switch (control) {
    case "itemId":
      return wrap(
        <ItemName name={master.items.find((i) => i.id === row.itemId)?.name ?? ""}>
        <Autocomplete size="small" fullWidth disabled={saving} options={master.items}
          getOptionLabel={(o) => o.name ?? ""}
          value={master.items.find((i) => i.id === row.itemId) ?? null}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          // Another item has other laboratories and grades, so the earlier ticks are dropped.
          onChange={(_, item) => set({ itemId: item ? item.id : "", targetSectionIds: undefined, retentionSectionId: undefined, gradeOptions: undefined, grade: "" })}
          renderInput={(params) => (
            <TextField {...params} error={!!error} placeholder={t("grid.selectItem")}
              slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, ...aria } }} />
          )}
        />
        </ItemName>,
        true
      );
    case "targetSectionIds":
      return wrap(
        !row.itemId ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("grid.selectItemFirst")}</Typography>
        ) : !info?.labs ? (
          <CircularProgress size={16} aria-label={t("newSamples.loading")} />
        ) : (
          <>
          {/* One short box for each laboratory the server offers. Two stay side by side; more may wrap. */}
          <FormGroup row role="group" aria-label={name} aria-describedby={describedBy} sx={{ gap: 0.5, flexWrap: info.labs.length > 2 ? "wrap" : "nowrap" }}>
            {info.labs.map((option) => {
              const code = option.sectionCode;
              const label = shortLabName(option.sectionName);
              // The two usual laboratories have a short name; any other goes by its own.
              const short = code === "MICRO" || code === "FP" ? t(`newSamples.labShort.${code}`) : label;
              return (
                <FormControlLabel key={option.sectionId} disabled={saving}
                  sx={{
                    m: 0, pr: 0.75, flex: "1 1 auto", minWidth: 0, height: hideCaption ? 34 : 40,
                    border: "1px solid", borderColor: "divider", borderRadius: 1,
                    "& .MuiCheckbox-root": { p: 0.5 }
                  }}
                  control={
                    <Checkbox size="small" checked={Boolean(row.targetSectionIds?.includes(option.sectionId))}
                      onChange={(e) => {
                        const current = row.targetSectionIds ?? [];
                        set({ targetSectionIds: e.target.checked ? [...current, option.sectionId] : current.filter((id) => id !== option.sectionId) });
                      }}
                    />
                  }
                  // Only the name may be cut; the number of tests always stays readable.
                  label={
                    <Typography variant="body2" component="span" title={label} sx={{ display: "flex", gap: 0.5, minWidth: 0, whiteSpace: "nowrap" }}>
                      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{short}</Box>
                      <Box component="span" sx={{ flexShrink: 0 }}>(<Ltr>{option.testCount}</Ltr>)</Box>
                    </Typography>
                  }
                  slotProps={{ typography: { component: "span", sx: { minWidth: 0 } } }}
                />
              );
            })}
          </FormGroup>
          {!info.labs.some((o) => o.testCount > 0) && (
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
              {t("newSamples.noTests")}
            </Typography>
          )}
          </>
        ),
        true
      );
    case "grade":
      return select(row.grade ?? "", (row.gradeOptions ?? []).map((g) => ({ value: g, label: g })), t("grid.selectGrade"),
        (v) => set({ grade: v }), true, t("grid.gradeHint"));
    case "productionStage":
      return select(row.productionStage ?? "", master.productionStages.map((s) => ({ value: s.name, label: s.name })),
        t("grid.stagePlaceholder"), (v) => set({ productionStage: v }), true);
    case "departmentId":
      return select(row.departmentId ?? "", named(category === "water" ? master.waterDepartments : master.departments),
        t("grid.selectDepartment"), (v) => set({ departmentId: v ? Number(v) : "" }), true);
    case "storageCondition":
      // With "Choose later" both are asked by "Prepare".
      if (row.chooseLater)
        return hideCaption ? wrap(<Typography variant="body2" sx={{ color: "text.secondary" }}>{t("newSamples.locations.atPrepare")}</Typography>) : null;
      return select(row.storageCondition ?? "", [
        { value: "Refrigerator", label: t("newSamples.locations.refrigerator") },
        { value: "RoomTemperature", label: t("newSamples.locations.roomTemperature") }
      ], t("newSamples.locations.selectStorage"), (v) => set({ storageCondition: v }), true);
    case "storageTimeHours":
      if (row.chooseLater)
        return hideCaption ? wrap(<Typography variant="body2" sx={{ color: "text.secondary" }}>{t("newSamples.locations.atPrepare")}</Typography>) : null;
      if (row.storageCondition !== "Refrigerator") return null;
      return wrap(
        <TextField size="small" fullWidth value={row.storageTimeHours ?? ""} error={!!error} disabled={saving}
          onChange={(e) => set({ storageTimeHours: e.target.value })}
          slotProps={{ htmlInput: { ...aria, dir: "ltr", inputMode: "numeric" } }} />,
        true
      );
    case "machineId":
      return select(row.machineId ?? "", named(master.machines), t("grid.selectMachine"),
        (v) => set({ machineId: v ? Number(v) : "" }), true);
    case "previousProduct": {
      const chemistry = isChemistryCleaning(labMode);
      const chosen = master.items.find((i) => i.id === row.previousProductItemId) ?? null;
      return wrap(
        chemistry ? (
          <Autocomplete size="small" fullWidth disabled={saving} options={master.items} getOptionLabel={(o) => o.name ?? ""}
            value={chosen} isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, item) => set({ previousProductItemId: item?.id ?? null, previousProductName: item?.name ?? "" })}
            renderInput={(params) => (
              <TextField {...params} error={!!error} placeholder={t("grid.selectFinishedProduct")}
                slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, ...aria } }} />
            )}
          />
        ) : (
          <Autocomplete freeSolo size="small" fullWidth disabled={saving} options={master.items}
            getOptionLabel={(o) => (typeof o === "string" ? o : o.name ?? "")}
            value={chosen ?? row.previousProductName ?? ""}
            onChange={(_, value) =>
              set(typeof value === "string"
                ? { previousProductItemId: null, previousProductName: value }
                : { previousProductItemId: value?.id ?? null, previousProductName: value?.name ?? "" })
            }
            onInputChange={(_, value, reason) => {
              if (reason === "input") set({ previousProductItemId: null, previousProductName: value });
            }}
            renderInput={(params) => (
              <TextField {...params} error={!!error} placeholder={t("grid.previousProductPlaceholder")}
                slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, ...aria } }} />
            )}
          />
        ),
        true
      );
    }
    case "techniques":
      return wrap(
        <FormGroup row role="group" aria-label={name} aria-describedby={describedBy}>
          {CLEANING_TECHNIQUES.map((tech) => {
            const label = tech === "Other" ? t("grid.otherTests") : tech;
            return (
              <FormControlLabel key={tech} disabled={saving} label={<Typography variant="body2">{label}</Typography>}
                control={
                  <Checkbox size="small" checked={(row.techniques ?? []).includes(tech)}
                    onChange={(e) => {
                      const current = row.techniques ?? [];
                      set({ techniques: e.target.checked ? [...current, tech] : current.filter((x) => x !== tech) });
                    }}
                  />
                }
              />
            );
          })}
        </FormGroup>,
        true,
        t("newSamples.otherTestsHint")
      );
    case "previousProductBatchNumber":
      return text("previousProductBatchNumber", t("grid.prevBatchPlaceholder"), true);
    case "batchNumber":
      return text("batchNumber", t("grid.batchPlaceholder"), true);
    case "controlNumber":
      return text("controlNumber", t("grid.controlPlaceholder"), category === "product" || category === "rm" || category === "pm");
    case "sampleQuantity":
      return text("sampleQuantity", t("grid.quantityPlaceholder"));
    case "mfgDate":
    case "expDate":
      return wrap(
        <DateField fullWidth value={row[control] ?? ""} error={!!error} disabled={saving}
          onChange={(v) => set({ [control]: v })}
          onIncompleteChange={(b) => set(control === "mfgDate" ? { mfgDateIncomplete: b } : { expDateIncomplete: b })}
          ariaLabel={name} ariaDescribedBy={describedBy} clearable={clearableDates} />
      );
    case "retentionQuantity": {
      const labs = labMode.kind === "choose" ? retentionLabChoices(row, info?.labs) : [];
      const unitError = problems.retentionQuantityUnit;
      return wrap(
        <Box sx={{ display: "flex", gap: 0.75, flexWrap: labs.length > 0 ? { xs: "wrap", lg: "nowrap" } : "wrap" }}>
          <TextField size="small" value={row.retentionQuantity ?? ""} error={!!error} disabled={saving}
            placeholder={t("grid.retentionQuantityPlaceholder")} sx={{ flex: "1 1 60px", minWidth: 60 }}
            onChange={(e) => set({ retentionQuantity: e.target.value })} slotProps={{ htmlInput: { ...aria, dir: "ltr", inputMode: "decimal" } }} />
          <Box data-row={row.id} data-field="retentionQuantityUnit" id={`f-${row.id}-retentionQuantityUnit`} sx={{ flex: "0 0 78px" }}>
            <TextField select size="small" fullWidth value={row.retentionQuantityUnit ?? ""} error={!!unitError} disabled={saving}
              onChange={(e) => set({ retentionQuantityUnit: e.target.value })}
              slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { "aria-label": t("newSamples.fieldName", { field: t("newSamples.retentionUnit"), number }), "aria-describedby": unitError ? errorId(row.id, "retentionQuantityUnit") : undefined } } }}>
              <MenuItem value="">
                <em>{t("grid.retentionUnitPlaceholder")}</em>
              </MenuItem>
              {RETAINED_QUANTITY_UNITS.map((u) => (
                <MenuItem key={u} value={u}>{u}</MenuItem>
              ))}
            </TextField>
          </Box>
          {unitError && (
            <Typography id={errorId(row.id, "retentionQuantityUnit")} variant="caption" sx={{ width: "100%", color: "error.main" }}>
              {unitError}
            </Typography>
          )}
          {labs.length > 0 && Boolean(row.retentionQuantity?.trim()) && (
            <TextField select size="small" disabled={saving} sx={{ flex: "1 1 120px", minWidth: 0 }}
              value={labs.some((l) => l.sectionId === row.retentionSectionId) ? row.retentionSectionId : ""}
              onChange={(e) => set({ retentionSectionId: Number(e.target.value) || undefined })}
              slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { "aria-label": t("grid.aria.retentionSection", { number }) } } }}>
              <MenuItem value="" disabled>{t("grid.retentionSectionPlaceholder")}</MenuItem>
              {labs.map((l) => (
                <MenuItem key={l.sectionId} value={l.sectionId}>{l.sectionName}</MenuItem>
              ))}
            </TextField>
          )}
        </Box>
      );
    }
    case "coaFile":
      return wrap(
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <Button component="label" size="small" variant="outlined" tabIndex={saving ? -1 : 0} disabled={saving} sx={{ maxWidth: "100%" }}
            aria-label={t("newSamples.coaButton", { label: row.coaFile ? row.coaFile.name : t("grid.attachCoa"), number })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.currentTarget.querySelector("input")?.click();
              }
            }}>
            <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {row.coaFile ? row.coaFile.name : t("grid.attachCoa")}
            </Box>
            <input type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.tiff" disabled={saving}
              onChange={(e) => {
                set({ coaFile: e.target.files?.[0] ?? null });
                e.target.value = "";
              }} />
          </Button>
          {row.coaFile && (
            <Button size="small" disabled={saving} onClick={() => set({ coaFile: null })}
              aria-label={t("newSamples.removeCoa", { number })}>
              {t("newSamples.remove")}
            </Button>
          )}
        </Box>
      );
    default:
      return null;
  }
}
