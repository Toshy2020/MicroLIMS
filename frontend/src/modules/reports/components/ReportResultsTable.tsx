import { useReportDownload } from "../services/useReportDownload";
import { SectionTitle } from "../../../components/SectionTitle";
import { useMemo, useState } from "react";
import {
  Box, Paper, Typography, Checkbox, Tooltip, IconButton, Menu, MenuItem, Button, Alert, Link, Stack, CircularProgress, useTheme
} from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import ViewColumnIcon from "@mui/icons-material/ViewColumn";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import VisibilityIcon from "@mui/icons-material/Visibility";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import { StatusBadge, CategoryBadge } from "../../../components/StatusBadge";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { RecordDetailDialog } from "./RecordDetailDialog";
import { ReportingService } from "../services/ReportingService";
import { ResultRecordItem, ResultRecordSearchParams, ResultRecordSearchResponse, SampleCategory } from "../types/reportingTypes";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { useRowSelection } from "../../../components/lab/table/useRowSelection";
import { monospaceFontFamily } from "../../../theme/palette";
import { withUnit } from "../../../utils/reportedValue";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

type ColumnKey =
  | "dateTime" | "reference" | "subject" | "type" | "test" | "result" | "unit"
  | "resultLevel" | "status" | "approvedBy" | "approvalDate";

const COLUMN_LABELS: Record<ColumnKey, string> = {
  dateTime: "Date/Time",
  reference: "Sample/Reference",
  subject: "Item/Location",
  type: "Type",
  test: "Test",
  result: "Result",
  unit: "Unit",
  resultLevel: "Result Level",
  status: "Status",
  approvedBy: "Approved By",
  approvalDate: "Approval Date"
};
const ALL_COLUMNS = Object.keys(COLUMN_LABELS) as ColumnKey[];

interface ReportResultsTableProps {
  results: ResultRecordSearchResponse | null;
  loading: boolean;
  error: string | null;
  appliedParams: ResultRecordSearchParams;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onClearFilters: () => void;
  onAnalyzeTrend?: (testCode: string, subjectName: string, category: SampleCategory) => void;
}

