import { useEffect, useRef, useState } from "react";
import { Box, Stack } from "@mui/material";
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

const search = (params: ReferenceStrainSearchParams, signal: AbortSignal) => ReferenceStrainReportService.search(params, signal);

export function ReferenceStrainReportTab() {
  const { t } = useTranslation("reports");
  const [filterOptions, setFilterOptions] = useState<ReferenceStrainFilterOptions | null>(null);
  // Without this a failed load left every filter dropdown empty with no
  // explanation, as if no media, strains or products existed.
  const [filterOptionsFailed, setFilterOptionsFailed] = useState(false);
  const [draft, setDraft] = useState<ReferenceStrainSearchParams>(baseParams());
  const [applied, setApplied] = useState<ReferenceStrainSearchParams>(baseParams());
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
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "300px minmax(0, 1fr)" }, gap: 2, alignItems: "start" }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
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

      <Box>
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
    </Box>
  );
}
