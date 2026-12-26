import { useEffect, useId, useRef, useState } from "react";
import { Box, Collapse, Paper, Stack } from "@mui/material";
import { FilterHeader } from "./components/FilterHeader";
import { ReferenceStrainFilterPanel } from "./components/ReferenceStrainFilterPanel";
import { ReferenceStrainResultsTable } from "./components/ReferenceStrainResultsTable";
import { ReferenceStrainReportService } from "./services/ReferenceStrainReportService";
import { useSearchAnswer } from "./services/useSearchAnswer";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useTranslation } from "../../i18n";
import {
  ReferenceStrainFilterOptions,
  ReferenceStrainSearchParams
} from "./types/referenceStrainTypes";

const DEFAULT_PAGE_SIZE = 25;

function baseParams(): ReferenceStrainSearchParams {
  return {
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    sortBy: "PreparedAt",
    sortDescending: true
  };
}

function countStrainFilters(draft: ReferenceStrainSearchParams): number {
  return [
    draft.search,
    draft.organismId,
    draft.approvalStatus,
    draft.isDestroyed !== undefined,
    draft.receiptFromDate,
    draft.receiptToDate,
    draft.usageFromDate,
    draft.usageToDate
  ].filter(Boolean).length;
}

const search = (params: ReferenceStrainSearchParams, signal: AbortSignal) => ReferenceStrainReportService.search(params, signal);

export function ReferenceStrainReportTab() {
  const { t } = useTranslation("reports");
  const [filterOptions, setFilterOptions] = useState<ReferenceStrainFilterOptions | null>(null);
  // Without this a failed load left every filter dropdown empty with no
  // explanation, as if no media, strains or products existed.
  const [filterOptionsFailed, setFilterOptionsFailed] = useState(false);
  const [draft, setDraft] = useState<ReferenceStrainSearchParams>(baseParams());
  const [applied, setApplied] = useState<ReferenceStrainSearchParams>(baseParams());
  const [filtersOpen, setFiltersOpen] = useState(true);
  const filtersId = useId();
  const { data: results, loading, failed } = useSearchAnswer(applied, search);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    ReferenceStrainReportService.getFilterOptions(controller.signal)
      .then((options) => { if (!controller.signal.aborted) setFilterOptions(options); })
      .catch(() => { if (!controller.signal.aborted) { setFilterOptions(null); setFilterOptionsFailed(true); } });
    return () => controller.abort();
  }, []);

  const handleSearch = () => setApplied({ ...draft, page: 1 });
  const handleReset = () => {
    const reset = baseParams();
    setDraft(reset);
    setApplied(reset);
  };

  return (
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Paper sx={{ p: 1.5 }}>
        <FilterHeader
          title={t("referenceStrain.filters.title")}
          resetLabel={t("referenceStrain.filters.reset")}
          open={filtersOpen}
          activeCount={countStrainFilters(draft)}
          controlsId={filtersId}
          onToggle={() => setFiltersOpen((o) => !o)}
          onReset={handleReset}
        />
        <Collapse in={filtersOpen} id={filtersId}>
          <Stack spacing={1.25} sx={{ mt: 1.25, minWidth: 0 }}>
            {filterOptionsFailed && (
              <LoadErrorAlert message={t("referenceStrain.errors.loadFilterOptions")} />
            )}
            <ReferenceStrainFilterPanel
              filterOptions={filterOptions}
              draft={draft}
              onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              onSearch={handleSearch}
              onReset={handleReset}
              searchInputRef={searchInputRef}
            />
          </Stack>
        </Collapse>
      </Paper>

      <Box sx={{ minWidth: 0 }}>
        <ReferenceStrainResultsTable
          results={results}
          loading={loading}
          error={failed ? t("referenceStrain.errors.loadBatches") : null}
          appliedParams={applied}
          onPageChange={(page) => setApplied((a) => ({ ...a, page }))}
          onPageSizeChange={(pageSize) => setApplied((a) => ({ ...a, pageSize, page: 1 }))}
          onClearFilters={handleReset}
        />
      </Box>
    </Stack>
  );
}
