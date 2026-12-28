import { useCallback, useEffect, useState } from "react";
import { Box, Button, Link as MuiLink, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import axios from "axios";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { LabPage, RegisterTable, type RegisterColumn } from "../../components/lab";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { StatusBadge } from "../../components/StatusBadge";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import {
  auditTrailReviewService,
  type AuditTrailReviewListItemDto,
  type StartAuditTrailReviewRequest
} from "../../services/auditTrailReviewService";
import { monospaceFontFamily } from "../../theme/palette";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";
import { formatReviewScope } from "./formatAuditDate";
import { StartReviewDialog } from "./StartReviewDialog";
import { i18n, useTranslation } from "../../i18n";

const tl = (key: string): string => i18n.t(key, { ns: "auditReview" });


const PAGE_SIZE = 25;

export function AuditTrailReviewsPage() {
  const { t } = useTranslation("auditReview");
  const navigate = useNavigate();
  const narrow = useMediaQuery(useTheme().breakpoints.down("lg"));
  const { permissions } = useAuth();
  const canReview = permissions.includes(PERMISSIONS.AUDIT_REVIEW);

  const [reviews, setReviews] = useState<AuditTrailReviewListItemDto[]>([]);
  const [page, setPage] = useState(1);
  // The page whose rows are on screen: it stays while the next one loads.
  const [shownPage, setShownPage] = useState(1);
  // Set when the page after this one turned out to be empty (the list has no total from the server).
  const [lastPage, setLastPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [startOpen, setStartOpen] = useState(false);

  const reload = useCallback(() => {
    setLastPage(null);
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    auditTrailReviewService
      .list(page, PAGE_SIZE, controller.signal)
      .then((data) => {
        if (data.length === 0 && page > 1) {
          setLastPage(page - 1);
          setPage(page - 1);
          return;
        }
        setReviews(data);
        setShownPage(page);
      })
      .catch((err: unknown) => {
        if (axios.isCancel(err) || (err instanceof DOMException && err.name === "AbortError")) return;
        const msg = serverMessage(err) ?? getErrorMessage(err, tl("list.loadError"));
        setLoadError(msg);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [page, reloadTick]);

  // Also retries the same page after it failed to load.
  const goTo = (next: number) => {
    setPage(next);
    setReloadTick((n) => n + 1);
  };

  const handleStart = async (request: StartAuditTrailReviewRequest) => {
    const created = await auditTrailReviewService.start(request);
    toast.success(t("list.started"));
    setStartOpen(false);
    navigate(`/audit-trail-reviews/${created.id}`);
  };

  const columns: RegisterColumn<AuditTrailReviewListItemDto>[] = [
    {
      key: "title",
      label: t("list.title_col"),
      width: "24%",
      render: (row) => (
        <Box sx={{ minWidth: 150, overflowWrap: "break-word" }}>
          {/* The row is the one tab stop for this review; the link stays for the pointer and for screen readers. */}
          <MuiLink
            component={RouterLink}
            to={`/audit-trail-reviews/${row.id}`}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            underline="hover"
            sx={{ fontWeight: 600, display: "block" }}
          >
            {row.title}
          </MuiLink>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" }}
          >
            {t("list.cutoff", { id: row.id, cutoff: row.cutoffAuditLogId })}
          </Typography>
        </Box>
      )
    },
    {
      key: "scopeKind",
      label: t("common.scope"),
      render: (row) => (
        // Words are never cut in the middle.
        <Typography variant="body2" sx={{ minWidth: { lg: 140 }, overflowWrap: "break-word" }}>
          {formatReviewScope(row.scopeKind, row.scopeEntityName, row.scopeRecordId, t)}
        </Typography>
      )
    },
    {
      key: "periodFromUtc",
      label: t("common.period"),
      render: (row) => (
        <Box sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
          <Typography variant="caption" sx={{ display: "block" }}>{formatUtcDateTime(row.periodFromUtc)}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
            {t("list.periodTo", { time: formatUtcDateTime(row.periodToUtc) })}
          </Typography>
        </Box>
      )
    },
    {
      key: "entryCount",
      label: t("list.entries"),
      numeric: true,
      render: (row) => (
        <Box sx={{ fontVariantNumeric: "tabular-nums" }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {row.entryCount}
          </Typography>
          {row.newerEntriesCount > 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", whiteSpace: "nowrap" }}>
              {t("list.newer", { n: row.newerEntriesCount })}
            </Typography>
          )}
        </Box>
      )
    },
    {
      key: "findingCount",
      label: t("common.findings"),
      numeric: true,
      render: (row) => (
        <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
          {t("list.findingsOpen", { n: row.findingCount, open: row.openFindingCount })}
        </Typography>
      )
    },
    {
      key: "status",
      label: t("common.status"),
      render: (row) => (
        <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
          <StatusBadge status={row.status} />
          {row.outcome && <StatusBadge status={row.outcome} />}
        </Stack>
      )
    },
    {
      key: "startedAtUtc",
      label: t("list.startedSigned"),
      render: (row) => (
        <Box sx={{ fontVariantNumeric: "tabular-nums" }}>
          <Typography variant="body2">
            {row.status === "Signed"
              ? (row.signerFullName ?? t("list.signerFallback"))
              : (row.startedByName ?? t("common.userNum", { id: row.startedByUserId }))}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", whiteSpace: "nowrap" }}>
            {formatUtcDateTime(row.status === "Signed" ? row.signedAtUtc : row.startedAtUtc)}
          </Typography>
        </Box>
      )
    }
  ];

  // Below the wide layout related values share a column, so nothing is cut off and nothing scrolls sideways.
  const column = (key: string) => columns.find((c) => c.key === key);
  const stacked = (key: string, label: string, first: string, second: string): RegisterColumn<AuditTrailReviewListItemDto> => ({
    key,
    label,
    render: (row) => (
      <Stack spacing={0.5}>
        {column(first)?.render?.(row)}
        {column(second)?.render?.(row)}
      </Stack>
    )
  });
  const status = column("status");
  const shownColumns: RegisterColumn<AuditTrailReviewListItemDto>[] = narrow && status
    ? [
        stacked("title", t("list.titleScope"), "title", "scopeKind"),
        stacked("periodFromUtc", t("list.periodActivity"), "periodFromUtc", "startedAtUtc"),
        stacked("entryCount", t("list.entriesFindings"), "entryCount", "findingCount"),
        status
      ]
    : columns;

  const hasServerPagination = shownPage > 1 || reviews.length === PAGE_SIZE;
  const atEnd = reviews.length < PAGE_SIZE || shownPage === lastPage;

  return (
    <LabPage
      title={t("list.title")}
      subtitle={t("list.subtitle")}
      actions={
        canReview ? (
          <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setStartOpen(true)}>
            {t("list.startReview")}
          </Button>
        ) : undefined
      }
    >
      {loadError && (
        <LoadErrorAlert message={loadError} onRetry={reload} />
      )}

      {/* Tighter cells: seven columns have to fit the content area without sideways scrolling. */}
      <Box sx={{ "& th, & td": { px: 1 } }}>
      <RegisterTable
        columns={shownColumns}
        rows={reviews}
        getRowId={(r) => r.id}
        loading={loading && reviews.length === 0}
        pageSize={PAGE_SIZE}
        onRowClick={(r) => navigate(`/audit-trail-reviews/${r.id}`)}
        empty={{
          title: t("list.emptyTitle"),
          description: canReview
            ? t("list.emptyReviewer")
            : t("list.emptyViewer"),
          action: canReview ? (
            <Button variant="contained" onClick={() => setStartOpen(true)}>
              {t("list.startReview")}
            </Button>
          ) : undefined
        }}
      />
      </Box>

      {lastPage !== null && shownPage === lastPage && (
        <Typography variant="body2" role="status" color="text.secondary" sx={{ textAlign: "right" }}>
          {t("list.noMore")}
        </Typography>
      )}

      {hasServerPagination && (
        <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end", alignItems: "center" }}>
          <Button size="small" variant="outlined" disabled={shownPage <= 1} onClick={() => goTo(Math.max(1, shownPage - 1))}>
            {t("list.previousPage")}
          </Button>
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
            {t("list.page", { n: shownPage })}
          </Typography>
          <Button size="small" variant="outlined" disabled={atEnd} onClick={() => goTo(shownPage + 1)}>
            {t("list.nextPage")}
          </Button>
        </Stack>
      )}

      {canReview && (
        <StartReviewDialog
          open={startOpen}
          onClose={() => setStartOpen(false)}
          onSubmit={handleStart}
        />
      )}
    </LabPage>
  );
}
