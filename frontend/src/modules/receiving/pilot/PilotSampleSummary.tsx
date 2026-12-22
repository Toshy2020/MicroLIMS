import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  Typography,
  useTheme
} from "@mui/material";
import HistoryIcon from "@mui/icons-material/History";
import VerifiedUserOutlinedIcon from "@mui/icons-material/VerifiedUserOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import VisibilityOffOutlinedIcon from "@mui/icons-material/VisibilityOffOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import HelpOutlineIcon from "@mui/icons-material/HelpOutlineOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { Trans } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { DialogBodySkeleton } from "../../../components/DialogBodySkeleton";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { Ltr } from "../../../components/Ltr";
import { RecordChangedBanner } from "../../../components/RecordChangedBanner";
import { SectionTitle } from "../../../components/SectionTitle";
import { getTable } from "../../../components/lab/table/tableRegistry";
import { encodeState } from "../../../components/lab/table/tableUrlCodec";
import { useActionAvailability, type ActionAvailability } from "../../../hooks/useActionAvailability";
import { useTranslation } from "../../../i18n";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { useBenchMode } from "../../../theme/BenchModeContext";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage } from "../../../utils/errorMessage";
import { formatRoleName } from "../../../utils/userDisplay";
import { workflowEventLabel } from "../../../utils/workflowEventLabel";
import { SampleSummaryService } from "../../testingWorkspace/services/SampleSummaryService";
import { SampleIdentityCard, SamplePreparationCard } from "../../testingWorkspace/sampleSummary/SummaryCards";
import { TestResultsSection } from "../../testingWorkspace/sampleSummary/TestResultsSection";
import { liveOverallStatus } from "../../testingWorkspace/sampleSummary/liveOverallStatus";
import type {
  SampleSectionSummaryDetail,
  SampleSummary,
  SignatureTrailItem
} from "../../testingWorkspace/types/sampleSummaryTypes";
import {
  collectWholeSampleSignatures,
  formatUtcDateTime,
  isPropagatedRetestOutcome,
  isValidPositiveSampleId,
  missingSignatureSteps,
  resolveSummaryLabEntries,
  SECTION_SCOPED_EVENT_TYPES
} from "./pilotHelpers";
import { PilotStatusBadge } from "./PilotStatusBadge";

interface PilotSampleSummaryProps {
  open: boolean;
  rawSampleId: string | null;
  sectionMap: ReadonlyMap<number, LaboratorySection>;
  onClose: () => void;
  onExited?: () => void;
}

const SAMPLE_SCOPED_ACTIONS = [
  { key: "sample.void", labelKey: "pilot.summary.actions.sampleVoid" },
  { key: "sample.assign", labelKey: "pilot.summary.actions.sampleAssign" }
] as const;

const SECTION_SCOPED_ACTIONS = [
  { key: "review.complete", labelKey: "pilot.summary.actions.reviewComplete" },
  { key: "approval.approve", labelKey: "pilot.summary.actions.approvalApprove" },
  { key: "approval.reject", labelKey: "pilot.summary.actions.approvalReject" },
  { key: "approval.retestRetainedSample", labelKey: "pilot.summary.actions.approvalRetestRetainedSample" },
  { key: "approval.newSampleRequest", labelKey: "pilot.summary.actions.approvalNewSampleRequest" }
] as const;

const ALL_ACTIONS = [...SECTION_SCOPED_ACTIONS, ...SAMPLE_SCOPED_ACTIONS] as const;

function receivingSearchHref(referenceNumber: string): string {
  const def = getTable("samples.receiving");
  const params = encodeState(
    def,
    {
      filters: {},
      search: referenceNumber,
      sort: null,
      pageSize: 25,
      columns: [],
      density: "compact"
    },
    1,
    null
  );
  const qs = params.toString();
  return qs ? `/receiving?${qs}` : "/receiving";
}

