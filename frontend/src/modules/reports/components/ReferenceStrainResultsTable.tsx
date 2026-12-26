import { useReportDownload } from "../services/useReportDownload";
import { formatDateTimeWithTimeZone, formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { StatusBadge } from "../../../components/StatusBadge";
import { monospaceFontFamily } from "../../../theme/palette";
import { SectionTitle } from "../../../components/SectionTitle";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useEffect, useRef, useState } from "react";
import {
  Box, Paper, Typography, IconButton, Tooltip, Button, Alert, Stack, CircularProgress, useTheme
} from "@mui/material";
import VisibilityIcon from "@mui/icons-material/Visibility";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import { ReferenceStrainDetail, ReferenceStrainListItem, ReferenceStrainSearchParams, ReferenceStrainSearchResponse } from "../types/referenceStrainTypes";
import { ReferenceStrainReportService } from "../services/ReferenceStrainReportService";
import { ReferenceStrainDetailDialog } from "./ReferenceStrainDetailDialog";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { useRowSelection } from "../../../components/lab/table/useRowSelection";
import { useTranslation } from "../../../i18n";
import { formatCount } from "../../../utils/formatCount";

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

interface ReferenceStrainResultsTableProps {
  results: ReferenceStrainSearchResponse | null;
  loading: boolean;
  error: string | null;
  appliedParams: ReferenceStrainSearchParams;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onClearFilters: () => void;
}

