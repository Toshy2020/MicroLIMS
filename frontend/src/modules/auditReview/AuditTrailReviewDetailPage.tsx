import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  Alert, Box, Button, LinearProgress, Paper, Stack, Typography, useMediaQuery, useTheme
} from "@mui/material";
import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import VerifiedUserOutlinedIcon from "@mui/icons-material/VerifiedUserOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import axios from "axios";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState, LabPage, RegisterTable, type RegisterColumn } from "../../components/lab";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog, type SignatureDetails } from "../../components/SignatureDialog";
import { AuditHistoryDialog } from "../../components/AuditHistoryDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { StatusBadge } from "../../components/StatusBadge";
import { TableSkeleton } from "../../components/TableSkeleton";
import { AuditEventDrawer } from "../auditSearch/components/AuditEventDrawer";
import { CloseFindingDialog } from "./CloseFindingDialog";
import { useAuth } from "../../contexts/AuthContext";
import { APP_ROUTES, PERMISSIONS } from "../../routes/routes";
import {
  auditTrailReviewService,
  type AuditTrailReviewDto,
  type AuditTrailReviewFindingDto
} from "../../services/auditTrailReviewService";
import { monospaceFontFamily } from "../../theme/palette";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";
import type { AuditLogItem } from "../auditSearch/types/auditTypes";
import { RaiseDeviationButton } from "../quality/components/RaiseDeviationButton";
import { FindingDialog } from "./FindingDialog";
import { formatReviewScope } from "./formatAuditDate";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { i18n, useTranslation } from "../../i18n";

const tl = (key: string): string => i18n.t(key, { ns: "auditReview" });

// What the open signature window shows and sends: taken once, when it opens.
interface SigningSnapshot {
  reviewId: number;
  version: number;
  details: SignatureDetails;
}

interface EntriesPage {
  items: AuditLogItem[];
  totalCount: number;
  page: number;
  pageSize: number;
}

function focusPageHeading() {
  const heading = document.querySelector<HTMLElement>("h1");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap"
} as const;

const ENTRIES_PAGE_SIZE_OPTIONS = [25, 50, 100];
const MAX_COMMENT_LENGTH = 2000;

// Keyed by the review, so nothing typed, open or loaded carries over to another one.
export function AuditTrailReviewDetailPage() {
  const { id } = useParams();
  return <ReviewDetail key={id} />;
}

