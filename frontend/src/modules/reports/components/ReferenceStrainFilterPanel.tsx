import { RefObject, useId } from "react";
import { Box, TextField, MenuItem, Select, InputLabel, FormControl, Button, Typography, Stack } from "@mui/material";
import { ReferenceStrainFilterOptions, ReferenceStrainSearchParams } from "../types/referenceStrainTypes";
import { DateField } from "../../../components/DateField";
import { useTranslation } from "../../../i18n";

interface ReferenceStrainFilterPanelProps {
  filterOptions: ReferenceStrainFilterOptions | null;
  draft: ReferenceStrainSearchParams;
  onChange: (patch: Partial<ReferenceStrainSearchParams>) => void;
  onSearch: () => void;
  onReset: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

export function ReferenceStrainFilterPanel({
  filterOptions,
  draft,
  onChange,
  onSearch,
  onReset,
  searchInputRef
}: ReferenceStrainFilterPanelProps) {
  const { t } = useTranslation("reports");
  const uid = useId();
  const receiptLabelId = `${uid}-receipt-range`;
  const usageLabelId = `${uid}-usage-range`;

  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: {
          xs: "minmax(0, 1fr)",
          sm: "repeat(2, minmax(0, 1fr))",
          lg: "repeat(4, minmax(0, 1fr))"
        },
        gap: 1.25,
        alignItems: "end"
      }}
    >
      <TextField
        fullWidth
        size="small"
        label={t("referenceStrain.filters.searchLabel")}
        placeholder={t("referenceStrain.filters.searchPlaceholder")}
        value={draft.search ?? ""}
        onChange={(e) => onChange({ search: e.target.value || undefined })}
        inputRef={searchInputRef}
      />

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-organism`}>{t("referenceStrain.filters.organismStrain")}</InputLabel>
        <Select
          labelId={`${uid}-organism`}
          label={t("referenceStrain.filters.organismStrain")}
          value={draft.organismId ?? ""}
          onChange={(e) => onChange({ organismId: e.target.value ? Number(e.target.value) : undefined })}
          inputProps={{ "aria-label": t("referenceStrain.filters.organismStrain") }}
        >
          <MenuItem value="">{t("referenceStrain.filters.allOrganisms")}</MenuItem>
          {(filterOptions?.organisms ?? []).map((o) => (
            <MenuItem key={o.id} value={o.id}>
              {o.scientificName} {o.atccNumber ? `(ATCC ${o.atccNumber})` : ""}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-approval`}>{t("referenceStrain.filters.approvalStatus")}</InputLabel>
        <Select
          labelId={`${uid}-approval`}
          label={t("referenceStrain.filters.approvalStatus")}
          value={draft.approvalStatus ?? ""}
          onChange={(e) => onChange({ approvalStatus: (e.target.value || undefined) as ReferenceStrainSearchParams["approvalStatus"] })}
          inputProps={{ "aria-label": t("referenceStrain.filters.approvalStatus") }}
        >
          <MenuItem value="">{t("referenceStrain.filters.allStatuses")}</MenuItem>
          <MenuItem value="PendingReview">{t("referenceStrain.filters.pendingReview")}</MenuItem>
          <MenuItem value="Approved">{t("referenceStrain.filters.approved")}</MenuItem>
          <MenuItem value="Rejected">{t("referenceStrain.filters.rejected")}</MenuItem>
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-destroyed`}>{t("referenceStrain.filters.activeDestroyed")}</InputLabel>
        <Select<"" | "true" | "false">
          labelId={`${uid}-destroyed`}
          label={t("referenceStrain.filters.activeDestroyed")}
          value={draft.isDestroyed === undefined ? "" : draft.isDestroyed ? "true" : "false"}
          onChange={(e) => onChange({ isDestroyed: e.target.value === "" ? undefined : e.target.value === "true" })}
          inputProps={{ "aria-label": t("referenceStrain.filters.activeDestroyed") }}
        >
          <MenuItem value="">{t("referenceStrain.filters.allBatches")}</MenuItem>
          <MenuItem value="false">{t("referenceStrain.filters.activeOnly")}</MenuItem>
          <MenuItem value="true">{t("referenceStrain.filters.destroyedOnly")}</MenuItem>
        </Select>
      </FormControl>

      <Box
        role="group"
        aria-labelledby={receiptLabelId}
        sx={{ gridColumn: { xs: "span 1", sm: "span 2" }, minWidth: 0 }}
      >
        <Typography id={receiptLabelId} sx={{ fontSize: 12, color: "text.secondary", mb: 0.5, fontWeight: 600 }}>
          {t("referenceStrain.filters.receiptDateRange")}
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 1 }}>
          <DateField
            label={t("referenceStrain.filters.from")}
            value={draft.receiptFromDate?.slice(0, 10) ?? ""}
            onChange={(v) => onChange({ receiptFromDate: v ? `${v}T00:00:00.000Z` : undefined })}
            max={draft.receiptToDate?.slice(0, 10)}
            fullWidth
          />
          <DateField
            label={t("referenceStrain.filters.to")}
            value={draft.receiptToDate?.slice(0, 10) ?? ""}
            onChange={(v) => onChange({ receiptToDate: v ? `${v}T23:59:59.999Z` : undefined })}
            min={draft.receiptFromDate?.slice(0, 10)}
            fullWidth
          />
        </Box>
      </Box>

      <Box
        role="group"
        aria-labelledby={usageLabelId}
        sx={{ gridColumn: { xs: "span 1", sm: "span 2" }, minWidth: 0 }}
      >
        <Typography id={usageLabelId} sx={{ fontSize: 12, color: "text.secondary", mb: 0.5, fontWeight: 600 }}>
          {t("referenceStrain.filters.gptUsageDateRange")}
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 1 }}>
          <DateField
            label={t("referenceStrain.filters.from")}
            value={draft.usageFromDate?.slice(0, 10) ?? ""}
            onChange={(v) => onChange({ usageFromDate: v ? `${v}T00:00:00.000Z` : undefined })}
            max={draft.usageToDate?.slice(0, 10)}
            fullWidth
          />
          <DateField
            label={t("referenceStrain.filters.to")}
            value={draft.usageToDate?.slice(0, 10) ?? ""}
            onChange={(v) => onChange({ usageToDate: v ? `${v}T23:59:59.999Z` : undefined })}
            min={draft.usageFromDate?.slice(0, 10)}
            fullWidth
          />
        </Box>
      </Box>

      <Stack
        direction="row"
        spacing={1}
        sx={{ gridColumn: "1 / -1", justifyContent: { xs: "stretch", sm: "flex-end" } }}
      >
        <Button
          variant="contained"
          color="primary"
          size="small"
          onClick={onSearch}
          sx={{ fontWeight: 700, height: 36, px: 2.5, whiteSpace: "nowrap", flex: { xs: 1, sm: "0 0 auto" } }}
        >
          {t("referenceStrain.filters.searchBatches")}
        </Button>
        <Button
          variant="outlined"
          size="small"
          onClick={onReset}
          sx={{ fontWeight: 600, height: 36, px: 2, whiteSpace: "nowrap" }}
        >
          {t("referenceStrain.filters.clear")}
        </Button>
      </Stack>
    </Box>
  );
}
