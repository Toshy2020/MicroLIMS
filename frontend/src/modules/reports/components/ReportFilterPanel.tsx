import { RefObject, useId } from "react";
import { Box, TextField, MenuItem, Select, InputLabel, FormControl, Button, Typography, useTheme } from "@mui/material";
import { statusLabel, statusTone } from "../../../theme/statusTokens";
import { categoryLabel } from "../../../components/StatusBadge";
import { FilterOptionsResponse, ResultLevel, ResultRecordSearchParams } from "../types/reportingTypes";
import { DateField } from "../../../components/DateField";
import { useTranslation } from "../../../i18n";

const RESULT_LEVEL_SEGMENTS: { value: ResultLevel | ""; key: string }[] = [
  { value: "", key: "all" },
  { value: "WithinLimit", key: "WithinLimit" },
  { value: "AlertLevel", key: "AlertLevel" },
  { value: "ActionLevel", key: "ActionLevel" },
  { value: "OutOfSpecification", key: "OutOfSpecification" }
];

const SAMPLE_STATUS_OPTIONS = ["Received", "InTesting", "UnderReview", "UnderApproval", "Approved", "Rejected", "RetestRequested"];
const APPROVAL_STATUS_OPTIONS = ["Approved", "Pending", "Rejected"];

// yyyy-MM-dd out of a full ISO timestamp, for <input type="date"> value.
function isoToDateInput(iso?: string): string {
  return iso ? iso.slice(0, 10) : "";
}

