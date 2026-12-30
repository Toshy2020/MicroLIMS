import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Link,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import axios from "axios";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuditHistoryList } from "../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { DraftGuard } from "../../../components/DraftGuard";
import { AvailabilityFailedNotice } from "../../../components/GatedAction";
import { LabPage, PartialOutageBanner } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useActionAvailability } from "../../../hooks/useActionAvailability";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { useTranslation } from "../../../i18n";
import { AccessNotAvailable } from "../../../pages/AccessNotAvailable";
import { PERMISSIONS } from "../../../routes/routes";
import { ifMatch } from "../../../services/apiClient";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { backTo, positiveInt } from "../../retention/pageAddress";
import { useTrackRecent } from "../../navigation/useTrackRecent";
import { MediaEvaluationService } from "../mediaEvaluation/services/MediaEvaluationService";
import type { MediaEvaluationDetail, MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";
import { isLotExpired, lifecycleOf } from "./mediaLifecycle";
import { MediaDecisionSignatureDialog } from "./components/MediaDecisionSignatureDialog";
import { MediaLotHeaderActions } from "./components/MediaLotHeaderActions";
import type { FreshDecision } from "./mediaDecisionConflict";
import { readPreparedHandoff } from "./preparedHandoff";
import { MediaLotEvaluationTab, MediaLotOverview } from "./components/MediaLotRecordSections";
import { MediaStoragePanel } from "./components/MediaStoragePanel";
import { MarkOutOfStockDialog } from "./dialogs/MarkOutOfStockDialog";
import { MediaPreparationService } from "./services/MediaPreparationService";
import type { MediaSummary } from "./types/mediaSummaryTypes";

const LIST_PATH = "/laboratory-configuration/media";
const REFUSAL_ID = "media-decision-refusal";
const RECORD_TABS = ["overview", "evaluation", "history", "storage"] as const;
type RecordTab = (typeof RECORD_TABS)[number];

export function MediaLotRecordPage() {
  const { id: rawId = "" } = useParams();
  const id = positiveInt(rawId);
  const location = useLocation();
  const back = backTo(LIST_PATH, location.state);

  if (id === undefined) {
    return <AccessNotAvailable />;
  }

  return <MediaLotRecord key={id} id={id} back={back} />;
}

function MediaLotRecord({ id, back }: { id: number; back: string }) {
  const { t } = useTranslation("labConfig");
  const { permissions } = useAuth();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [searchParams, setSearchParams] = useSearchParams();
  useTrackRecent("media", id);

  const canRelease = permissions.includes(PERMISSIONS.MEDIA_RELEASE);
  // Without it the server refuses the evaluation endpoints: the lot summary is used instead, as before.
  const canReadEvaluations = permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE);
  const canViewAudit = permissions.includes(PERMISSIONS.AUDIT_VIEW);

  const [lot, setLot] = useState<MediaLot | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [summary, setSummary] = useState<MediaSummary | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [evaluation, setEvaluation] = useState<MediaEvaluationDetail | null>(null);
  const [awaitingApprovalIds, setAwaitingApprovalIds] = useState<Set<number>>(new Set());
  const [awaitingFailed, setAwaitingFailed] = useState(false);
  const [evaluationFailed, setEvaluationFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const [handoff] = useState(() => readPreparedHandoff(location.state));
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(
    handoff ? { text: handoff.message, ok: true } : null
  );
  const postCreatePrint = usePostCreateLabelPrint();
  const { offerPrint } = postCreatePrint;

  useEffect(() => {
    if (!handoff) return;
    if (handoff.print) offerPrint([handoff.print]);
  }, [handoff, offerPrint]);

  // Taken out of the history entry, so a refresh or Back does not show it again.
  useEffect(() => {
    if (!handoff || !readPreparedHandoff(location.state)) return;
    const from = (location.state as { from?: string }).from;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: from ? { from } : null });
  }, [handoff, location, navigate]);

  // As on the register: a late answer only changes the opening of the signature window it was asked for.
  const openingRef = useRef(0);
  const [pendingDecision, setPendingDecision] = useState<{ opening: number; approved: boolean; version: number | undefined } | null>(null);
  const [decisionComment, setDecisionComment] = useState("");
  const [outOfStockOpen, setOutOfStockOpen] = useState(false);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const meaning = useSignatureMeaning(pendingDecision ? (pendingDecision.approved ? "Approved" : "Rejected:Media") : null);

  useBreadcrumb(lot ? lot.lotNumber : null);

  const hasLotRef = useRef(false);
  // Resolves with what a signature needs, or null when the lot or the approval queue could not be read. What is
  // already on screen stays when a later read fails.
  const loadRecord = useCallback(async (): Promise<FreshDecision | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;
    const stale = () => controller.signal.aborted || seq !== requestSeqRef.current;

    setLoading(!hasLotRef.current);
    try {
      const lots = await MediaPreparationService.getAll(controller.signal);
      if (stale()) return null;
      const found = Array.isArray(lots) ? lots.find((l) => l.id === id) ?? null : null;
      if (!found) {
        setLot(null);
        setNotFound(true);
        setLoading(false);
        return null;
      }
      setLot(found);
      setLoadFailed(false);
      setNotFound(false);
      hasLotRef.current = true;

      const [summaryRes, awaitingRes, evalsRes] = await Promise.allSettled([
        MediaPreparationService.getSummary(id, controller.signal),
        MediaPreparationService.getAwaitingApproval(controller.signal),
        canReadEvaluations ? MediaEvaluationService.getAll(undefined, controller.signal) : Promise.resolve([])
      ]);
      if (stale()) return null;

      if (summaryRes.status === "fulfilled") {
        setSummary(summaryRes.value);
        setSummaryFailed(false);
      } else {
        setSummaryFailed(true);
      }

      setAwaitingFailed(awaitingRes.status === "rejected");
      const awaitingIds =
        awaitingRes.status === "fulfilled" ? new Set((awaitingRes.value || []).map((m) => m.id)) : null;
      if (awaitingIds) setAwaitingApprovalIds(awaitingIds);

      setEvaluationFailed(evalsRes.status === "rejected");
      if (evalsRes.status === "fulfilled") {
        const match = (evalsRes.value || []).find((e) => e.mediaId === id || e.media?.id === id) ?? null;
        if (match) {
          try {
            const full = await MediaEvaluationService.getById(match.id, controller.signal);
            if (!stale()) setEvaluation(full);
          } catch {
            if (!stale()) setEvaluation(match);
          }
        } else {
          setEvaluation(null);
        }
      }

      if (stale() || !awaitingIds) return null;
      return { version: found.version, awaiting: found.approvalStatus === "PendingReview" && awaitingIds.has(id) };
    } catch (err) {
      if (stale()) return null;
      if (axios.isAxiosError(err) && (err.response?.status === 404 || err.response?.status === 403)) {
        setNotFound(true);
      } else {
        setLoadFailed(true);
      }
      return null;
    } finally {
      if (!stale()) {
        setLoading(false);
      }
    }
  }, [id, canReadEvaluations]);

  useEffect(() => {
    void loadRecord();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadRecord]);

  const rawLifecycle = lot ? lifecycleOf(lot, awaitingApprovalIds) : null;
  // Without the approval queue "waiting for approval" cannot be told from "pending evaluation".
  const statusUnknown =
    awaitingFailed && (rawLifecycle === "Pending Evaluation" || rawLifecycle === "Awaiting Approval");
  const lifecycle = statusUnknown ? null : rawLifecycle;
  const expired = lot ? isLotExpired(lot) : false;
  const awaitingDecision =
    !awaitingFailed && lot?.approvalStatus === "PendingReview" && awaitingApprovalIds.has(id);
  const availability = useActionAvailability("media", lot && awaitingDecision ? lot.id : null);
  const releaseAnswer = awaitingDecision ? availability.get("media.release") : null;

  const rawTab = searchParams.get("tab") ?? "overview";
  const allowedTabs: readonly RecordTab[] = lot?.isReleasedForUse ? RECORD_TABS : ["overview", "evaluation", "history"];
  const activeTab: RecordTab = allowedTabs.includes(rawTab as RecordTab) ? (rawTab as RecordTab) : "overview";

  const setTab = (next: RecordTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "overview") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true, state: location.state });
  };

  const openDecision = (approved: boolean) => {
    setDecisionComment("");
    setPendingDecision({ opening: ++openingRef.current, approved, version: lot?.version });
  };

  const confirmDecision = async (password: string) => {
    if (!pendingDecision || !lot) return;
    const trimmed = decisionComment.trim();
    const config = pendingDecision.version != null ? ifMatch(pendingDecision.version) : undefined;
    await MediaPreparationService.decideRelease(
      lot.id,
      password,
      pendingDecision.approved,
      trimmed || undefined,
      config
    );
    setMessage({
      text: pendingDecision.approved
        ? t("media.page.releaseSuccess", { lotNumber: lot.lotNumber })
        : t("media.page.rejectSuccess", { lotNumber: lot.lotNumber }),
      ok: pendingDecision.approved
    });
    setPendingDecision(null);
    setDecisionComment("");
    await loadRecord();
  };

  const reloadForDecision = async () => {
    const fresh = await loadRecord();
    availability.refresh();
    return fresh;
  };

  const backLink = (
    <Box>
      <Link component={RouterLink} to={back} sx={{ fontSize: 13, fontWeight: 600 }}>
        ← {t("media.lotRecord.backToLots")}
      </Link>
    </Box>
  );

  if (loading) {
    return (
      <LabPage title={t("media.lotsRegister.pageTitle")} lead={backLink}>
        <Skeleton variant="rounded" height={120} />
        <Skeleton variant="rounded" height={240} />
      </LabPage>
    );
  }

  if (notFound) {
    return <AccessNotAvailable />;
  }

  if (!lot) {
    return (
      <LabPage title={t("media.lotsRegister.pageTitle")} lead={backLink}>
        <LoadErrorAlert message={t("media.lotRecord.loadError")} onRetry={() => void loadRecord()} />
      </LabPage>
    );
  }

  const materialName = lot.material?.materialName || summary?.materialName || "";
  const evalOutcome = evaluation?.outcome ?? summary?.evaluation?.outcome ?? null;
  const isDirty = Boolean(pendingDecision && decisionComment.trim().length > 0);

  return (
    <LabPage
      title={materialName ? `${lot.lotNumber} · ${materialName}` : lot.lotNumber}
      lead={backLink}
      actions={
        <MediaLotHeaderActions
          lot={lot}
          displayName={materialName || lot.lotNumber}
          phone={isPhone}
          awaitingDecision={awaitingDecision}
          availability={availability}
          canRelease={canRelease}
          reasonId={REFUSAL_ID}
          onDecide={openDecision}
          onOutOfStock={() => setOutOfStockOpen(true)}
        />
      }
    >
        <DraftGuard dirty={isDirty} guardSearch={false} />

        <Stack data-testid="lot-status-line" direction="row" spacing={1.25} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mt: -1 }}>
          {lot.isReleasedForUse && expired ? (
            <>
              <StatusBadge status="Released" label={t("media.lotsRegister.statuses.Released")} />
              <StatusBadge status="Expired" label={t("media.lotsRegister.statuses.Expired")} />
            </>
          ) : (
            lifecycle && <StatusBadge status={lifecycle} label={t(`media.lotsRegister.statuses.${lifecycle}`)} />
          )}
          {statusUnknown && (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("media.lotRecord.statusUnknown")}</Typography>
          )}
          <Typography sx={{ fontSize: 13, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
            {lot.expiryDate
              ? t("media.lotRecord.preparedAndExpires", {
                  prepared: formatLabCalendarDate(lot.preparedAt),
                  expiry: formatLabCalendarDate(lot.expiryDate)
                })
              : t("media.lotRecord.preparedOnly", { prepared: formatLabCalendarDate(lot.preparedAt) })}
          </Typography>
        </Stack>

        {/* Decision banner: the one place the server's refusal is written. */}
        {releaseAnswer && !releaseAnswer.allowed && (
          <Alert severity="error" role="alert" id={REFUSAL_ID}>
            {releaseAnswer.reason}
          </Alert>
        )}
        {releaseAnswer?.allowed && (
          <Alert severity="info">
            {evalOutcome
              ? t("media.lotRecord.decisionBannerAllowed", { outcome: evalOutcome })
              : t("media.lotRecord.decisionBannerAllowedGeneric")}
          </Alert>
        )}
        {awaitingDecision && <AvailabilityFailedNotice availability={availability} />}

        {loadFailed && (
          <LoadErrorAlert message={t("media.lotRecord.loadError")} onRetry={() => void loadRecord()} />
        )}

        <PartialOutageBanner
          sources={[
            ...(awaitingFailed ? [t("media.lotRecord.partialOutage.awaitingQueue")] : []),
            ...(evaluationFailed ? [t("media.lotRecord.partialOutage.evaluation")] : [])
          ]}
          onRetry={() => void loadRecord()}
        />

        {summaryFailed && (
          <LoadErrorAlert message={t("media.lotRecord.summaryLoadError")} onRetry={() => void loadRecord()} />
        )}

        {message && (
          <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>
            {message.text}
          </Alert>
        )}

        {/* Record tabs */}
        <Tabs
          value={activeTab}
          onChange={(_, v: RecordTab) => setTab(v)}
          sx={{ borderBottom: 1, borderColor: "divider" }}
        >
          <Tab value="overview" label={t("media.lotRecord.tabs.overview")} />
          <Tab value="evaluation" label={t("media.lotRecord.tabs.evaluation")} />
          <Tab value="history" label={t("media.lotRecord.tabs.history")} />
          {lot.isReleasedForUse && <Tab value="storage" label={t("media.lotRecord.tabs.storage")} />}
        </Tabs>

        {activeTab === "overview" && (
          <MediaLotOverview
            lot={lot}
            summary={summary}
            evaluation={evaluation}
            summaryFailed={summaryFailed}
            evaluationFailed={evaluationFailed}
          />
        )}

        {activeTab === "evaluation" && (
          <MediaLotEvaluationTab
            evaluation={evaluation}
            summary={summary}
            unknown={summaryFailed || evaluationFailed}
          />
        )}

        {activeTab === "history" && (
          canViewAudit ? (
            <AuditHistoryList entityName="Media" entityId={lot.id} />
          ) : (
            <Alert severity="info">{t("media.lotRecord.historyNoPermission")}</Alert>
          )
        )}

        {activeTab === "storage" && lot.isReleasedForUse && <MediaStoragePanel lot={lot} />}

      <MarkOutOfStockDialog
        open={outOfStockOpen}
        lot={lot}
        onClose={() => setOutOfStockOpen(false)}
        onSuccess={() => {
          setMessage({ text: t("media.page.outOfStockSuccess", { lotNumber: lot.lotNumber }), ok: true });
          void loadRecord();
        }}
      />

      <PrintLabelsDialog
        open={postCreatePrint.dialogOpen}
        targets={postCreatePrint.targets}
        onClose={postCreatePrint.closeDialog}
      />

      {pendingDecision && (
        <MediaDecisionSignatureDialog
          key={pendingDecision.opening}
          lot={lot}
          approved={pendingDecision.approved}
          meaningText={meaning.text ?? ""}
          comment={decisionComment}
          onCommentChange={setDecisionComment}
          onCancel={() => {
            setPendingDecision(null);
            setDecisionComment("");
          }}
          onConfirm={confirmDecision}
          onReload={reloadForDecision}
          onVersion={(version) =>
            setPendingDecision((p) => (p && p.opening === pendingDecision.opening ? { ...p, version } : p))
          }
        />
      )}
    </LabPage>
  );
}