export function ReferenceStrainResultsTable({
  results,
  loading,
  error,
  appliedParams,
  onPageChange,
  onPageSizeChange,
  onClearFilters
}: ReferenceStrainResultsTableProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const { download, busy: exportingPdf } = useReportDownload(t("referenceStrain.errors.exportFailed"));
  const resetKey = JSON.stringify({
    search: appliedParams.search,
    organismId: appliedParams.organismId,
    approvalStatus: appliedParams.approvalStatus,
    isDestroyed: appliedParams.isDestroyed,
    receiptFromDate: appliedParams.receiptFromDate,
    receiptToDate: appliedParams.receiptToDate,
    usageFromDate: appliedParams.usageFromDate,
    usageToDate: appliedParams.usageToDate
  });
  const selection = useRowSelection<string | number>(resetKey);
  const queryKey = JSON.stringify({
    resetKey,
    page: appliedParams.page,
    pageSize: appliedParams.pageSize,
    sortBy: appliedParams.sortBy,
    sortDescending: appliedParams.sortDescending
  });
  const [detailBatch, setDetailBatch] = useState<ReferenceStrainDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailError, setDetailError] = useState<{ id: number; cryovialCode: string } | null>(null);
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

  const handleViewDetail = async (id: number, cryovialCode: string) => {
    const requestId = ++detailRequestRef.current;
    setDetailError(null);
    try {
      const detail = await ReferenceStrainReportService.getById(id);
      if (requestId !== detailRequestRef.current) return;
      setDetailBatch(detail);
      setDetailOpen(true);
    } catch {
      if (requestId !== detailRequestRef.current) return;
      setDetailError({ id, cryovialCode });
    }
  };

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    setExportError(null);
    try {
      await ReferenceStrainReportService.exportCsv(appliedParams);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t("referenceStrain.errors.exportFailed"));
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportPdf = () => download(signal => ReferenceStrainReportService.exportPdf(
    { ...appliedParams, page, pageSize },
    selection.count > 0 ? items.filter(row => selection.isSelected(row.id)).map(row => row.id) : null,
    signal
  ));

  const columns: RegisterColumn<ReferenceStrainListItem>[] = [
    { key: "strainName", label: t("referenceStrain.table.columns.strainAtcc"), render: (r) => (
      <Box>
        <Typography sx={{ fontWeight: 700, fontSize: 12, lineHeight: 1.3, color: theme.palette.primary.main }}>
          {r.strainName}
          {r.strainCode && <Box component="span" sx={{ fontWeight: 400, color: "text.secondary", fontFamily: monospaceFontFamily }}>{` · ${r.strainCode}`}</Box>}
        </Typography>
        {(r.atccNumber || r.cultureCollection) && (
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", lineHeight: 1.3, whiteSpace: "nowrap" }}>
            {[
              r.atccNumber ? `ATCC ${r.atccNumber}` : null,
              r.cultureCollection ? `${r.cultureCollection}${r.strainNumber ? ` ${r.strainNumber}` : ""}` : null
            ].filter(Boolean).join(" · ")}
          </Typography>
        )}
      </Box>
    ) },
    { key: "cryovialCode", label: t("referenceStrain.table.columns.cryovialBatch"), render: (r) => (
      <Box>
        <Box sx={{ fontWeight: 700, fontSize: 12, lineHeight: 1.3, fontFamily: monospaceFontFamily, whiteSpace: "nowrap" }}>{r.cryovialCode}</Box>
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12, lineHeight: 1.3 }}>
          {r.manufacturerName || "—"}
          {r.sourceMaterialBatchNumber ? ` · ${t("referenceStrain.table.batchPrefix", { batch: r.sourceMaterialBatchNumber })}` : ""}
        </Typography>
      </Box>
    ) },
    { key: "preparedAt", label: t("referenceStrain.table.columns.prepExpiry"), render: (r) => (
      <Box>
        <Box component="span" sx={{ display: "block", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", fontSize: 12, lineHeight: 1.3 }}>
          {r.preparedAt && !r.preparedAt.startsWith("0001") ? formatDateTimeWithTimeZone(r.preparedAt) : "—"}
        </Box>
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12, lineHeight: 1.3, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {t("referenceStrain.table.expPrefix")}
          <Box component="span" sx={{ whiteSpace: "nowrap" }}>{r.expiryDate && !r.expiryDate.startsWith("0001") ? formatLabCalendarDate(r.expiryDate) : "—"}</Box>
          {" · "}
          {t("referenceStrain.table.recPrefix")}
          <Box component="span" sx={{ whiteSpace: "nowrap" }}>{r.receiptDate && !r.receiptDate.startsWith("0001") ? formatLabCalendarDate(r.receiptDate) : "—"}</Box>
        </Typography>
      </Box>
    ) },
    { key: "vialsRemaining", label: t("referenceStrain.table.columns.vialsStorage"), render: (r) => (
      <Box>
        <Typography component="span" sx={{ fontSize: 12, lineHeight: 1.3, fontWeight: 600, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", display: "block" }}>
          {r.vialsRemaining} / {r.numberOfVialsPrepared}
        </Typography>
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12, lineHeight: 1.3 }}>
          {r.storageCondition || "—"}
        </Typography>
      </Box>
    ) },
    { key: "approvalStatus", label: t("referenceStrain.table.columns.statusGpt"), render: (r) => (
      <Box>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", flexWrap: "nowrap" }}>
          <StatusBadge status={r.approvalStatus} />
          {r.isDestroyed && (
            <Typography variant="caption" sx={{ color: theme.custom.status.detected.text, fontWeight: 700, fontSize: 12, lineHeight: 1.3, whiteSpace: "nowrap" }}>
              {t("referenceStrain.table.destroyed")}
            </Typography>
          )}
        </Stack>
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12, lineHeight: 1.3, fontVariantNumeric: "tabular-nums" }}>
          {t("referenceStrain.table.gptChip", { count: r.directUsageCount })}
        </Typography>
      </Box>
    ) },
    { key: "approvedByName", label: t("referenceStrain.table.columns.preparedApproved"), render: (r) => (
      <Box sx={{ fontSize: 12, lineHeight: 1.3 }}>
        <Box component="span" sx={{ display: "block" }}>{r.preparedByName}</Box>
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12, lineHeight: 1.3, whiteSpace: "nowrap" }}>
          {r.approvedByName || "—"}
          {r.approvedAt && (
            <>
              {" · "}
              <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatUtcDateTime(r.approvedAt)}</Box>
            </>
          )}
        </Typography>
      </Box>
    ) },
    { key: "id", label: t("referenceStrain.table.columns.actions"), align: "center", render: (r) => (
      <Box onClick={(e) => e.stopPropagation()}>
        <Tooltip title={t("referenceStrain.table.viewTooltip")}>
          <IconButton size="small" aria-label={`${t("referenceStrain.table.viewTooltip")}: ${r.cryovialCode}`} onClick={() => void handleViewDetail(r.id, r.cryovialCode)} color="primary">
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
          <SectionTitle flush>{t("referenceStrain.table.title")}</SectionTitle>
          {results && (
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {t("referenceStrain.table.showing", {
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
            {t("referenceStrain.table.exportCsv")}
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
            {selection.count > 0 ? t("referenceStrain.table.printPdfSelected", { count: selection.count }) : t("referenceStrain.table.printPdf")}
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
          message={t("referenceStrain.errors.loadDetail", { code: detailError.cryovialCode })}
          onRetry={() => void handleViewDetail(detailError.id, detailError.cryovialCode)}
        />
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Table */}
      {!error && (
        <Box
          sx={{
            "& .MuiTableCell-root:not(.MuiTableCell-paddingCheckbox)": { px: 0.75 },
            "& .MuiTableCell-head": { whiteSpace: "normal", lineHeight: 1.25, verticalAlign: "bottom" },
            "& .MuiTableCell-body": { py: 0.5, lineHeight: 1.3 },
            "& .MuiTableCell-body .MuiTypography-root": { lineHeight: 1.3 }
          }}
        >
          <RegisterTable
            scrollableRegionLabel={t("referenceStrain.table.title")}
            columns={columns}
            rows={items}
            getRowId={(r) => r.id}
            onRowClick={(r) => void handleViewDetail(r.id, r.cryovialCode)}
            loading={loading}
            empty={{
              title: t("referenceStrain.table.emptyTitle"),
              action: (
                <Button size="small" variant="text" onClick={onClearFilters}>
                  {t("referenceStrain.table.clearFilters")}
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
        </Box>
      )}

      {/* Detail Dialog */}
      <ReferenceStrainDetailDialog
        open={detailOpen}
        onClose={closeDetail}
        detail={detailBatch}
      />
    </Paper>
  );
}
