import { useReportDownload } from "../services/useReportDownload";
import { formatDateTimeWithTimeZone, formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import type { StatusTone } from "../../../theme/statusTokens";
import { StatusBadge } from "../../../components/StatusBadge";
import { SectionTitle } from "../../../components/SectionTitle";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useEffect, useRef, useState } from "react";
import {
  Box, Paper, Typography, Chip, IconButton, Tooltip, Button, Alert, Stack, CircularProgress, useTheme
} from "@mui/material";
import VisibilityIcon from "@mui/icons-material/Visibility";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import { MediaGptDetail, MediaGptListItem, MediaGptSearchParams, MediaGptSearchResponse } from "../types/mediaGptTypes";
import { MediaGptReportService } from "../services/MediaGptReportService";
import { MediaGptDetailDialog } from "./MediaGptDetailDialog";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { useRowSelection } from "../../../components/lab/table/useRowSelection";
import { useTranslation } from "../../../i18n";
import { formatCount } from "../../../utils/formatCount";

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

interface MediaGptResultsTableProps {
  results: MediaGptSearchResponse | null;
  loading: boolean;
  error: string | null;
  appliedParams: MediaGptSearchParams;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onClearFilters: () => void;
}

export function MediaGptResultsTable({
  results,
  loading,
  error,
  appliedParams,
  onPageChange,
  onPageSizeChange,
  onClearFilters
}: MediaGptResultsTableProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const { download, busy: exportingPdf } = useReportDownload(t("mediaGpt.errors.exportFailed"));
  const resetKey = JSON.stringify({
    search: appliedParams.search,
    mediaType: appliedParams.mediaType,
    evaluationType: appliedParams.evaluationType,
    outcome: appliedParams.outcome,
    approvalStatus: appliedParams.approvalStatus,
    fromDate: appliedParams.fromDate,
    toDate: appliedParams.toDate
  });
  const selection = useRowSelection<string | number>(resetKey);
  const queryKey = JSON.stringify({
    resetKey,
    page: appliedParams.page,
    pageSize: appliedParams.pageSize,
    sortBy: appliedParams.sortBy,
    sortDescending: appliedParams.sortDescending
  });
  const [detailLot, setDetailLot] = useState<MediaGptDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailError, setDetailError] = useState<{ id: number; lotNumber: string } | null>(null);
  const detailRequestRef = useRef(0);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Drop any in-flight detail request and clear stale errors when the query
  // (search, filters, page, pageSize, sort) changes or the table unmounts.
  useEffect(() => {
    setDetailError(null);
    return () => {
      detailRequestRef.current += 1;
    };
  }, [queryKey]);

  const closeDetail = () => {
    detailRequestRef.current += 1;
    setDetailOpen(false);
  };

  const items = results?.items ?? [];
  const totalCount = results?.totalCount ?? 0;
  const page = results?.page ?? appliedParams.page ?? 1;
  const pageSize = results?.pageSize ?? appliedParams.pageSize ?? 25;

  const handleViewDetail = async (id: number, lotNumber: string) => {
    const requestId = ++detailRequestRef.current;
    setDetailError(null);
    try {
      const detail = await MediaGptReportService.getById(id);
      if (requestId !== detailRequestRef.current) return;
      setDetailLot(detail);
      setDetailOpen(true);
    } catch {
      if (requestId !== detailRequestRef.current) return;
      setDetailError({ id, lotNumber });
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    setExportError(null);
    try {
      await MediaGptReportService.exportCsv(appliedParams);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t("mediaGpt.errors.exportFailed"));
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportPdf = () => download(signal => MediaGptReportService.exportPdf(
    { ...appliedParams, page, pageSize },
    selection.count > 0 ? items.filter(row => selection.isSelected(row.id)).map(row => row.id) : null,
    signal
  ));

  const toneSx = (tone: StatusTone) => ({ bgcolor: theme.custom.status[tone].bg, color: theme.custom.status[tone].text });

  const columns: RegisterColumn<MediaGptListItem>[] = [
    { key: "lotNumber", label: t("mediaGpt.table.columns.lotNumber"), render: (r) => (
      <Box sx={{ fontWeight: 700, color: theme.palette.primary.main }}>{r.lotNumber}</Box>
    ) },
    { key: "mediaType", label: t("mediaGpt.table.columns.mediaType"), render: (r) => <Box sx={{ fontWeight: 600 }}>{r.mediaType}</Box> },
    { key: "preparedAt", label: t("mediaGpt.table.columns.prepDate"), render: (r) => (r.preparedAt && !r.preparedAt.startsWith("0001") ? <Box component="span" sx={{ display: "inline-block", minWidth: 96 }}>{formatDateTimeWithTimeZone(r.preparedAt)}</Box> : "—") },
    { key: "expiryDate", label: t("mediaGpt.table.columns.expiryDate"), render: (r) => (r.expiryDate && !r.expiryDate.startsWith("0001") ? <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatLabCalendarDate(r.expiryDate)}</Box> : "—") },
    { key: "evaluationType", label: t("mediaGpt.table.columns.evaluation"), render: (r) => (
      <Chip
        size="small"
        label={r.evaluationType === "GrowthPromotion" ? "GPT" : r.evaluationType}
        sx={{ fontSize: 12, height: 20, bgcolor: theme.custom.status.purple.bg, color: theme.custom.status.purple.text, fontWeight: 700 }}
      />
    ) },
    { key: "evaluationOutcome", label: t("mediaGpt.table.columns.outcome"), render: (r) => {
      const isConform = r.evaluationOutcome === "Conform";
      const isNonConform = r.evaluationOutcome === "NonConform";
      return (
        <>
          <Chip
            size="small"
            label={r.evaluationOutcome || r.evaluationStatus}
            sx={{ fontSize: 12, height: 20, fontWeight: 700, ...toneSx(isConform ? "notDetected" : isNonConform ? "detected" : "pending") }}
          />
          {r.challengeCount > 0 && (
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12 }}>
              {t("mediaGpt.table.challengesCount", { conformed: r.conformedChallengeCount, total: r.challengeCount })}
            </Typography>
          )}
        </>
      );
    } },
    { key: "approvalStatus", label: t("mediaGpt.table.columns.approvalStatus"), render: (r) => (
      <>
        <StatusBadge status={r.approvalStatus} />
        {r.isReleasedForUse && (
          <Typography variant="caption" sx={{ display: "block", color: theme.custom.status.notDetected.text, fontWeight: 700, fontSize: 12 }}>
            {t("mediaGpt.table.released")}
          </Typography>
        )}
      </>
    ) },
    { key: "preparedByName", label: t("mediaGpt.table.columns.preparedBy"), render: (r) => <Box sx={{ fontSize: 12 }}>{r.preparedByName}</Box> },
    { key: "approvedByName", label: t("mediaGpt.table.columns.approvedBy"), render: (r) => (
      <Box sx={{ fontSize: 12 }}>
        {r.approvedByName || "—"}
        {r.approvedAt && (
          <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12 }}>
            {formatUtcDateTime(r.approvedAt)}
          </Typography>
        )}
      </Box>
    ) },
    { key: "id", label: t("mediaGpt.table.columns.actions"), align: "center", render: (r) => (
      <Box onClick={(e) => e.stopPropagation()}>
        <Tooltip title={t("mediaGpt.table.viewTooltip")}>
          <IconButton size="small" aria-label={`${t("mediaGpt.table.viewTooltip")}: ${r.lotNumber}`} onClick={() => void handleViewDetail(r.id, r.lotNumber)} color="primary">
            <VisibilityIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
    ) }
  ];

  return (
    <Paper sx={{ p: 2, minWidth: 0 }}>
      {/* Header Controls */}
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2, flexWrap: "wrap", gap: 1 }}>
        <Box>
          <SectionTitle flush>{t("mediaGpt.table.title")}</SectionTitle>
          {results && (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {t("mediaGpt.table.showing", {
                from: totalCount === 0 ? 0 : (page - 1) * pageSize + 1,
                to: Math.min(page * pageSize, totalCount),
                total: formatCount(totalCount)
              })}
            </Typography>
          )}
        </Box>

        <Stack direction="row" spacing={1} sx={{
          alignItems: "center"
        }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={exportingCsv ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon />}
            onClick={handleExportCsv}
            disabled={exportingCsv || totalCount === 0}
            sx={{ fontWeight: 600 }}
          >
            {t("mediaGpt.table.exportCsv")}
          </Button>
          <Button
            size="small"
            variant="contained"
            color="primary"
            startIcon={exportingPdf ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfIcon />}
            onClick={handleExportPdf}
            disabled={items.length === 0 || exportingPdf}
            sx={{ fontWeight: 600 }}
          >
            {selection.count > 0 ? t("mediaGpt.table.printPdfSelected", { count: selection.count }) : t("mediaGpt.table.printPdf")}
          </Button>
        </Stack>
      </Box>

      {exportError && (
        <Alert severity="error" onClose={() => setExportError(null)} sx={{ mb: 2 }}>
          {exportError}
        </Alert>
      )}

      {detailError && (
        <LoadErrorAlert
          sx={{ mb: 2 }}
          message={t("mediaGpt.errors.loadDetail", { lot: detailError.lotNumber })}
          onRetry={() => void handleViewDetail(detailError.id, detailError.lotNumber)}
        />
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Table */}
      {!error && (
        <RegisterTable
          scrollableRegionLabel={t("mediaGpt.table.title")}
          columns={columns}
          rows={items}
          getRowId={(r) => r.id}
          onRowClick={(r) => void handleViewDetail(r.id, r.lotNumber)}
          loading={loading}
          empty={{
            title: t("mediaGpt.table.emptyTitle"),
            action: (
              <Button size="small" variant="text" onClick={onClearFilters}>
                {t("mediaGpt.table.clearFilters")}
              </Button>
            )
          }}
          selection={selection}
          serverPaged={{
            totalCount,
            page: Math.max(0, page - 1),
            onPageChange: (nextZeroBasedPage) => onPageChange(nextZeroBasedPage + 1),
            pageSize,
            onPageSizeChange,
            pageSizeOptions: ROWS_PER_PAGE_OPTIONS
          }}
        />
      )}

      {/* Detail Dialog */}
      <MediaGptDetailDialog
        open={detailOpen}
        onClose={closeDetail}
        detail={detailLot}
      />
    </Paper>
  );
}
