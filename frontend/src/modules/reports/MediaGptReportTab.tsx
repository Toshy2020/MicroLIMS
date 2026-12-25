import { useEffect, useRef, useState } from "react";
import { Box, Stack } from "@mui/material";
import { MediaGptFilterPanel } from "./components/MediaGptFilterPanel";
import { MediaGptResultsTable } from "./components/MediaGptResultsTable";
import { MediaGptSummaryCard } from "./components/MediaGptSummaryCard";
import { MediaGptReportService } from "./services/MediaGptReportService";
import { useSearchAnswer } from "./services/useSearchAnswer";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useTranslation } from "../../i18n";
import {
  MediaGptFilterOptions,
  MediaGptSearchParams
} from "./types/mediaGptTypes";

interface MediaGptReportTabProps {
  fromDate?: string;
  toDate?: string;
}

const DEFAULT_PAGE_SIZE = 25;

function baseParams(fromDate?: string, toDate?: string): MediaGptSearchParams {
  return {
    fromDate,
    toDate,
    evaluationType: "GrowthPromotion", // Default to Growth Promotion only as specified
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    sortBy: "PreparedAt",
    sortDescending: true
  };
}

const search = (params: MediaGptSearchParams, signal: AbortSignal) => Promise.all([
  MediaGptReportService.search(params, signal),
  MediaGptReportService.getSummary(params.fromDate, params.toDate, params.mediaType, signal)
]);

export function MediaGptReportTab({ fromDate, toDate }: MediaGptReportTabProps) {
  const { t } = useTranslation("reports");
  const [filterOptions, setFilterOptions] = useState<MediaGptFilterOptions | null>(null);
  // Without this a failed load left every filter dropdown empty with no
  // explanation, as if no media, strains or products existed.
  const [filterOptionsFailed, setFilterOptionsFailed] = useState(false);
  const [draft, setDraft] = useState<MediaGptSearchParams>(baseParams(fromDate, toDate));
  const [applied, setApplied] = useState<MediaGptSearchParams>(baseParams(fromDate, toDate));
  const { data, loading, failed } = useSearchAnswer(applied, search);
  const results = data?.[0] ?? null;
  const summary = data?.[1] ?? null;
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    MediaGptReportService.getFilterOptions(controller.signal)
      .then((options) => { if (!controller.signal.aborted) setFilterOptions(options); })
      .catch(() => { if (!controller.signal.aborted) { setFilterOptions(null); setFilterOptionsFailed(true); } });
    return () => controller.abort();
  }, []);

  // Quick period change
  useEffect(() => {
    setDraft((d) => ({ ...d, fromDate, toDate }));
    setApplied((a) => ({ ...a, fromDate, toDate, page: 1 }));
  }, [fromDate, toDate]);

  const handleSearch = () => setApplied({ ...draft, page: 1 });
  const handleReset = () => {
    const reset = baseParams(fromDate, toDate);
    setDraft(reset);
    setApplied(reset);
  };

  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "300px minmax(0, 1fr)" }, gap: 2, alignItems: "start" }}>
      <Stack spacing={2} sx={{ minWidth: 0 }}>
        {filterOptionsFailed && (
          <LoadErrorAlert message={t("mediaGpt.errors.loadFilterOptions")} />
        )}
        <MediaGptFilterPanel
          filterOptions={filterOptions}
          draft={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          onSearch={handleSearch}
          onReset={handleReset}
          searchInputRef={searchInputRef}
        />
      </Stack>

      <Box>
        <MediaGptSummaryCard summary={summary} loading={loading} />
        <MediaGptResultsTable
          results={results}
          loading={loading}
          error={failed ? t("mediaGpt.errors.loadRecords") : null}
          appliedParams={applied}
          onPageChange={(page) => setApplied((a) => ({ ...a, page }))}
          onPageSizeChange={(pageSize) => setApplied((a) => ({ ...a, pageSize, page: 1 }))}
          onClearFilters={handleReset}
        />
      </Box>
    </Box>
  );
}
