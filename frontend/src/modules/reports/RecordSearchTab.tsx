import { useEffect, useId, useRef, useState } from "react";
import { Collapse, Divider, Paper, Stack } from "@mui/material";
import { FilterHeader } from "./components/FilterHeader";
import { ReportFilterPanel } from "./components/ReportFilterPanel";
import { ReportResultsTable } from "./components/ReportResultsTable";
import { QuickReportsTiles } from "./components/QuickReportsTiles";
import { ReportingService } from "./services/ReportingService";
import { useSearchAnswer } from "./services/useSearchAnswer";
import { FilterOptionsResponse, ResultRecordSearchParams, SampleCategory } from "./types/reportingTypes";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useTranslation } from "../../i18n";

function countRecordSearchFilters(draft: ResultRecordSearchParams): number {
  return [
    draft.search,
    draft.resultKind,
    draft.category,
    draft.testCode,
    draft.resultLevel,
    draft.sampleStatus,
    draft.approvalStatus,
    draft.fromDate,
    draft.toDate,
    draft.subjectName
  ].filter(Boolean).length;
}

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
  const [filtersOpen, setFiltersOpen] = useState(true);
  const filtersId = useId();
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
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Paper sx={{ p: 1.5 }}>
        <FilterHeader
          title={t("search.filters.title")}
          resetLabel={t("search.filters.reset")}
          open={filtersOpen}
          activeCount={countRecordSearchFilters(draft)}
          controlsId={filtersId}
          onToggle={() => setFiltersOpen((o) => !o)}
          onReset={handleReset}
        />
        <Collapse in={filtersOpen} id={filtersId}>
          <Stack spacing={1.25} sx={{ mt: 1.25, minWidth: 0 }}>
            {filterOptionsFailed && (
              <LoadErrorAlert message={t("search.errors.loadFilterOptions")} />
            )}
            <ReportFilterPanel
              filterOptions={filterOptions}
              draft={draft}
              onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              onSearch={handleSearch}
              searchInputRef={searchInputRef}
            />
            <Divider />
            <QuickReportsTiles
              onPreset={handlePreset}
              onCustomReport={handleCustomReport}
              onMediaGptReport={() => onNavigateTab?.(2)}
              onReferenceStrainsReport={() => onNavigateTab?.(3)}
            />
          </Stack>
        </Collapse>
      </Paper>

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
    </Stack>
  );
}