export function ReportResultsTable({
  results,
  loading,
  error,
  appliedParams,
  onPageChange,
  onPageSizeChange,
  onClearFilters,
  onAnalyzeTrend
}: ReportResultsTableProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const { download, busy: downloading, activeKey } = useReportDownload(t("search.errors.exportFailed"));
  const [visibleColumns, setVisibleColumns] = useState<Record<ColumnKey, boolean>>(
    Object.fromEntries(ALL_COLUMNS.map((c) => [c, true])) as Record<ColumnKey, boolean>
  );
  const [columnsMenuAnchor, setColumnsMenuAnchor] = useState<HTMLElement | null>(null);
  const [rowMenu, setRowMenu] = useState<{ anchor: HTMLElement; row: ResultRecordItem } | null>(null);
  const [detailRecord, setDetailRecord] = useState<ResultRecordItem | null>(null);

  const resetKey = JSON.stringify({
    search: appliedParams.search,
    category: appliedParams.category,
    testCode: appliedParams.testCode,
    resultLevel: appliedParams.resultLevel,
    sampleStatus: appliedParams.sampleStatus,
    approvalStatus: appliedParams.approvalStatus,
    fromDate: appliedParams.fromDate,
    toDate: appliedParams.toDate,
    subjectName: appliedParams.subjectName,
    resultKind: appliedParams.resultKind
  });
  const selection = useRowSelection<string | number>(resetKey);

  const [exportConfirmOpen, setExportConfirmOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const items = useMemo(() => results?.items ?? [], [results]);
  const totalCount = results?.totalCount ?? 0;
  const page = results?.page ?? appliedParams.page ?? 1;
  const pageSize = results?.pageSize ?? appliedParams.pageSize ?? 25;

  const selectionCount = selection.count;
  const selectedRecords = useMemo(
    () => items.filter((r) => selection.selected.has(r.id)),
    [items, selection.selected]
  );

  const runExport = async () => {
    setExportConfirmOpen(false);
    setExporting(true);
    setExportError(null);
    try {
      await ReportingService.exportCsv(appliedParams);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t("search.errors.exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  const exportFilters = { ...appliedParams, page, pageSize };
  const handleExportCurrentPdf = () =>
    download(signal => ReportingService.exportPdf(exportFilters, null, "page", signal), "pagePdf");

  const handleExportSelectedCsv = () => selection.allMatching ? runExport()
    : download(signal => ReportingService.exportSelectedCsv(exportFilters, selectedRecords.map(row => row.id), signal), "selectedCsv");

  const handleExportSelectedPdf = () =>
    download(signal => ReportingService.exportPdf(exportFilters, selection.allMatching ? null : selectedRecords.map(row => row.id),
      selection.allMatching ? "all" : "selected", signal), "selectedPdf");

  // Related fields share a cell (at most 2 lines per row) so all data fits cleanly
  // at 1440 px while preserving individual visibility toggles for all 11 keys.
  const tableColumns: RegisterColumn<ResultRecordItem>[] = [];
  const showRef = visibleColumns.reference;
  const showDate = visibleColumns.dateTime;
  if (showRef || showDate) {
    tableColumns.push({
      key: showRef ? "referenceNumber" : "resultEnteredAt",
      label: showRef && showDate
        ? t("search.table.columns.sampleDate")
        : t(showRef ? "search.table.columns.reference" : "search.table.columns.dateTime"),
      render: (row) => (
        <Box>
          {showRef && (
            <Link
              component="button"
              type="button"
              onClick={() => setDetailRecord(row)}
              sx={{ fontSize: 13, fontWeight: 600, color: theme.palette.primary.main, fontFamily: monospaceFontFamily, whiteSpace: "nowrap", display: "block" }}
              underline="hover"
            >
              {row.referenceNumber}
            </Link>
          )}
          {showDate && (
            <Typography component="span" sx={{ fontSize: 12, color: showRef ? "text.secondary" : "text.primary", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", display: "block" }}>
              {formatUtcDateTime(row.resultEnteredAt)}
            </Typography>
          )}
        </Box>
      )
    });
  }
  if (visibleColumns.subject) {
    tableColumns.push({
      key: "subjectName",
      label: t("search.table.columns.subject"),
      render: (row) => (
        <>
          <Typography sx={{ fontSize: 13 }}>{row.subjectName}</Typography>
          {row.subjectDetail && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{row.subjectDetail}</Typography>}
        </>
      )
    });
  }
  const showType = visibleColumns.type;
  const showTest = visibleColumns.test;
  if (showType || showTest) {
    tableColumns.push({
      key: showTest ? "testCode" : "category",
      label: showType && showTest
        ? t("search.table.columns.typeTest")
        : t(showType ? "search.table.columns.type" : "search.table.columns.test"),
      render: (row) => (
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "nowrap" }}>
          {showType && <CategoryBadge category={row.category} />}
          {showTest && <Box component="span" sx={{ fontFamily: monospaceFontFamily, whiteSpace: "nowrap", fontSize: 12.5 }}>{row.testCode}</Box>}
        </Stack>
      )
    });
  }
  const showResult = visibleColumns.result;
  const showUnit = visibleColumns.unit;
  if (showResult || showUnit) {
    tableColumns.push({
      key: showResult ? "reportedValue" : "unit",
      label: showResult && showUnit
        ? t("search.table.columns.resultUnit")
        : t(showResult ? "search.table.columns.result" : "search.table.columns.unit"),
      render: (row) => (
        <Box sx={{ fontWeight: showResult ? 600 : undefined, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {showResult && showUnit ? withUnit(row.reportedValue, row.unit) : showResult ? row.reportedValue : (row.unit ?? "—")}
        </Box>
      )
    });
  }
  const showLevel = visibleColumns.resultLevel;
  const showStatus = visibleColumns.status;
  if (showLevel || showStatus) {
    tableColumns.push({
      key: showLevel ? "resultLevel" : "approvalStatus",
      label: showLevel && showStatus
        ? t("search.table.columns.levelStatus")
        : t(showLevel ? "search.table.columns.resultLevel" : "search.table.columns.status"),
      render: (row) => (
        <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
          {showLevel && (row.resultLevel === "NotApplicable" ? <Typography component="span" sx={{ fontSize: 12 }}>—</Typography> : <StatusBadge status={row.resultLevel} />)}
          {showStatus && <StatusBadge status={row.approvalStatus} />}
        </Stack>
      )
    });
  }
  const showApprovedBy = visibleColumns.approvedBy;
  const showApprovalDate = visibleColumns.approvalDate;
  if (showApprovedBy || showApprovalDate) {
    tableColumns.push({
      key: showApprovedBy ? "approvedByName" : "approvedAt",
      label: showApprovedBy && showApprovalDate
        ? t("search.table.columns.approvedByDate")
        : t(showApprovedBy ? "search.table.columns.approvedBy" : "search.table.columns.approvalDate"),
      render: (row) => (
        <Box>
          {showApprovedBy && <Typography component="span" sx={{ fontSize: 12.5, display: "block" }}>{row.approvedByName ?? "—"}</Typography>}
          {showApprovalDate && (
            <Typography component="span" sx={{ fontSize: 12, color: showApprovedBy ? "text.secondary" : "text.primary", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", display: "block" }}>
              {formatUtcDateTime(row.approvedAt)}
            </Typography>
          )}
        </Box>
      )
    });
  }
  tableColumns.push({
    key: "id",
    label: "",
    align: "center",
    render: (row) => (
      <IconButton aria-label={t("search.table.rowActionsAria", { reference: row.referenceNumber })} size="small" onClick={(e) => { e.stopPropagation(); setRowMenu({ anchor: e.currentTarget, row }); }}>
        <MoreVertIcon fontSize="small" />
      </IconButton>
    )
  });

  return (
    <Paper sx={{ p: 2.5, minWidth: 0 }}>
      {/* Top Title & Mode A Export Toolbar (When No Rows Selected) */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1, mb: 1.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
          <SectionTitle flush>{t("search.table.title")}</SectionTitle>
          {results && (
            <Typography component="span" sx={{ fontSize: 13, color: "text.secondary", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              {t("search.table.recordsFound", { count: totalCount })}
            </Typography>
          )}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <Button size="small" startIcon={<ViewColumnIcon />} onClick={(e) => setColumnsMenuAnchor(e.currentTarget)}>
            {t("search.table.columnsButton")}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={activeKey === "pagePdf" ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfIcon />}
            disabled={totalCount === 0 || downloading}
            onClick={handleExportCurrentPdf}
          >
            {t("search.table.exportPdf")}
          </Button>
          <Button
            size="small"
            variant="contained"
            startIcon={exporting ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon />}
            disabled={exporting || totalCount === 0}
            onClick={() => setExportConfirmOpen(true)}
          >
            {t("search.table.exportCsv")}
          </Button>
        </Box>
      </Box>

      <Menu anchorEl={columnsMenuAnchor} open={!!columnsMenuAnchor} onClose={() => setColumnsMenuAnchor(null)}>
        {ALL_COLUMNS.map((col) => (
          <MenuItem key={col} onClick={() => setVisibleColumns((v) => ({ ...v, [col]: !v[col] }))} dense>
            <Checkbox size="small" checked={visibleColumns[col]} />
            {t(`search.table.columns.${col}`)}
          </MenuItem>
        ))}
      </Menu>

      {exportError && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setExportError(null)}>{exportError}</Alert>}

      {/* Multi-Select Toolbar & Mode B Export Actions (When Rows Selected) */}
      {results && (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1.5, flexWrap: "wrap", gap: 1, bgcolor: selectionCount > 0 ? theme.custom.status.purple.bg : "transparent", p: selectionCount > 0 ? 1 : 0, borderRadius: 1 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
            <Tooltip describeChild title={t("search.table.selectAllTooltip")}>
              <Link component="button" type="button" onClick={() => selection.selectAllMatching(totalCount)} sx={{ fontSize: 13 }} underline="hover">
                {t("search.table.selectAllMatching", { count: totalCount })}
              </Link>
            </Tooltip>

            {selectionCount > 0 && (
              <Typography sx={{ fontSize: 13, color: "text.secondary", fontWeight: 600 }}>
                {selection.allMatching ? t("search.table.allSelected", { count: totalCount }) : t("search.table.someSelected", { count: selectionCount })}
                {" · "}
                <Link component="button" type="button" onClick={selection.clear} sx={{ fontSize: 13 }} underline="hover">
                  {t("search.table.clear")}
                </Link>
              </Typography>
            )}
          </Box>

          {selectionCount > 0 && (
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
              <Button
                size="small"
                variant="contained"
                startIcon={activeKey === "selectedPdf" ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfIcon />}
                disabled={downloading}
                onClick={handleExportSelectedPdf}
              >
                {t("search.table.exportSelectedPdf")}
              </Button>
              <Button
                size="small"
                variant="outlined"
                startIcon={activeKey === "selectedCsv" || (selection.allMatching && exporting) ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon />}
                disabled={downloading || exporting}
                onClick={handleExportSelectedCsv}
              >
                {t("search.table.exportSelectedCsv")}
              </Button>
              {onAnalyzeTrend && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<ShowChartIcon />}
                  onClick={() => {
                    const target = selectedRecords[0] ?? items[0];
                    if (target && onAnalyzeTrend) onAnalyzeTrend(target.testCode, target.subjectName, target.category);
                  }}
                >
                  {t("search.table.analyzeSelected")}
                </Button>
              )}
            </Stack>
          )}
        </Box>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      {!error && !loading && items.length === 0 && (
        <Box sx={{ textAlign: "center", py: 6 }}>
          <Typography sx={{ fontWeight: 600, mb: 0.5 }}>{t("search.table.noResultsTitle")}</Typography>
          <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 2 }}>
            {t("search.table.noResultsDescription")}
          </Typography>
          <Button variant="outlined" onClick={onClearFilters}>{t("search.table.clearFilters")}</Button>
        </Box>
      )}

      {!error && (loading || items.length > 0) && (
        <>
          <Box sx={{ opacity: loading ? 0.6 : 1 }}>
            <RegisterTable
              columns={tableColumns}
              scrollableRegionLabel={t("search.table.title")}
              rows={items}
              getRowId={(row) => row.id}
              loading={loading}
              empty={{
                title: t("search.table.noResultsTitle"),
                description: t("search.table.noResultsDescription"),
                action: <Button variant="outlined" onClick={onClearFilters}>{t("search.table.clearFilters")}</Button>
              }}
              selection={selection}
              isSelectable={(row) => row.approvalStatus === "Approved"}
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

          <Menu anchorEl={rowMenu?.anchor} open={!!rowMenu} onClose={() => setRowMenu(null)}>
            <MenuItem
              onClick={() => {
                if (rowMenu) setDetailRecord(rowMenu.row);
                setRowMenu(null);
              }}
            >
              <VisibilityIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} />
              {t("search.table.viewRecordDetails")}
            </MenuItem>
            {onAnalyzeTrend && (
              <MenuItem
                onClick={() => {
                  if (rowMenu && onAnalyzeTrend) onAnalyzeTrend(rowMenu.row.testCode, rowMenu.row.subjectName, rowMenu.row.category);
                  setRowMenu(null);
                }}
              >
                <ShowChartIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} />
                {t("search.table.analyzeTrend")}
              </MenuItem>
            )}
            <MenuItem
              onClick={() => {
                if (rowMenu) navigator.clipboard?.writeText(rowMenu.row.referenceNumber);
                setRowMenu(null);
              }}
            >
              <ContentCopyIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} />
              {t("search.table.copyReferenceNumber")}
            </MenuItem>
          </Menu>
        </>
      )}

      <ConfirmationDialog
        open={exportConfirmOpen}
        message={t("search.table.exportConfirm", { count: totalCount })}
        onConfirm={runExport}
        onCancel={() => setExportConfirmOpen(false)}
      />

      <RecordDetailDialog
        open={!!detailRecord}
        onClose={() => setDetailRecord(null)}
        record={detailRecord}
      />
    </Paper>
  );
}