function AvailabilityRows({
  title,
  availability,
  actions
}: {
  title: string;
  availability: ActionAvailability;
  actions: ReadonlyArray<{ key: string; labelKey: string }>;
}) {
  const { t } = useTranslation("receiving");
  const theme = useTheme();

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between", mb: 1, flexWrap: "wrap" }}>
        <Typography component="h3" variant="subtitle2" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        {availability.failed && (
          <Button size="small" variant="outlined" onClick={availability.refresh} sx={{ textTransform: "none" }}>
            {t("actions.retry", { ns: "common" })}
          </Button>
        )}
      </Stack>

      {availability.loading ? (
        <Typography variant="body2" color="text.secondary" role="status">
          {t("pilot.summary.blockingLoading")}
        </Typography>
      ) : availability.failed ? (
        <Alert severity="warning" role="alert">
          {t("pilot.summary.blockingFailed")}
        </Alert>
      ) : (
        <Stack spacing={1}>
          {actions.map(({ key, labelKey }) => {
            const entry = availability.get(key);
            if (entry === null) {
              return (
                <Box
                  key={key}
                  sx={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 1,
                    p: 1,
                    borderRadius: 1,
                    border: "1px solid",
                    borderColor: "divider",
                    flexWrap: "wrap"
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t(labelKey)}
                  </Typography>
                  <Box
                    component="span"
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.5,
                      color: "text.secondary",
                      fontSize: 12,
                      fontWeight: 600
                    }}
                  >
                    <HelpOutlineIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                    <span>{t("pilot.summary.blockingUnknown")}</span>
                  </Box>
                </Box>
              );
            }

            const isReview = key === "review.complete";
            const retentionUnmet = entry.allowed && entry.retention?.allowed === false;

            if (retentionUnmet) {
              return (
                <Box
                  key={key}
                  sx={{
                    p: 1,
                    borderRadius: 1,
                    border: "1px solid",
                    borderColor: theme.custom.status.inconclusive.border,
                    bgcolor: theme.custom.status.inconclusive.bg
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                      {t(labelKey)}
                    </Typography>
                    <Box
                      component="span"
                      sx={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 0.5,
                        color: theme.custom.status.inconclusive.text,
                        fontSize: 12,
                        fontWeight: 700
                      }}
                    >
                      <WarningAmberIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                      <span>{t("pilot.summary.blockingRetentionUnmet")}</span>
                    </Box>
                  </Box>
                  {entry.retention?.reason && (
                    <Typography variant="body2" sx={{ mt: 0.5, color: theme.custom.status.inconclusive.text }}>
                      {entry.retention.reason}
                    </Typography>
                  )}
                  {isReview && (
                    <Typography variant="caption" sx={{ display: "block", mt: 0.5, color: "text.secondary" }}>
                      {t("pilot.summary.blockingReviewExceptionsNote")}
                    </Typography>
                  )}
                </Box>
              );
            }

            if (entry.allowed) {
              return (
                <Box
                  key={key}
                  sx={{
                    p: 1,
                    borderRadius: 1,
                    border: "1px solid",
                    borderColor: theme.custom.status.notDetected.border,
                    bgcolor: theme.custom.status.notDetected.bg
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                      {t(labelKey)}
                    </Typography>
                    <Box
                      component="span"
                      sx={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 0.5,
                        color: theme.custom.status.notDetected.text,
                        fontSize: 12,
                        fontWeight: 700
                      }}
                    >
                      <CheckCircleOutlineIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                      <span>{t("pilot.summary.blockingAllowed")}</span>
                    </Box>
                  </Box>
                  {entry.retention?.reason && (
                    <Typography variant="caption" sx={{ display: "block", mt: 0.5, color: "text.secondary" }}>
                      {entry.retention.reason}
                    </Typography>
                  )}
                  {isReview && (
                    <Typography variant="caption" sx={{ display: "block", mt: 0.5, color: "text.secondary" }}>
                      {t("pilot.summary.blockingReviewExceptionsNote")}
                    </Typography>
                  )}
                </Box>
              );
            }

            return (
              <Box
                key={key}
                sx={{
                  p: 1,
                  borderRadius: 1,
                  border: "1px solid",
                  borderColor: theme.custom.status.action.border,
                  bgcolor: theme.custom.status.action.bg
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                    {t(labelKey)}
                  </Typography>
                  <Box
                    component="span"
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.5,
                      color: theme.custom.status.action.text,
                      fontSize: 12,
                      fontWeight: 700
                    }}
                  >
                    <LockOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                    <span>{t("pilot.summary.blockingBlocked")}</span>
                  </Box>
                </Box>
                <Typography variant="body2" sx={{ mt: 0.5, color: theme.custom.status.action.text }}>
                  {entry.reason || t("pilot.summary.blockingNoReason")}
                </Typography>
                {isReview && (
                  <Typography variant="caption" sx={{ display: "block", mt: 0.5, color: "text.secondary" }}>
                    {t("pilot.summary.blockingReviewExceptionsNote")}
                  </Typography>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </Paper>
  );
}

function SectionBlockingPanel({
  sampleId,
  section,
  refreshNonce
}: {
  sampleId: number;
  section: SampleSectionSummaryDetail;
  refreshNonce: number;
}) {
  const { t } = useTranslation("receiving");
  const availability = useActionAvailability("sample", sampleId, section.sectionId);
  const { refresh } = availability;
  const lastNonceRef = useRef(refreshNonce);
  useEffect(() => {
    if (lastNonceRef.current === refreshNonce) return;
    lastNonceRef.current = refreshNonce;
    refresh();
  }, [refreshNonce, refresh]);

  return (
    <AvailabilityRows
      title={t("pilot.summary.blockingSectionScope", { section: section.sectionName })}
      availability={availability}
      actions={SECTION_SCOPED_ACTIONS}
    />
  );
}

function BlockingSection({
  sampleId,
  viewableSections,
  refreshNonce
}: {
  sampleId: number;
  viewableSections: SampleSectionSummaryDetail[];
  refreshNonce: number;
}) {
  const { t } = useTranslation("receiving");
  const sampleAvailability = useActionAvailability("sample", sampleId);
  const { refresh } = sampleAvailability;
  const lastNonceRef = useRef(refreshNonce);
  useEffect(() => {
    if (lastNonceRef.current === refreshNonce) return;
    lastNonceRef.current = refreshNonce;
    refresh();
  }, [refreshNonce, refresh]);

  return (
    <Box component="section" id="pilot-blocking" aria-label={t("pilot.summary.blockingTitle")}>
      <Box sx={{ "& h2": { mt: 0 } }}>
        <SectionTitle>{t("pilot.summary.blockingTitle")}</SectionTitle>
      </Box>
      <Stack spacing={1.5}>
        <AvailabilityRows
          title={t("pilot.summary.blockingSampleScope")}
          availability={sampleAvailability}
          actions={viewableSections.length > 0 ? SAMPLE_SCOPED_ACTIONS : ALL_ACTIONS}
        />
        {viewableSections.map((sec) => (
          <SectionBlockingPanel
            key={sec.sectionId}
            sampleId={sampleId}
            section={sec}
            refreshNonce={refreshNonce}
          />
        ))}
      </Stack>
    </Box>
  );
}

function SignatureRow({ sig }: { sig: SignatureTrailItem }) {
  const { t } = useTranslation("receiving");
  return (
    <Box
      sx={{
        p: 1.5,
        borderRadius: 1.5,
        border: "1px solid",
        borderColor: "divider",
        bgcolor: "background.default"
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", mb: 0.5 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          <Ltr>{`${sig.printedName} (${sig.username})`}</Ltr> · {formatRoleName(sig.role)}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          <Ltr>{formatUtcDateTime(sig.signedAt, true)}</Ltr>
        </Typography>
      </Stack>
      <Typography variant="body2" sx={{ fontStyle: "italic", color: "text.secondary" }}>
        {sig.meaningText}
      </Typography>
      {sig.comment && (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {t("pilot.summary.signatureCommentLabel")}: {sig.comment}
        </Typography>
      )}
    </Box>
  );
}

export function PilotSampleSummary({
  open,
  rawSampleId,
  sectionMap,
  onClose,
  onExited
}: PilotSampleSummaryProps) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "common", "instruments"]);
  const { t: tCommon } = useTranslation("common");
  const { t: tTw } = useTranslation("testingWorkspace");
  const { benchMode } = useBenchMode();
  const isBench = benchMode || Boolean(theme.custom?.bench);
  const minTarget = isBench ? 48 : 24;
  const listSeparator = tCommon("listSeparator", { defaultValue: ", " });

  const parsedSampleId = isValidPositiveSampleId(rawSampleId);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestIdRef = useRef(0);
  const [fetchState, setFetchState] = useState<{
    sampleId: number;
    requestId: number;
    summary: SampleSummary | null;
    error: string | null;
  } | null>(null);

  const historyHeadingRef = useRef<HTMLDivElement | null>(null);
  const signaturesHeadingRef = useRef<HTMLDivElement | null>(null);
  const blockingHeadingRef = useRef<HTMLDivElement | null>(null);

  // Clear fetchState whenever the dialog closes so reopening the same sample always starts in loading.
  useEffect(() => {
    if (!open) {
      setFetchState(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || parsedSampleId === null) {
      return;
    }
    const controller = new AbortController();
    const requestId = ++requestIdRef.current;

    SampleSummaryService.getSummary(parsedSampleId, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted || requestIdRef.current !== requestId) return;
        if (!data || typeof data !== "object") {
          setFetchState({
            sampleId: parsedSampleId,
            requestId,
            summary: null,
            error: t("pilot.errors.nullSummaryPayload")
          });
          return;
        }
        setFetchState({ sampleId: parsedSampleId, requestId, summary: data, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted || requestIdRef.current !== requestId) return;
        setFetchState({
          sampleId: parsedSampleId,
          requestId,
          summary: null,
          error: getErrorMessage(err, t("pilot.errors.summaryLoadFailed"))
        });
      });

    return () => {
      controller.abort();
    };
  }, [open, parsedSampleId, reloadNonce, t]);

  // Keyed read: never show the previous sample's data under a new sample ID.
  const current = parsedSampleId !== null && fetchState?.sampleId === parsedSampleId ? fetchState : null;
  const summary = current?.summary ?? null;
  const loadError = current?.error ?? null;
  const loading = open && parsedSampleId !== null && current === null;
  const invalidId = open && rawSampleId !== null && parsedSampleId === null;

  const currentLayoutHref = useMemo(
    () => (summary ? receivingSearchHref(summary.referenceNumber) : "/receiving"),
    [summary]
  );

  const jumpTo = (ref: React.RefObject<HTMLDivElement | null>) => {
    const el = ref.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "start" });
    }
    const heading = el.querySelector("h2") as HTMLElement | null;
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
    } else {
      el.setAttribute("tabindex", "-1");
      el.focus();
    }
  };

  const handleReload = () => {
    setFetchState(null);
    setReloadNonce((n) => n + 1);
  };

  const sections = summary?.sections ?? [];
  const viewableSections = sections.filter((s) => s.canView);
  const labEntries = summary ? resolveSummaryLabEntries(summary, sectionMap) : [];
  const wholeSampleSigs = summary ? collectWholeSampleSignatures(summary) : [];
  const testsWithTraceability = summary
    ? summary.testOrders.filter(
        (order) =>
          Boolean(order.oosInvestigationNumber) ||
          Boolean(order.isOosInvalidated) ||
          Boolean(order.sourceSampleReferenceNumber)
      )
    : [];

  const titleNode = (
    <Box component="span" sx={{ display: "block", minWidth: 0 }}>
      <Stack component="span" direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <Typography component="span" variant="h6" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
          {summary ? (
            <>
              {t("pilot.summary.titlePrefix")}:{" "}
              <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
                <Ltr>{summary.referenceNumber}</Ltr>
              </Box>{" "}
              · {summary.displayName}
            </>
          ) : (
            t("pilot.summary.titlePrefix")
          )}
        </Typography>
        <Chip component="span" size="small" variant="outlined" label={t("pilot.summary.readOnlyBadge")} />
      </Stack>
    </Box>
  );

  // Rendered inside the scrollable dialog body (subHeaderScrolls) so at 320px,
  // 200% zoom, and bench mode only the dialog title and footer actions stay fixed.
  const subHeaderNode = summary ? (
    <Box
      sx={{
        pb: 2,
        mb: 3,
        borderBottom: "1px solid",
        borderColor: "divider"
      }}
    >
      <Alert
        severity="info"
        sx={{ mb: 2 }}
        action={
          <Button
            component={RouterLink}
            to={currentLayoutHref}
            size="small"
            color="inherit"
            sx={{ minHeight: minTarget, textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
          >
            {t("pilot.summary.openInCurrentLayout", { reference: summary.referenceNumber })}
          </Button>
        }
      >
        {t("pilot.summary.pilotScopeNotice")}
      </Alert>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", sm: "repeat(3, minmax(0, 1fr))" },
          gap: 1.5,
          mb: 1.5
        }}
      >
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
            {t("pilot.summary.batchLabel")}
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600, fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>
            <Ltr>{summary.batchNumber || t("pilot.summary.noValue")}</Ltr>
          </Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
            {t("pilot.summary.controlLabel")}
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600, fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>
            <Ltr>{summary.controlNumber || t("pilot.summary.noValue")}</Ltr>
          </Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
            {t("pilot.summary.laboratoryLabel")}
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
            {labEntries.length > 0
              ? labEntries.map((entry, idx) => (
                  <Fragment key={entry.id}>
                    {idx > 0 && listSeparator}
                    {entry.known ? (
                      entry.name
                    ) : (
                      <Trans
                        i18nKey="pilot.row.unknownLab"
                        ns="receiving"
                        values={{ id: entry.id }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    )}
                  </Fragment>
                ))
              : t("pilot.summary.noValue")}
          </Typography>
        </Box>
      </Box>

      {/* Distinct status labels: Overall status, manual entry count, Sample status, each Laboratory status */}
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
            {t("pilot.summary.overallStatusLabel")}:
          </Typography>
          <PilotStatusBadge status={summary.overallStatus} kind="overall" />
        </Stack>
        {summary.manualEntryCount != null && summary.manualEntryCount > 0 && (
          <Chip
            size="small"
            color="warning"
            variant="outlined"
            label={t("review.manualEntriesCount", { ns: "instruments", count: summary.manualEntryCount })}
          />
        )}
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
            {t("pilot.summary.sampleStatusLabel")}:
          </Typography>
          <PilotStatusBadge status={summary.status} kind="sample" />
        </Stack>
        {sections.map((sec) => (
          <Stack key={sec.sectionId} direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
              {t("pilot.summary.labStatusLabel", { lab: sec.sectionName })}:
            </Typography>
            <PilotStatusBadge status={sec.status} kind="section" />
          </Stack>
        ))}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
        {t("pilot.summary.testStatusNote")}
      </Typography>

      <Stack
        component="nav"
        aria-label={t("pilot.summary.jumpNavAria")}
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ flexWrap: "wrap" }}
      >
        <Button
          type="button"
          size="small"
          variant="outlined"
          startIcon={<LockOutlinedIcon />}
          onClick={() => jumpTo(blockingHeadingRef)}
          sx={{ minHeight: minTarget, textTransform: "none" }}
        >
          {t("pilot.summary.jumpToBlocking")}
        </Button>
        <Button
          type="button"
          size="small"
          variant="outlined"
          startIcon={<HistoryIcon />}
          onClick={() => jumpTo(historyHeadingRef)}
          sx={{ minHeight: minTarget, textTransform: "none" }}
        >
          {t("pilot.summary.jumpToHistory")}
        </Button>
        <Button
          type="button"
          size="small"
          variant="outlined"
          startIcon={<VerifiedUserOutlinedIcon />}
          onClick={() => jumpTo(signaturesHeadingRef)}
          sx={{ minHeight: minTarget, textTransform: "none" }}
        >
          {t("pilot.summary.jumpToSignatures")}
        </Button>
      </Stack>
    </Box>
  ) : undefined;

  const actionsNode = (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", width: "100%", justifyContent: "space-between" }}>
      <Button
        component={RouterLink}
        to={currentLayoutHref}
        variant="text"
        size="small"
        sx={{ minHeight: minTarget, textTransform: "none" }}
      >
        {summary
          ? t("pilot.summary.openInCurrentLayout", { reference: summary.referenceNumber })
          : t("pilot.page.currentLayout")}
      </Button>
      <Button
        type="button"
        variant="outlined"
        onClick={onClose}
        sx={{ minHeight: minTarget, textTransform: "none", fontWeight: 600 }}
      >
        {t("pilot.summary.close")}
      </Button>
    </Box>
  );

  return (
    <FloatingDialog
      open={open}
      title={titleNode}
      subHeader={subHeaderNode}
      subHeaderScrolls
      disableRestoreFocus
      onExited={onExited}
      onClose={onClose}
      maxWidth="lg"
      benchFullScreen
      actions={actionsNode}
    >
      {open && summary?.sampleId === parsedSampleId && (
        <RecordChangedBanner type="sample" id={parsedSampleId} dirty={false} onReload={handleReload} />
      )}

      {invalidId ? (
        <LoadErrorAlert message={t("pilot.errors.invalidSampleId")} />
      ) : loading ? (
        <Box role="status" aria-live="polite">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t("pilot.summary.loading")}
          </Typography>
          <DialogBodySkeleton />
        </Box>
      ) : loadError ? (
        <LoadErrorAlert message={loadError} onRetry={handleReload} />
      ) : summary ? (
        <Stack spacing={3}>
          {/* 1. Identity */}
          <SampleIdentityCard summary={summary} />

          {/* 2. Preparation */}
          {summary.preparation && <SamplePreparationCard preparation={summary.preparation} />}

          {/* 3. Test results (explicit readOnly, no write controls) */}
          <TestResultsSection
            readOnly
            testOrders={summary.testOrders}
            overallStatus={liveOverallStatus(summary)}
            showSop={summary.itemId != null}
            labTimeZoneId={summary.labTimeZoneId}
            sopCaptureStartDateUtc={summary.sopCaptureStartDateUtc}
            sampleStatus={summary.status}
            sections={summary.sections}
          />

          {/* 3b. Test traceability flags (OOS investigation, invalidation, result from another sample) */}
          {testsWithTraceability.length > 0 && (
            <Box component="section" aria-label={t("pilot.summary.testTraceabilityTitle")}>
              <Box sx={{ "& h2": { mt: 0 } }}>
                <SectionTitle>{t("pilot.summary.testTraceabilityTitle")}</SectionTitle>
              </Box>
              <Stack spacing={1}>
                {testsWithTraceability.map((order) => (
                  <Paper key={order.testOrderId} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                      {order.testDisplayName} (<Ltr>{order.testCode}</Ltr>)
                    </Typography>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
                      {order.oosInvestigationNumber && (
                        <Chip
                          size="small"
                          variant="outlined"
                          color="warning"
                          label={
                            <>
                              {t("pilot.summary.testOosInvestigation")}: <Ltr>{order.oosInvestigationNumber}</Ltr>
                            </>
                          }
                        />
                      )}
                      {order.isOosInvalidated && (
                        <Chip
                          size="small"
                          variant="outlined"
                          color="error"
                          label={t("pilot.summary.testOosInvalidated")}
                        />
                      )}
                      {order.sourceSampleReferenceNumber && (
                        <Chip
                          size="small"
                          variant="outlined"
                          label={
                            <>
                              {t("pilot.summary.testResultFromSample")}:{" "}
                              <Ltr>{order.sourceSampleReferenceNumber}</Ltr>
                            </>
                          }
                        />
                      )}
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            </Box>
          )}

          {/* 4. What you can do with this sample now */}
          {parsedSampleId !== null && (
            <Box ref={blockingHeadingRef}>
              <BlockingSection
                sampleId={parsedSampleId}
                viewableSections={viewableSections}
                refreshNonce={reloadNonce}
              />
            </Box>
          )}

          {/* 5. History (timeline) — prefer server detailsHidden flag; fall back when flag is missing */}
          <Box component="section" id="pilot-history" aria-label={t("pilot.summary.historyTitle")}>
            <Box ref={historyHeadingRef} sx={{ "& h2": { mt: 0 } }}>
              <SectionTitle>{t("pilot.summary.historyTitle")}</SectionTitle>
            </Box>
            {summary.timeline.length === 0 ? (
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  {t("pilot.summary.historyEmpty")}
                </Typography>
              </Paper>
            ) : (
              <Stack spacing={1.25}>
                {summary.timeline.map((event, idx) => {
                  const serverFiltered = typeof summary.hiddenSignatureCount === "number";
                  const hideDetails = serverFiltered
                    ? event.detailsHidden === true
                    : typeof event.detailsHidden === "boolean"
                      ? event.detailsHidden
                      : summary.allSectionsVisible !== true &&
                        SECTION_SCOPED_EVENT_TYPES.has(event.eventType);
                  const hiddenReason =
                    event.sectionName || !serverFiltered
                      ? t("pilot.summary.historyDetailsHidden")
                      : t("pilot.summary.historyDetailsHiddenNoSection");
                  return (
                    <Paper key={`${event.eventType}-${event.timestamp}-${idx}`} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                      <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap" }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {workflowEventLabel(
                            event.eventType,
                            hideDetails ? null : event.decision,
                            tTw
                          )}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                          <Ltr>{formatUtcDateTime(event.timestamp, true)}</Ltr>
                        </Typography>
                      </Stack>
                      {hideDetails ? (
                        <>
                          {event.sectionName && (
                            <Typography variant="body2" color="text.secondary">
                              {event.sectionName}
                            </Typography>
                          )}
                          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic" }}>
                            {hiddenReason}
                          </Typography>
                        </>
                      ) : (
                        <>
                          <Typography variant="body2" color="text.secondary">
                            <Ltr>{event.performedByName}</Ltr>
                          </Typography>
                          {event.comment && (
                            <Typography variant="body2" sx={{ mt: 0.5, fontStyle: "italic" }}>
                              {event.comment}
                            </Typography>
                          )}
                        </>
                      )}
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </Box>

          {/* 6. Signatures */}
          <Box component="section" id="pilot-signatures" aria-label={t("pilot.summary.signaturesTitle")}>
            <Box ref={signaturesHeadingRef} sx={{ "& h2": { mt: 0 } }}>
              <SectionTitle>{t("pilot.summary.signaturesTitle")}</SectionTitle>
            </Box>

            <Stack spacing={2}>
              {/* Whole-sample signatures (uses server hiddenSignatureCount flag when present; safe fallback otherwise) */}
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Typography component="h3" variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
                  {t("pilot.summary.wholeSampleTitle")}
                </Typography>
                {typeof summary.hiddenSignatureCount !== "number" && summary.allSectionsVisible !== true ? (
                  <Alert severity="info" icon={<VisibilityOffOutlinedIcon fontSize="small" />}>
                    {t("pilot.summary.wholeSampleHidden")}
                  </Alert>
                ) : (
                  <>
                    {wholeSampleSigs.length === 0 ? (
                      <Typography variant="body2" color="text.secondary">
                        {t("pilot.summary.wholeSampleEmpty")}
                      </Typography>
                    ) : (
                      <Stack spacing={1.25}>
                        {wholeSampleSigs.map((sig, idx) => (
                          <SignatureRow key={`${sig.username}-${sig.meaning}-${sig.signedAt}-${idx}`} sig={sig} />
                        ))}
                      </Stack>
                    )}
                  </>
                )}
              </Paper>

              {((summary.hiddenSignatureCount ?? 0) > 0 || (summary.hiddenUnlinkedSignatureCount ?? 0) > 0) && (
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, bgcolor: "background.default" }}>
                  <Stack spacing={1}>
                    {(summary.hiddenSignatureCount ?? 0) > 0 && (
                      <Alert severity="info" icon={<VisibilityOffOutlinedIcon fontSize="small" />}>
                        {summary.hiddenSignatureSections && summary.hiddenSignatureSections.length > 0
                          ? t("pilot.summary.signaturesHiddenWithSections", {
                              count: summary.hiddenSignatureCount,
                              sections: summary.hiddenSignatureSections.join(listSeparator)
                            })
                          : t("pilot.summary.signaturesHidden", { count: summary.hiddenSignatureCount })}
                      </Alert>
                    )}
                    {(summary.hiddenUnlinkedSignatureCount ?? 0) > 0 && (
                      <Alert severity="info" icon={<VisibilityOffOutlinedIcon fontSize="small" />}>
                        {t("pilot.summary.signaturesHiddenUnlinked", {
                          count: summary.hiddenUnlinkedSignatureCount
                        })}
                      </Alert>
                    )}
                  </Stack>
                </Paper>
              )}

              {sections.length === 0 ? (
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                  <Typography variant="body2" color="text.secondary">
                    {t("pilot.summary.signaturesNoSections")}
                  </Typography>
                </Paper>
              ) : (
                sections.map((section) => {
                  if (!section.canView) {
                    return (
                      <Paper
                        key={section.sectionId}
                        variant="outlined"
                        sx={{ p: 2, borderRadius: 2, bgcolor: "background.default" }}
                      >
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                          <VisibilityOffOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} aria-hidden="true" />
                          <Typography component="h3" variant="subtitle2" sx={{ fontWeight: 700 }}>
                            {section.sectionName}
                          </Typography>
                          <Chip size="small" variant="outlined" label={t("pilot.summary.signatureHiddenSection")} />
                        </Stack>
                      </Paper>
                    );
                  }

                  const sectionSigs = section.signatures ?? [];
                  const missing = missingSignatureSteps(section);
                  const propagated = isPropagatedRetestOutcome(section);
                  const stepLabel = (step: "review" | "approval" | "closure") =>
                    step === "review"
                      ? t("pilot.summary.signatureStepReview")
                      : step === "approval"
                      ? t("pilot.summary.signatureStepApproval")
                      : t("pilot.summary.signatureStepClosure");

                  return (
                    <Paper key={section.sectionId} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                      <Typography component="h3" variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                        {section.sectionName}
                      </Typography>

                      {sectionSigs.length === 0 && missing.length === 0 && !propagated ? (
                        <Typography variant="body2" color="text.secondary">
                          {t("pilot.summary.signaturesEmpty")}
                        </Typography>
                      ) : (
                        <Stack spacing={1.25}>
                          {sectionSigs.map((sig, idx) => (
                            <SignatureRow key={`${sig.username}-${sig.meaning}-${sig.signedAt}-${idx}`} sig={sig} />
                          ))}

                          {propagated && (
                            <Alert severity="info">
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {t("pilot.summary.propagatedOutcome")}
                              </Typography>
                              {(section.approvedByName || section.approvedAt) && (
                                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                                  {t("pilot.summary.propagatedRecordedBy", {
                                    name: section.approvedByName ?? t("pilot.summary.noValue"),
                                    time: formatUtcDateTime(section.approvedAt, true)
                                  })}
                                </Typography>
                              )}
                            </Alert>
                          )}

                          {missing.map((step) => (
                            <Alert key={step} severity="warning" icon={<LockOutlinedIcon fontSize="small" />}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {stepLabel(step)}: {t("pilot.summary.signatureUnavailable")}
                              </Typography>
                            </Alert>
                          ))}
                        </Stack>
                      )}
                    </Paper>
                  );
                })
              )}
            </Stack>
          </Box>
        </Stack>
      ) : null}
    </FloatingDialog>
  );
}