interface ReportFilterPanelProps {
  filterOptions: FilterOptionsResponse | null;
  draft: ResultRecordSearchParams;
  onChange: (patch: Partial<ResultRecordSearchParams>) => void;
  onSearch: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

// Responsive filter grid for the Record Search tab. Every field here only
// edits draft state - nothing queries the API until "Search Records" is clicked.
export function ReportFilterPanel({ filterOptions, draft, onChange, onSearch, searchInputRef }: ReportFilterPanelProps) {
  const { t } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  const theme = useTheme();
  const uid = useId();
  const dateRangeLabelId = `${uid}-date-range`;
  const resultLevelLabelId = `${uid}-result-level`;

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
        fullWidth size="small" label={t("search.filters.searchLabel")}
        placeholder={t("search.filters.searchPlaceholder")}
        value={draft.search ?? ""}
        onChange={(e) => onChange({ search: e.target.value || undefined })}
        inputRef={searchInputRef}
        onKeyDown={(e) => { if (e.key === "Enter") onSearch(); }}
      />

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-result-type`}>{t("search.filters.resultType")}</InputLabel>
        <Select
          labelId={`${uid}-result-type`}
          label={t("search.filters.resultType")} value={draft.resultKind ?? ""}
          onChange={(e) => onChange({ resultKind: (e.target.value || undefined) as ResultRecordSearchParams["resultKind"] })}
          inputProps={{ "aria-label": t("search.filters.resultType") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          <MenuItem value="Quantitative">{t("search.filters.quantitative")}</MenuItem>
          <MenuItem value="Qualitative">{t("search.filters.qualitative")}</MenuItem>
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-category`}>{t("search.filters.category")}</InputLabel>
        <Select
          labelId={`${uid}-category`}
          label={t("search.filters.category")} value={draft.category ?? ""}
          onChange={(e) => onChange({ category: (e.target.value || undefined) as ResultRecordSearchParams["category"] })}
          inputProps={{ "aria-label": t("search.filters.category") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          {(filterOptions?.categories ?? []).map((c) => (
            <MenuItem key={c} value={c}>{categoryLabel(c)}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-test`}>{t("search.filters.test")}</InputLabel>
        <Select
          labelId={`${uid}-test`}
          label={t("search.filters.test")} value={draft.testCode ?? ""}
          onChange={(e) => onChange({ testCode: e.target.value || undefined })}
          inputProps={{ "aria-label": t("search.filters.test") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          {(filterOptions?.testCodes ?? []).map((tOpt) => (
            <MenuItem key={tOpt.testCode} value={tOpt.testCode}>{tOpt.testCode} - {tOpt.testDisplayName}</MenuItem>
          ))}
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-status`}>{t("search.filters.status")}</InputLabel>
        <Select
          labelId={`${uid}-status`}
          label={t("search.filters.status")} value={draft.sampleStatus ?? ""}
          onChange={(e) => onChange({ sampleStatus: (e.target.value || undefined) as ResultRecordSearchParams["sampleStatus"] })}
          inputProps={{ "aria-label": t("search.filters.status") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          {SAMPLE_STATUS_OPTIONS.map((s) => <MenuItem key={s} value={s}>{statusLabel(s, tCommon)}</MenuItem>)}
        </Select>
      </FormControl>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-approval`}>{t("search.filters.approvalStatus")}</InputLabel>
        <Select
          labelId={`${uid}-approval`}
          label={t("search.filters.approvalStatus")} value={draft.approvalStatus ?? ""}
          onChange={(e) => onChange({ approvalStatus: (e.target.value || undefined) as ResultRecordSearchParams["approvalStatus"] })}
          inputProps={{ "aria-label": t("search.filters.approvalStatus") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          {APPROVAL_STATUS_OPTIONS.map((s) => <MenuItem key={s} value={s}>{statusLabel(s, tCommon)}</MenuItem>)}
        </Select>
      </FormControl>

      <Box
        role="group"
        aria-labelledby={dateRangeLabelId}
        sx={{ gridColumn: { xs: "span 1", sm: "span 2" }, minWidth: 0 }}
      >
        <Typography id={dateRangeLabelId} sx={{ fontSize: 12, color: "text.secondary", mb: 0.5, fontWeight: 600 }}>
          {t("search.filters.dateRange")}
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 1 }}>
          <DateField
            fullWidth label={t("search.filters.fromDate")} value={isoToDateInput(draft.fromDate)}
            max={isoToDateInput(draft.toDate)}
            onChange={(v) => onChange({ fromDate: v ? `${v}T00:00:00.000Z` : undefined })}
          />
          <DateField
            fullWidth label={t("search.filters.toDate")} value={isoToDateInput(draft.toDate)}
            min={isoToDateInput(draft.fromDate)}
            onChange={(v) => onChange({ toDate: v ? `${v}T23:59:59.999Z` : undefined })}
          />
        </Box>
      </Box>

      <FormControl fullWidth size="small">
        <InputLabel id={`${uid}-location`}>{t("search.filters.locationPoint")}</InputLabel>
        <Select
          labelId={`${uid}-location`}
          label={t("search.filters.locationPoint")} value={draft.subjectName ?? ""}
          onChange={(e) => onChange({ subjectName: e.target.value || undefined })}
          inputProps={{ "aria-label": t("search.filters.locationPoint") }}
        >
          <MenuItem value="">{t("search.filters.all")}</MenuItem>
          {(filterOptions?.subjectNames ?? []).map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </Select>
      </FormControl>

      <Box
        role="group"
        aria-labelledby={resultLevelLabelId}
        sx={{ gridColumn: { xs: "span 1", sm: "span 2" }, minWidth: 0 }}
      >
        <Typography id={resultLevelLabelId} sx={{ fontSize: 12, color: "text.secondary", mb: 0.5, fontWeight: 600 }}>
          {t("search.filters.resultLevel")}
        </Typography>
        <Box sx={{ display: "flex", flexWrap: { xs: "wrap", md: "nowrap" }, gap: 0.5 }}>
          {RESULT_LEVEL_SEGMENTS.map((seg) => {
            const selected = (draft.resultLevel ?? "") === seg.value;
            const color = seg.value ? theme.custom.status[statusTone(seg.value)].text : theme.palette.primary.main;
            return (
              <Button
                key={seg.key} size="small" aria-pressed={selected}
                onClick={() => onChange({ resultLevel: (seg.value || undefined) as ResultRecordSearchParams["resultLevel"] })}
                sx={{
                  fontSize: 12, minWidth: 0, px: 1, py: 0.5, textTransform: "none", whiteSpace: "nowrap",
                  color: selected ? theme.palette.getContrastText(color) : color,
                  bgcolor: selected ? color : "transparent",
                  border: `1px solid ${color}`,
                  "&:hover": { bgcolor: selected ? color : `${color}1a` }
                }}
              >
                {t(`search.filters.levels.${seg.key}`)}
              </Button>
            );
          })}
        </Box>
      </Box>

      <Box sx={{ display: "flex", justifyContent: { xs: "stretch", sm: "flex-end" } }}>
        <Button variant="contained" size="small" onClick={onSearch} sx={{ width: { xs: "100%", sm: "auto" }, fontWeight: 700, height: 36, px: 2.5, whiteSpace: "nowrap" }}>
          {t("search.filters.searchRecords")}
        </Button>
      </Box>
    </Box>
  );
}