function ReviewDetail() {
  const { t } = useTranslation("auditReview");
  const { id } = useParams<{ id: string }>();
  const reviewId = Number(id);
  const theme = useTheme();
  const { permissions, userId } = useAuth();
  const canReview = permissions.includes(PERMISSIONS.AUDIT_REVIEW);
  // The server also requires Quality.Approve to raise a deviation from a finding; this only decides whether to offer it.
  const canRaiseDeviation = permissions.includes(PERMISSIONS.QUALITY_APPROVE);
  const navigate = useNavigate();

  const [review, setReview] = useState<AuditTrailReviewDto | null>(null);
  const [reviewLoading, setReviewLoading] = useState(true);
  const [reviewError, setReviewError] = useState<string | null>(null);
  useBreadcrumb(review?.title ?? (reviewError ? t("detail.unavailable") : null));

  // The request, and the page on screen: the old rows stay until the new ones arrive.
  const [entriesRequest, setEntriesRequest] = useState({ page: 1, pageSize: 25 });
  const [entriesData, setEntriesData] = useState<EntriesPage>({ items: [], totalCount: 0, page: 1, pageSize: 25 });
  const [entriesLoading, setEntriesLoading] = useState(true);
  const [entriesError, setEntriesError] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string>("");
  const [reloadReviewTick, setReloadReviewTick] = useState(0);
  const [reloadEntriesTick, setReloadEntriesTick] = useState(0);

  const [findingEntry, setFindingEntry] = useState<AuditLogItem | null>(null);
  const [closingFinding, setClosingFinding] = useState<AuditTrailReviewFindingDto | null>(null);
  // The entry stays while the panel closes, so focus can return to the button that opened it.
  const [panel, setPanel] = useState<{ entry: AuditLogItem | null; open: boolean }>({ entry: null, open: false });
  const [historyTarget, setHistoryTarget] = useState<{ entityName: string; entityId: string | number; recordName?: string | null } | null>(null);

  const [signing, setSigning] = useState<SigningSnapshot | null>(null);
  const [preparingSign, setPreparingSign] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const conflictReloadRef = useRef<HTMLButtonElement | null>(null);
  const focusHeadingRef = useRef(false);
  // Counts the page's own reloads, so an older signing re-read never replaces a newer answer.
  const reloadCountRef = useRef(0);
  const [signedMeanwhile, setSignedMeanwhile] = useState(false);
  // Turned on for one render to ask for the signature meaning again after a failure.
  const [meaningRetry, setMeaningRetry] = useState(false);
  const meaning = useSignatureMeaning(signing && !meaningRetry ? "AuditTrailReviewed" : null);
  useEffect(() => {
    if (meaningRetry) setMeaningRetry(false);
  }, [meaningRetry]);
  const [conclusion, setConclusion] = useState("");
  const [conflict, setConflict] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const narrowEntries = useMediaQuery(theme.breakpoints.down("lg"));

  const reloadReview = useCallback(() => setReloadReviewTick((n) => n + 1), []);
  const reloadEntries = useCallback(() => setReloadEntriesTick((n) => n + 1), []);

  useEffect(() => {
    if (!Number.isFinite(reviewId) || reviewId <= 0) {
      setReviewError(tl("detail.invalidId"));
      setReviewLoading(false);
      return;
    }

    const controller = new AbortController();
    reloadCountRef.current += 1;
    setReviewLoading(true);
    setReviewError(null);

    auditTrailReviewService
      .get(reviewId, controller.signal)
      .then((data) => {
        setReview(data);
      })
      .catch((err: unknown) => {
        if (axios.isCancel(err) || (err instanceof DOMException && err.name === "AbortError")) return;
        const msg = serverMessage(err) ?? getErrorMessage(err, tl("detail.loadError"));
        setReviewError(msg);
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewLoading(false);
      });

    return () => controller.abort();
  }, [reviewId, reloadReviewTick]);

  useEffect(() => {
    if (!Number.isFinite(reviewId) || reviewId <= 0) {
      setEntriesLoading(false);
      return;
    }

    const controller = new AbortController();
    setEntriesLoading(true);
    setEntriesError(null);

    auditTrailReviewService
      .getEntries(reviewId, entriesRequest.page, entriesRequest.pageSize, controller.signal)
      .then((res) => {
        setEntriesData({ items: res.items, totalCount: res.totalCount, ...entriesRequest });
      })
      .catch((err: unknown) => {
        if (axios.isCancel(err) || (err instanceof DOMException && err.name === "AbortError")) return;
        setEntriesError(serverMessage(err) ?? getErrorMessage(err, tl("detail.entriesError")));
      })
      .finally(() => {
        if (!controller.signal.aborted) setEntriesLoading(false);
      });

    return () => controller.abort();
  }, [reviewId, entriesRequest, reloadEntriesTick]);

  const findingsByAuditLogId = useMemo(() => {
    const map = new Map<number, AuditTrailReviewFindingDto>();
    for (const f of review?.findings ?? []) {
      map.set(f.auditLogId, f);
    }
    return map;
  }, [review]);

  const isSigned = review?.status === "Signed";
  const isStarter = review ? userId !== null && review.startedByUserId === userId : false;
  const canSign = Boolean(review && canReview && !isSigned && isStarter);

  const handleAddFinding = async (note: string) => {
    if (!review || !findingEntry) return;
    await auditTrailReviewService.addFinding(review.id, {
      auditLogId: findingEntry.id,
      note
    });
    toast.success(t("common.findingRecorded"));
    setStatusMessage(t("detail.findingStatus", { id: findingEntry.id }));
    setFindingEntry(null);
    reloadReview();
  };

  const handleCloseFinding = async (comment: string) => {
    if (!closingFinding) return;
    await auditTrailReviewService.closeFinding(closingFinding.id, { comment });
    toast.success(t("detail.findingClosed"));
    setStatusMessage(t("detail.findingClosedStatus", { id: closingFinding.id }));
    setClosingFinding(null);
    reloadReview();
  };

  // Findings do not change the version, so what the signer is shown is read again at this moment.
  const openSigning = async () => {
    if (!review || preparingSign) return;
    setPreparingSign(true);
    setSignError(null);
    const reloads = reloadCountRef.current;
    try {
      const fresh = await auditTrailReviewService.get(review.id);
      if (reloads !== reloadCountRef.current) return;
      setReview(fresh);
      if (fresh.status !== "Signed") showSigning(fresh);
      else setSignedMeanwhile(true);
    } catch (err: unknown) {
      setSignError(serverMessage(err) ?? getErrorMessage(err, t("detail.loadError")));
    } finally {
      setPreparingSign(false);
    }
  };

  const showSigning = (review: AuditTrailReviewDto) => {
    const open = review.findings.filter((f) => f.status === "Open");
    setSigning({
      reviewId: review.id,
      version: review.version,
      details: {
        facts: [
          { label: t("detail.signReviewFact"), value: `ATR-${review.id} · ${review.title}` },
          {
            label: t("common.scope"),
            value: formatReviewScope(review.scopeKind, review.scopeEntityName, review.scopeRecordId, t)
          },
          {
            label: t("detail.periodUtc"),
            value: `${formatUtcDateTime(review.periodFromUtc)} – ${formatUtcDateTime(review.periodToUtc)}`
          },
          {
            label: t("detail.entriesInScope"),
            value: t("detail.entriesWithCutoff", { entries: review.entryCount, cutoff: review.cutoffAuditLogId })
          },
          {
            label: t("common.findings"),
            value: t("detail.findingsSummary", { total: review.findings.length, open: open.length })
          }
        ],
        warning: open.length
          ? t("detail.openFindingsWarning", {
              count: open.length,
              list: open.map((f) => t("detail.openFindingItem", { id: f.id, entry: f.auditLogId })).join(", ")
            })
          : undefined
      }
    });
  };

  const handleSign = async (password: string) => {
    if (!signing) return;
    const trimmedConclusion = conclusion.trim();
    if (trimmedConclusion.length > MAX_COMMENT_LENGTH) {
      throw { response: { data: { message: t("detail.conclusionTooLong", { max: MAX_COMMENT_LENGTH }) } } };
    }
    let signed: AuditTrailReviewDto;
    try {
      signed = await auditTrailReviewService.sign(
        signing.reviewId,
        { password, conclusion: trimmedConclusion },
        signing.version
      );
    } catch (err: unknown) {
      if ((err as { response?: { status?: number } } | null)?.response?.status !== 409) throw err;
      // The window shows the old version: close it, keep the conclusion and offer a reload on the page.
      setConflict(serverMessage(err) ?? t("detail.conflict"));
      setSigning(null);
      return;
    }
    setReview(signed);
    setSigning(null);
    setConclusion("");
    toast.success(t("detail.signed"));
    setStatusMessage(t("detail.signed"));
  };

  // The Sign button is gone with the signature already made.
  useEffect(() => {
    if (signedMeanwhile) focusPageHeading();
  }, [signedMeanwhile]);

  useEffect(() => {
    if (conflict) conflictReloadRef.current?.focus();
  }, [conflict]);

  // Reload removes its own button: focus goes to the page heading once the review is back.
  useEffect(() => {
    if (!focusHeadingRef.current || reviewLoading) return;
    focusHeadingRef.current = false;
    focusPageHeading();
  }, [reviewLoading]);

  const reloadAfterConflict = () => {
    focusHeadingRef.current = true;
    setConflict(null);
    reloadReview();
    reloadEntries();
  };

  const handleExportPdf = async () => {
    if (!review) return;
    setExportingPdf(true);
    setExportError(null);
    try {
      await auditTrailReviewService.exportPdf(review.id);
    } catch (err: unknown) {
      setExportError(serverMessage(err) ?? getErrorMessage(err, t("detail.exportError")));
    } finally {
      setExportingPdf(false);
    }
  };

  const mono = { fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" };
  const canMark = canReview && !isSigned;
  const markButton = (entry: AuditLogItem) => (
    <Button
      size="small"
      variant="outlined"
      disabled={preparingSign || findingsByAuditLogId.has(entry.id)}
      sx={{ whiteSpace: "nowrap" }}
      aria-label={t("detail.markFindingAria", { id: entry.id })}
      onClick={() => setFindingEntry(entry)}
    >
      {t("detail.markFinding")}
    </Button>
  );
  const findingBadge = (entry: AuditLogItem) => {
    const existing = findingsByAuditLogId.get(entry.id);
    return existing ? <StatusBadge status={existing.status} /> : null;
  };

  const idColumn: RegisterColumn<AuditLogItem> = {
    key: "id",
    label: t("common.entryId"),
    numeric: true,
    nowrap: true,
    render: (row) => (
      <Button
        size="small"
        variant="text"
        sx={{ ...mono, minWidth: 24 }}
        aria-label={t("detail.openEntryAria", { id: row.id })}
        aria-haspopup="dialog"
        onClick={() => setPanel({ entry: row, open: true })}
      >
        #{row.id}
      </Button>
    )
  };
  const time = (row: AuditLogItem) => (
    <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
      {formatUtcDateTime(row.timestamp)}
    </Typography>
  );
  const who = (row: AuditLogItem) => (
    <Box>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{row.userName}</Typography>
      {row.userUsername && (
        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: monospaceFontFamily }}>
          {row.userUsername}
        </Typography>
      )}
    </Box>
  );
  const record = (row: AuditLogItem) => (
    <Box sx={{ overflowWrap: "anywhere" }}>
      <Typography variant="body2">{row.entityName}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: monospaceFontFamily }}>
        {row.entityId}
      </Typography>
    </Box>
  );
  const reasonColumn: RegisterColumn<AuditLogItem> = {
    key: "reason",
    label: t("detail.reason"),
    render: (row) => (
      <Typography variant="body2" sx={{ minWidth: 100, maxWidth: 320, overflowWrap: "anywhere" }}>
        {row.reason ?? "—"}
      </Typography>
    )
  };
  // Below the wide layout, related values share a cell so the finding and its action stay in view.
  const entryColumns: RegisterColumn<AuditLogItem>[] = narrowEntries
    ? [
        idColumn,
        { key: "timestamp", label: t("detail.whenWho"), render: (row) => <>{time(row)}{who(row)}</> },
        {
          key: "entityName",
          label: t("detail.recordActionReason"),
          render: (row) => (
            <>
              {record(row)}
              <Typography variant="body2">{row.action}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                {row.reason ?? "—"}
              </Typography>
            </>
          )
        },
        {
          key: "finding",
          label: t("detail.finding"),
          render: (row) => (
            <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
              {findingBadge(row) ?? (canMark ? null : "—")}
              {canMark && markButton(row)}
            </Stack>
          )
        }
      ]
    : [
        idColumn,
        { key: "timestamp", label: t("detail.timestamp"), render: time },
        { key: "userName", label: t("detail.user"), render: who },
        { key: "entityName", label: t("detail.record"), render: record },
        { key: "action", label: t("detail.action"), nowrap: true },
        reasonColumn,
        { key: "finding", label: t("detail.finding"), render: (row) => findingBadge(row) ?? "—" },
        ...(canMark
          ? [{ key: "actions", label: t("common.actions"), align: "right" as const, render: markButton }]
          : [])
      ];

  const userLabel = (name: string | null, id: number | null) => name ?? t("common.userNum", { id });
  const findingColumns: RegisterColumn<AuditTrailReviewFindingDto>[] = [
    {
      key: "auditLogId",
      label: t("common.entryId"),
      numeric: true,
      nowrap: true,
      render: (f) => <Box component="span" sx={mono}>#{f.auditLogId}</Box>
    },
    {
      key: "note",
      label: t("detail.note"),
      render: (f) => (
        <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{f.note}</Typography>
      )
    },
    {
      key: "recordedByName",
      label: t("detail.recordedBy"),
      render: (f) => (
        <Box sx={{ fontVariantNumeric: "tabular-nums" }}>
          <Typography variant="body2">{userLabel(f.recordedByName, f.recordedByUserId)}</Typography>
          <Typography variant="caption" color="text.secondary">{formatUtcDateTime(f.recordedAtUtc)}</Typography>
        </Box>
      )
    },
    { key: "status", label: t("common.status"), render: (f) => <StatusBadge status={f.status} /> },
    {
      key: "closedComment",
      label: t("detail.closure"),
      render: (f) =>
        f.status === "Closed" ? (
          <Box sx={{ fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
            <Typography variant="body2">{f.closedComment ?? "—"}</Typography>
            <Typography variant="caption" color="text.secondary">
              {userLabel(f.closedByName, f.closedByUserId)} · {formatUtcDateTime(f.closedAtUtc)}
            </Typography>
          </Box>
        ) : (
          "—"
        )
    },
    ...((canReview && !isSigned) || canRaiseDeviation
      ? [
          {
            key: "actions",
            label: t("common.actions"),
            align: "right" as const,
            render: (f: AuditTrailReviewFindingDto) => (
              <Stack direction="row" spacing={1} useFlexGap sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                {canRaiseDeviation && (
                  <RaiseDeviationButton
                    sourceKind="auditFinding"
                    sourceId={f.id}
                    sourceVersion={f.version}
                    initialTitle={t("detail.raiseDeviationTitle", { id: f.id })}
                    initialDescription={f.note}
                    ariaLabel={t("detail.raiseDeviationAria", { id: f.id })}
                    onRaised={(deviation) => navigate(APP_ROUTES.QUALITY_DETAIL(deviation.id))}
                  />
                )}
                {canReview && !isSigned && f.status === "Open" && (
                  <Button
                    size="small"
                    variant="outlined"
                    aria-label={t("detail.closeFindingAria", { id: f.id })}
                    disabled={preparingSign}
                    onClick={() => setClosingFinding(f)}
                  >
                    {t("detail.closeFinding")}
                  </Button>
                )}
              </Stack>
            )
          }
        ]
      : [])
  ];

  return (
    <LabPage
      title={review ? review.title : t("detail.title")}
      subtitle={
        review
          ? t("detail.startedBy", { name: review.startedByName ?? t("common.userNum", { id: review.startedByUserId }), time: formatUtcDateTime(review.startedAtUtc) })
          : undefined
      }
      actions={
        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
          <Button
            component={RouterLink}
            to="/audit-trail-reviews"
            variant="outlined"
            startIcon={<ArrowBackOutlinedIcon />}
          >
            {t("detail.allReviews")}
          </Button>
          {review && (
            <Button
              variant="outlined"
              startIcon={<HistoryOutlinedIcon />}
              onClick={() => setHistoryTarget({ entityName: "AuditTrailReview", entityId: review.id, recordName: review.title })}
            >
              {t("detail.history")}
            </Button>
          )}
          {review && (
            <Button
              variant="outlined"
              startIcon={<PictureAsPdfOutlinedIcon />}
              disabled={exportingPdf}
              onClick={() => void handleExportPdf()}
            >
              {exportingPdf ? t("detail.exporting") : t("detail.exportPdf")}
            </Button>
          )}
          {canSign && (
            <Button
              variant="contained"
              startIcon={<VerifiedUserOutlinedIcon />}
              onClick={() => void openSigning()}
              disabled={reviewLoading || conflict !== null || reviewError !== null}
              aria-busy={preparingSign || undefined}
              aria-disabled={preparingSign || undefined}
            >
              {t("detail.signReview")}
            </Button>
          )}
        </Stack>
      }
    >
      <Box role="status" aria-live="polite" sx={visuallyHidden}>
        {statusMessage}
      </Box>

      {conflict && (
        <Alert severity="error" action={<Button ref={conflictReloadRef} color="inherit" size="small" onClick={reloadAfterConflict}>{t("detail.reload")}</Button>}>
          {conflict}
        </Alert>
      )}
      {signedMeanwhile && <Alert severity="info" role="status">{t("detail.signedMeanwhile")}</Alert>}
      {signError && <Alert severity="error" onClose={() => setSignError(null)}>{signError}</Alert>}
      {exportError && <Alert severity="error" onClose={() => setExportError(null)}>{exportError}</Alert>}
      {reviewError && <LoadErrorAlert message={reviewError} onRetry={reloadReview} />}
      {reviewLoading && !review && <TableSkeleton rows={4} cols={4} />}

      {review && (
        <>
          <Paper
            variant="outlined"
            sx={{ p: 2, borderRadius: 2 }}
          >
            <Stack
              direction={{ xs: "column", md: "row" }}
              spacing={2}
              sx={{ justifyContent: "space-between", alignItems: { md: "center" }, mb: 1.5 }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <StatusBadge status={review.status} />
                {review.outcome && <StatusBadge status={review.outcome} />}
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" }}
                >
                  ATR-{review.id} · v{review.version}
                </Typography>
              </Stack>
            </Stack>

            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)", lg: "repeat(5, 1fr)" },
                gap: 2
              }}
            >
              <Box>
                <Typography variant="caption" color="text.secondary">{t("common.scope")}</Typography>
                <Typography
                  variant="body2"
                  sx={{
                    fontWeight: 600,
                    fontFamily: review.scopeKind === "All" ? undefined : monospaceFontFamily
                  }}
                >
                  {formatReviewScope(review.scopeKind, review.scopeEntityName, review.scopeRecordId, t)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("common.period")}</Typography>
                <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatUtcDateTime(review.periodFromUtc)} – {formatUtcDateTime(review.periodToUtc)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("detail.cutoffId")}</Typography>
                <Typography
                  variant="body2"
                  sx={{ fontWeight: 600, fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" }}
                >
                  #{review.cutoffAuditLogId}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("common.findings")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {t("detail.findingsSummary", {
                    total: review.findings.length,
                    open: review.findings.filter((f) => f.status === "Open").length
                  })}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("detail.entriesInScope")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {review.entryCount}
                </Typography>
              </Box>
            </Box>

            {review.newerEntriesCount > 0 && (
              <Alert
                severity="info"
                role="status"
                sx={{
                  mt: 2,
                  bgcolor: theme.custom.status.info.bg,
                  color: theme.custom.status.info.text,
                  border: `1px solid ${theme.custom.status.info.border}`
                }}
              >
                {t("detail.newerEntries", { n: review.newerEntriesCount })}
              </Alert>
            )}

            {canReview && !isSigned && !isStarter && (
              <Alert severity="info" sx={{ mt: 2 }}>
                {t("detail.onlyStarter", { name: review.startedByName ?? t("common.userNum", { id: review.startedByUserId }) })}
              </Alert>
            )}
          </Paper>

          {isSigned && (
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                borderRadius: 2,
                bgcolor: theme.custom.status.notDetected.bg,
                borderColor: theme.custom.status.notDetected.border
              }}
            >
              <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, mb: 1 }}>
                {t("detail.eSignature")}
              </Typography>
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" },
                  gap: 2,
                  mb: 1.5
                }}
              >
                <Box>
                  <Typography variant="caption" color="text.secondary">{t("detail.signedBy")}</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {review.signerFullName ?? "—"}
                    {review.signerUsername ? ` (${review.signerUsername})` : ""}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">{t("detail.signedAt")}</Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
                    {formatUtcDateTime(review.signedAtUtc)}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">{t("detail.meaning")}</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {review.signatureMeaningText ?? "—"}
                  </Typography>
                </Box>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("common.conclusion")}</Typography>
                <Typography variant="body2">{review.conclusion ?? "—"}</Typography>
              </Box>
            </Paper>
          )}

          <Box>
            <SectionTitle>{t("detail.entriesHeading")}</SectionTitle>
            {entriesError && <LoadErrorAlert message={entriesError} onRetry={reloadEntries} sx={{ mb: 1.5 }} />}
            <Box aria-busy={entriesLoading || undefined}>
              {entriesLoading && entriesData.items.length > 0 && <LinearProgress aria-hidden />}
              <RegisterTable
                columns={entryColumns}
                rows={entriesData.items}
                getRowId={(r) => r.id}
                label={t("detail.entriesHeading")}
                loading={entriesLoading && entriesData.items.length === 0}
                serverPaged={{
                  totalCount: entriesData.totalCount,
                  page: entriesData.page - 1,
                  pageSize: entriesData.pageSize,
                  pageSizeOptions: ENTRIES_PAGE_SIZE_OPTIONS,
                  // The footer describes the rows on screen; a step is taken from the latest request.
                  onPageChange: (next) => {
                    const base = entriesLoading ? entriesRequest : entriesData;
                    const step = next - (entriesData.page - 1);
                    const last = Math.max(1, Math.ceil(entriesData.totalCount / base.pageSize));
                    setEntriesRequest({ page: Math.min(last, Math.max(1, base.page + step)), pageSize: base.pageSize });
                  },
                  onPageSizeChange: (pageSize) => setEntriesRequest({ page: 1, pageSize })
                }}
                empty={{
                  title: t("detail.noEntriesTitle"),
                  description: t("detail.noEntriesDescription")
                }}
              />
            </Box>
          </Box>

          <Box>
            <SectionTitle>{t("common.findings")}</SectionTitle>
            {review.findings.length === 0 ? (
              <Paper variant="outlined" sx={{ borderRadius: 2 }}>
                <EmptyState
                  title={t("detail.noFindingsTitle")}
                  description={isSigned ? t("detail.noFindingsSigned") : t("detail.noFindingsYet")}
                />
              </Paper>
            ) : (
              <RegisterTable
                columns={findingColumns}
                rows={review.findings}
                getRowId={(f) => f.id}
                label={t("detail.findingsTable")}
                empty={{ title: t("detail.noFindingsTitle") }}
              />
            )}
          </Box>
        </>
      )}

      <AuditEventDrawer
        labelled
        open={panel.open}
        event={panel.entry}
        onClose={() => setPanel((p) => ({ ...p, open: false }))}
        onViewRecordHistory={(entityName, entityId, recordName) => setHistoryTarget({ entityName, entityId, recordName })}
        actions={
          panel.entry && canMark ? (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              {findingBadge(panel.entry)}
              {markButton(panel.entry)}
            </Stack>
          ) : undefined
        }
      />

      {historyTarget && (
        <AuditHistoryDialog
          open
          entityName={historyTarget.entityName}
          entityId={historyTarget.entityId}
          recordName={historyTarget.recordName}
          note={historyTarget.entityName === "AuditTrailReview" ? t("detail.historyNote") : undefined}
          onClose={() => setHistoryTarget(null)}
        />
      )}

      <FindingDialog
        open={Boolean(findingEntry)}
        entry={findingEntry}
        onClose={() => setFindingEntry(null)}
        onSubmit={handleAddFinding}
      />

      {review && closingFinding && (
        <CloseFindingDialog
          review={review}
          finding={closingFinding}
          onClose={() => setClosingFinding(null)}
          onSubmit={handleCloseFinding}
        />
      )}

      <SignatureDialog
        open={signing !== null}
        meaningStatement={meaning.text ?? ""}
        meaningStatus={{ loading: meaning.loading || meaningRetry, onRetry: () => setMeaningRetry(true) }}
        details={signing?.details}
        stepName={t("detail.signStepName")}
        confirmLabel={t("detail.signReview")}
        showComment
        commentLabel={t("common.conclusion")}
        commentRequired
        comment={conclusion}
        onCommentChange={setConclusion}
        onCancel={() => setSigning(null)}
        onConfirm={handleSign}
      />
    </LabPage>
  );
}
