import { RefObject, useId } from "react";
import { Box, TextField, MenuItem, Select, InputLabel, FormControl, Button, Stack } from "@mui/material";
import { EvaluationOutcome, EvaluationType, MediaGptFilterOptions, MediaGptSearchParams } from "../types/mediaGptTypes";
import { useTranslation } from "../../../i18n";

interface MediaGptFilterPanelProps {
  filterOptions: MediaGptFilterOptions | null;
  draft: MediaGptSearchParams;
  onChange: (patch: Partial<MediaGptSearchParams>) => void;
  onSearch: () => void;
  onReset: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

export function MediaGptFilterPanel({
  filterOptions,
  draft,
  onChange,
  onSearch,
  onReset,
  searchInputRef
}: MediaGptFilterPanelProps) {
  const { t } = useTranslation("reports");
  const uid = useId();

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
        label={t("mediaGpt.filters.searchLabel")}
        placeholder={t("mediaGpt.filters.searchPlaceholder")}
        value={draft.search ?? ""}
        onChange={(e) => onChange({ search: e.target.value || undefined })}
        inputRef={searchInputRef}
      />

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-eval-type`}>{t("mediaGpt.filters.evaluationType")}</InputLabel>
        <Select
          labelId={`${uid}-eval-type`}
          label={t("mediaGpt.filters.evaluationType")}
          value={draft.evaluationType ?? ""}
          onChange={(e) => onChange({ evaluationType: (e.target.value || undefined) as EvaluationType | undefined })}
          inputProps={{ "aria-label": t("mediaGpt.filters.evaluationType") }}
        >
          <MenuItem value="">{t("mediaGpt.filters.allEvaluationTypes")}</MenuItem>
          <MenuItem value="GrowthPromotion">{t("mediaGpt.filters.growthPromotion")}</MenuItem>
          <MenuItem value="IndicationInhibition">{t("mediaGpt.filters.indicationInhibition")}</MenuItem>
          <MenuItem value="EnrichmentCharacteristics">{t("mediaGpt.filters.enrichmentCharacteristics")}</MenuItem>
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-media-type`}>{t("mediaGpt.filters.mediaType")}</InputLabel>
        <Select
          labelId={`${uid}-media-type`}
          label={t("mediaGpt.filters.mediaType")}
          value={draft.mediaType ?? ""}
          onChange={(e) => onChange({ mediaType: e.target.value || undefined })}
          inputProps={{ "aria-label": t("mediaGpt.filters.mediaType") }}
        >
          <MenuItem value="">{t("mediaGpt.filters.allMediaTypes")}</MenuItem>
          {(filterOptions?.mediaTypes ?? []).map((m) => (
            <MenuItem key={m} value={m}>{m}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-outcome`}>{t("mediaGpt.filters.evaluationOutcome")}</InputLabel>
        <Select
          labelId={`${uid}-outcome`}
          label={t("mediaGpt.filters.evaluationOutcome")}
          value={draft.outcome ?? ""}
          onChange={(e) => onChange({ outcome: (e.target.value || undefined) as EvaluationOutcome | undefined })}
          inputProps={{ "aria-label": t("mediaGpt.filters.evaluationOutcome") }}
        >
          <MenuItem value="">{t("mediaGpt.filters.allOutcomes")}</MenuItem>
          <MenuItem value="Conform">{t("mediaGpt.filters.conform")}</MenuItem>
          <MenuItem value="NonConform">{t("mediaGpt.filters.nonConform")}</MenuItem>
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-approval`}>{t("mediaGpt.filters.approvalStatus")}</InputLabel>
        <Select
          labelId={`${uid}-approval`}
          label={t("mediaGpt.filters.approvalStatus")}
          value={draft.approvalStatus ?? ""}
          onChange={(e) => onChange({ approvalStatus: (e.target.value || undefined) as MediaGptSearchParams["approvalStatus"] })}
          inputProps={{ "aria-label": t("mediaGpt.filters.approvalStatus") }}
        >
          <MenuItem value="">{t("mediaGpt.filters.allStatuses")}</MenuItem>
          <MenuItem value="PendingReview">{t("mediaGpt.filters.pendingReview")}</MenuItem>
          <MenuItem value="Approved">{t("mediaGpt.filters.approved")}</MenuItem>
          <MenuItem value="Rejected">{t("mediaGpt.filters.rejected")}</MenuItem>
        </Select>
      </FormControl>

      <Stack
        direction="row"
        spacing={1}
        sx={{
          gridColumn: { xs: "span 1", sm: "span 1", lg: "span 3" },
          justifyContent: { xs: "stretch", sm: "flex-end" }
        }}
      >
        <Button
          variant="contained"
          color="primary"
          size="small"
          onClick={onSearch}
          sx={{ fontWeight: 700, height: 36, px: 2.5, whiteSpace: "nowrap", flex: { xs: 1, sm: "0 0 auto" } }}
        >
          {t("mediaGpt.filters.searchLots")}
        </Button>
        <Button
          variant="outlined"
          size="small"
          onClick={onReset}
          sx={{ fontWeight: 600, height: 36, px: 2, whiteSpace: "nowrap" }}
        >
          {t("mediaGpt.filters.clear")}
        </Button>
      </Stack>
    </Box>
  );
}
