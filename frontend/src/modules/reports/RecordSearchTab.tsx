import { useEffect, useRef, useState } from "react";
import { Box, Stack } from "@mui/material";
import { ReportFilterPanel } from "./components/ReportFilterPanel";
import { ReportResultsTable } from "./components/ReportResultsTable";
import { QuickReportsTiles } from "./components/QuickReportsTiles";
import { ReportingService } from "./services/ReportingService";
import { useSearchAnswer } from "./services/useSearchAnswer";
import { FilterOptionsResponse, ResultRecordSearchParams, SampleCategory } from "./types/reportingTypes";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useTranslation } from "../../i18n";

interface RecordSearchTabProps {
  fromDate: string | undefined;
  toDate: string | undefined;
  onAnalyzeTrend?: (testCode: string, subjectName: string, category: SampleCategory) => void;
  onNavigateTab?: (tabIndex: number) => void;
}

const DEFAULT_PAGE_SIZE = 25;

function baseParams(fromDate: string | undefined, toDate: string | undefined): ResultRecordSearchParams {
  return { fromDate, toDate, page: 1, pageSize: DEFAULT_PAGE_SIZE, sortBy: "ResultEnteredAt", sortDescending: true };
}

const search = (params: ResultRecordSearchParams, signal: AbortSignal) => ReportingService.searchResults(params, signal);

// Orchestrates the Record Search tab: loads filter-options once, holds
// draft (form) vs applied (actually queried) filter state, and re-runs
// the search whenever `applied` changes. The quick-period selector
// above the tabs is the one exception to "apply on button click" -
// changing it re-applies immediately, carrying over whatever other
// filters are currently applied.
export function RecordSearchTab({ fromDate, toDate, onAnalyzeTrend, onNavigateTab }: RecordSearchTabProps) {
  const { t } = useTranslation("reports");
  const [filterOptions, setFilterOptions] = useState<FilterOptionsResponse | null>(null);
  // Without this a failed load left every filter dropdown empty with no
  // explanation, as if no media, strains or products existed.
  const [filterOptionsFailed, setFilterOptionsFailed] = useState(false);
  const [draft, setDraft] = useState<ResultRecordSearchParams>(baseParams(fromDate, toDate));
  const [applied, setApplied] = useState<ResultRecordSearchParams>(baseParams(fromDate, toDate));
  const { data: results, loading, failed } = useSearchAnswer(applied, search);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    ReportingService.getFilterOptions(controller.signal)
      .then((options) => { if (!controller.signal.aborted) setFilterOptions(options); })
      .catch(() => { if (!controller.signal.aborted) { setFilterOptions(null); setFilterOptionsFailed(true); } });
    return () => controller.abort();
  }, []);

  // Quick-period change: immediate apply, carrying over every other
  // currently-applied filter (not the unsaved draft edits).
  useEffect(() => {
    setDraft((d) => ({ ...d, fromDate, toDate }));
    setApplied((a) => ({ ...a, fromDate, toDate, page: 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate]);

  const handleSearch = () => setApplied({ ...draft, page: 1 });
  const handleReset = () => {
    const reset = baseParams(fromDate, toDate);
    setDraft(reset);
    setApplied(reset);
  };

  // Preset tiles run immediately (same single-click exception as the
  // quick-period selector) - a clean slate except for the current date
  // range, then the chosen category.
  const handlePreset = (category: SampleCategory) => {
    const preset = { ...baseParams(fromDate, toDate), category };
    setDraft(preset);
    setApplied(preset);
  };

  const handleCustomReport = () => {
    handleReset();
    searchInputRef.current?.focus();
  };

  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "300px minmax(0, 1fr)" }, gap: 2, alignItems: "start" }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        {filterOptionsFailed && (
          <LoadErrorAlert message={t("search.errors.loadFilterOptions")} />
        )}
        <ReportFilterPanel
          filterOptions={filterOptions}
          draft={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onSearch={handleSearch}
          onReset={handleReset}
          searchInputRef={searchInputRef}
        />
        <QuickReportsTiles
          onPreset={handlePreset}
          onCustomReport={handleCustomReport}
          onMediaGptReport={() => onNavigateTab?.(2)}
          onReferenceStrainsReport={() => onNavigateTab?.(3)}
        />
      </Stack>

      <ReportResultsTable
        results={results}
        loading={loading}
        error={failed ? t("search.errors.loadResults") : null}
        appliedParams={applied}
        onPageChange={(page) => setApplied((a) => ({ ...a, page }))}
        onPageSizeChange={(pageSize) => setApplied((a) => ({ ...a, pageSize, page: 1 }))}
        onClearFilters={handleReset}
        onAnalyzeTrend={onAnalyzeTrend}
      />
    </Box>
  );
}
