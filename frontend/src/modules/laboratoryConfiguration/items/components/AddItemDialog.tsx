import { Alert, Autocomplete, Box, MenuItem, Select, Stack, TextField, Typography } from "@mui/material";
import { FieldHint, hintDescribedBy } from "../../../../components/FieldHint";
import { FormDialog } from "../../../../components/lab";
import { RecordChangedBanner } from "../../../../components/RecordChangedBanner";
import { TestCodePickerMulti } from "../../../../components/TestCodePickerMulti";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import type { DocumentMasterSummaryDto } from "../../../documentControl/types/documentControlTypes";
import { getItemHints } from "../hints";
import type { Item } from "../services/ItemService";
import { AddItemCopySection } from "./AddItemCopySection";
import { useAddItemForm, type AddItemSavePayload } from "./useAddItemForm";

interface AddItemDialogProps {
  open: boolean;
  itemToEdit: Item | null;
  existingItems?: Item[];
  startFromExisting?: boolean;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onExited?: () => void;
  onItemReloaded?: (item: Item) => void;
  onSave: (itemData: AddItemSavePayload) => Promise<void | "reasonRequired">;
}

export function AddItemDialog({
  open,
  itemToEdit,
  existingItems,
  startFromExisting = false,
  onClose,
  onDirtyChange,
  onExited,
  onItemReloaded,
  onSave
}: AddItemDialogProps) {
  const f = useAddItemForm({
    open,
    itemToEdit,
    existingItems,
    startFromExisting,
    onDirtyChange,
    onItemReloaded,
    onClose,
    onSave
  });
  const hints = getItemHints(f.t);
  const guard = useDiscardGuard(open && f.editFormIsDirty && !f.saving, onClose);
  const showCopySection = !f.currentItem && (startFromExisting || f.sourceItem !== null);

  return (
    <>
      <FormDialog
        open={open}
        onClose={guard.requestClose}
        onExited={onExited}
        onSubmit={f.handleSubmit}
        maxWidth="sm"
        title={
          f.currentItem
            ? f.t("items.addDialog.editTitle", { name: f.currentItem.name })
            : startFromExisting
              ? f.t("items.addDialog.newFromExistingTitle")
              : f.t("items.addDialog.addTitle")
        }
        submitLabel={f.currentItem ? f.t("items.addDialog.saveChanges") : f.t("items.addDialog.saveItem")}
        submitting={f.saving || f.reloading}
        error={f.error}
      >
        <Stack spacing={2}>
          {open && f.currentItem && (
            <RecordChangedBanner
              type="item"
              id={f.currentItem.id}
              dirty={false}
              onReload={() => void f.reloadItem()}
            />
          )}
          {f.reloadedNote && (
            <Alert severity={Object.keys(f.fieldConflicts).length > 0 ? "warning" : "info"} role="status">
              {f.reloadedNote}
            </Alert>
          )}
          {!f.currentItem && (
            <AddItemCopySection
              sourceOptions={f.sourceOptions}
              sourceItem={f.sourceItem}
              loadingSourceItems={f.loadingSourceItems}
              showCopySection={showCopySection}
              copySpecifications={f.copySpecifications}
              copyAutoAssignedTests={f.copyAutoAssignedTests}
              onEnsureLoaded={f.ensureSourceItemsLoaded}
              onPickSource={f.handlePickSource}
              onCopySpecificationsChange={f.setCopySpecifications}
              onCopyAutoAssignedTestsChange={f.setCopyAutoAssignedTests}
            />
          )}

          <TextField
            size="small"
            label={f.t("items.addDialog.itemNameLabel")}
            value={f.form.name}
            onChange={(e) => f.setField("name", e.target.value)}
            helperText={f.fieldConflicts.name}
            required
            fullWidth
          />

          <Stack direction="row" spacing={2}>
            <TextField
              size="small"
              label={f.t("items.addDialog.itemCodeLabel")}
              value={f.form.code}
              onChange={(e) => f.setField("code", e.target.value)}
              helperText={f.fieldConflicts.code}
              required
              sx={{ flex: 1 }}
              slotProps={{ input: { "aria-describedby": hintDescribedBy("items-item-code") } }}
            />
            <FieldHint id="items-item-code" label={f.t("items.addDialog.itemCodeHintLabel")} hint={hints.itemCode} />
            <Autocomplete<DocumentMasterSummaryDto, false, false, true>
              freeSolo
              size="small"
              options={f.options}
              loading={f.searchingDocs}
              value={f.form.sopNumber}
              onChange={f.handleSopChange}
              onInputChange={f.handleSopInputChange}
              filterOptions={(x) => x}
              getOptionLabel={(option) =>
                typeof option === "string" ? option : `${option.companyDocumentCode} — ${option.title}`
              }
              isOptionEqualToValue={(option, val) =>
                typeof val === "string"
                  ? option.companyDocumentCode === val
                  : option.companyDocumentCode === val?.companyDocumentCode
              }
              renderOption={(props, option) => {
                const { key, ...restProps } = props;
                const label = typeof option === "string" ? option : `${option.companyDocumentCode} — ${option.title}`;
                return (
                  <li key={key ?? (typeof option === "string" ? option : option.id)} {...restProps}>
                    {label}
                  </li>
                );
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  size="small"
                  label={f.t("items.addDialog.sopNumberLabel")}
                  helperText={f.fieldConflicts.sopNumber}
                />
              )}
              sx={{ flex: 1 }}
            />
            <FieldHint id="items-sop-number" label={f.t("items.addDialog.sopNumberHintLabel")} hint={hints.sopNumber} />
          </Stack>

          <Box>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", mb: 0.5 }}>
              <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, display: "block" }}>
                {f.t("items.addDialog.categoryLabel")}
              </Typography>
              <FieldHint id="items-category" label={f.t("items.addDialog.categoryLabel")} hint={hints.category} />
            </Stack>
            <Select
              size="small"
              value={f.form.category}
              onChange={(e) => f.setField("category", e.target.value)}
              fullWidth
              inputProps={{
                "aria-label": f.t("items.addDialog.categoryLabel"),
                "aria-describedby": hintDescribedBy("items-category")
              }}
            >
              {f.categories.map((c) => (
                <MenuItem key={c.value} value={c.value}>
                  {c.label}
                </MenuItem>
              ))}
            </Select>
            {f.fieldConflicts.category && (
              <Typography variant="caption" color="warning.main" sx={{ display: "block", mt: 0.5 }}>
                {f.fieldConflicts.category}
              </Typography>
            )}
          </Box>

          {f.form.category === "RawMaterial" && (
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 1.5 }}>
              <TextField
                label={f.t("items.addDialog.minSampleQtyLabel")}
                size="small"
                type="number"
                value={f.form.minSampleQuantity ?? ""}
                onChange={(e) => f.setField("minSampleQuantity", e.target.value === "" ? null : Number(e.target.value))}
                helperText={f.fieldConflicts.minSampleQuantity}
                slotProps={{ htmlInput: { step: "any" } }}
              />
              <TextField
                label={f.t("items.addDialog.minRetestQtyLabel")}
                size="small"
                type="number"
                value={f.form.minRetestSampleQuantity ?? ""}
                onChange={(e) => f.setField("minRetestSampleQuantity", e.target.value === "" ? null : Number(e.target.value))}
                helperText={f.fieldConflicts.minRetestSampleQuantity}
                slotProps={{ htmlInput: { step: "any" } }}
              />
              <TextField
                label={f.t("items.addDialog.quantityUnitLabel")}
                size="small"
                placeholder={f.t("items.addDialog.quantityUnitPlaceholder")}
                value={f.form.minSampleQuantityUnit}
                onChange={(e) => f.setField("minSampleQuantityUnit", e.target.value)}
                helperText={f.fieldConflicts.minSampleQuantityUnit}
              />
            </Box>
          )}

          <Box>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", mb: 0.5 }}>
              <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, display: "block" }}>
                {f.t("items.addDialog.assignedTestsHeading")}
              </Typography>
              <FieldHint id="items-assigned-tests" label={f.t("items.addDialog.assignedTestsLabel")} hint={hints.assignedTests} />
            </Stack>
            <TestCodePickerMulti
              value={f.form.testCodes}
              onChange={(codes) => f.setField("testCodes", codes)}
              label={f.t("items.addDialog.assignedTestsLabel")}
            />
            {f.fieldConflicts.testCodes && (
              <Typography variant="caption" color="warning.main" sx={{ display: "block", mt: 0.5 }}>
                {f.fieldConflicts.testCodes}
              </Typography>
            )}
            {!f.currentItem && f.sourceItem && f.copyAutoAssignedTests && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                {f.sourceItem.assignedTests?.length
                  ? f.t("items.addDialog.copyTestsWithCodes", {
                      name: f.sourceItem.name,
                      codes: f.sourceItem.assignedTests.map((x) => x.testCode).join(", ")
                    })
                  : f.t("items.addDialog.copyTestsNoCodes", { name: f.sourceItem.name })}
              </Typography>
            )}
          </Box>
        </Stack>
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
