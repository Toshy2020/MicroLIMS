import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Typography, Stack, Button, Alert, Paper, Chip, Checkbox, FormControlLabel, useTheme, alpha } from "@mui/material";
import { SampleStabilityChip } from "../stability/SampleStabilityChip";
import PrintIcon from "@mui/icons-material/Print";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import VisibilityOffOutlinedIcon from "@mui/icons-material/VisibilityOffOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import TimelineOutlinedIcon from "@mui/icons-material/TimelineOutlined";
import { Link } from "react-router-dom";
import { Trans } from "react-i18next";
import { FloatingDialog } from "../../components/FloatingDialog";
import { DialogBusyContext, DialogBusyStateContext, useDialogBusyCounter } from "../../components/DialogBusyContext";
import { RecordChangedBanner } from "../../components/RecordChangedBanner";
import { SignatureRequestNotice } from "../signatureRequests/SignatureRequestNotice";
import { noteOwnSave } from "../../hooks/useRecordChanged";
import { Ltr } from "../../components/Ltr";
import { i18n, useTranslation } from "../../i18n";
import { SignatureDialog } from "../../components/SignatureDialog";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { hasServerErrorCodePrefix } from "../../i18n/serverMessages";
import { ReviewExceptionsPanel, type FocusRequest } from "./review/ReviewExceptionsPanel";
import { useReviewExceptions } from "./review/useReviewExceptions";
import { groupExceptions } from "./review/groupExceptions";
import { ReturnToAnalystDialog } from "../../components/ReturnToAnalystDialog";
import { DialogBodySkeleton } from "../../components/DialogBodySkeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { brandColors } from "../../theme";
import { workflowEventLabel } from "../../utils/workflowEventLabel";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { useActionAvailability } from "../../hooks/useActionAvailability";
import { SampleSummaryService, SampleApprovalDecision } from "./services/SampleSummaryService";
import { isRawMaterialPhyschemReview } from "./utils/moistureRetentionHelpers";
import { SampleSummary, TestOrderSummaryDetail } from "./types/sampleSummaryTypes";
import { PathogenSessionDialog } from "./pathogenSession/PathogenSessionDialog";
import { UserService, UserRecord } from "../users/services/UserService";
import { CloseTestingDialog } from "./dialogs/CloseTestingDialog";
import { formatDate, formatSectionStatus, isTestOrderNonPassing } from "./sampleSummary/summaryFormatting";
import { SampleIdentityCard, SamplePreparationCard } from "./sampleSummary/SummaryCards";
import { TestResultsSection } from "./sampleSummary/TestResultsSection";
import { liveOverallStatus } from "./sampleSummary/liveOverallStatus";
import { ApprovalSignaturesCard } from "./sampleSummary/ApprovalSignaturesCard";
import { PrintLabelButton } from "../../components/labels/PrintLabelButton";
import { RegisterRetainedPortionDialog } from "../retention/RegisterRetainedPortionDialog";
import { IdentificationRequirements } from "../identification/IdentificationRequirements";
import { retentionService, type RetainedSampleSummaryDto } from "../../services/retentionService";
import { OosBanner } from "../oosTracking/components/OosBanner";
import {
  oosInvestigationService,
  type OosInvestigationListItemDto
} from "../../services/oosInvestigationService";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { evidencePhotoService, type EvidencePhotoItem } from "../../services/evidencePhotoService";
import { toast } from "sonner";

interface Props {
  open: boolean;
  sampleId: number | null;
  onClose: () => void;
}

// Workflow History, horizontal - moved from the bottom information area to
// the top of the page, above Approval & Electronic Signatures, so the
// sample's lifecycle is visible at a glance rather than buried below the
// results. Step History (per-test-order step transitions) was removed as a
// separate card - this lifecycle timeline already covers what matters.
function WorkflowHistoryStrip({ summary }: { summary: SampleSummary }) {
  const theme = useTheme();
  const { t } = useTranslation("testingWorkspace");
  return (
    <Paper sx={{ p: 2.5, border: "1px solid", borderColor: "divider", borderRadius: 2, bgcolor: "background.paper" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
        <TimelineOutlinedIcon sx={{ color: theme.palette.primary.main, fontSize: 20 }} />
        <Typography sx={{ fontWeight: 700, fontSize: 14, color: theme.palette.primary.main }}>
          {t("sampleSummary.dialog.workflowHistory")}
        </Typography>
      </Box>

      {summary.timeline.length === 0 ? (
        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("sampleSummary.dialog.noLifecycleEvents")}</Typography>
      ) : (
        <Stack
          direction="row"
          spacing={0}
          role="region"
          aria-label={t("sampleSummary.dialog.workflowHistoryAria")}
          tabIndex={0}
          sx={{
            overflowX: "auto",
            pb: 0.5,
            // Scroll shadows: the "local" covers travel with the content and
            // hide the fixed "scroll" shadows only at an edge with nothing
            // more to show, so a timeline wider than the dialog visibly
            // continues instead of looking cut off at the edge.
            background: `
              linear-gradient(to right, ${theme.palette.background.paper} 30%, transparent) left / 40px 100% no-repeat local,
              linear-gradient(to left, ${theme.palette.background.paper} 30%, transparent) right / 40px 100% no-repeat local,
              radial-gradient(farthest-side at 0 50%, ${alpha(theme.palette.text.primary, 0.18)}, transparent) left / 14px 100% no-repeat scroll,
              radial-gradient(farthest-side at 100% 50%, ${alpha(theme.palette.text.primary, 0.18)}, transparent) right / 14px 100% no-repeat scroll`
          }}
        >
          {summary.timeline.map((e, idx) => (
            <Box key={idx} sx={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
              {idx > 0 && (
                <Box sx={{ width: 32, height: 0, borderTop: "2px solid", borderColor: "divider", mt: 1.6, flexShrink: 0 }} />
              )}
              <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", width: 160, textAlign: "center", px: 1 }}>
                <Box
                  sx={{
                    color: e.detailsHidden
                      ? "text.secondary"
                      : e.decision === "Reject"
                        ? brandColors.err
                        : brandColors.ok,
                    display: "flex",
                    alignItems: "center"
                  }}
                >
                  {e.detailsHidden ? (
                    <VisibilityOffOutlinedIcon sx={{ fontSize: 18 }} />
                  ) : (
                    <CheckCircleOutlineIcon sx={{ fontSize: 18 }} />
                  )}
                </Box>
                <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.primary", mt: 0.5 }}>
                  {workflowEventLabel(e.eventType, e.detailsHidden ? null : e.decision, t)}
                </Typography>
                {e.detailsHidden ? (
                  <>
                    {e.sectionName && (
                      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                        {e.sectionName}
                      </Typography>
                    )}
                    <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic" }}>
                      {e.sectionName
                        ? t("sampleSummary.dialog.detailsHidden")
                        : t("sampleSummary.dialog.detailsHiddenNoSection")}
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      <Ltr>{formatDate(e.timestamp)}</Ltr>
                    </Typography>
                  </>
                ) : (
                  <>
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      <Ltr>{e.performedByName}</Ltr>
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      <Ltr>{formatDate(e.timestamp)}</Ltr>
                    </Typography>
                    {e.comment && (
                      <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic", mt: 0.25 }}>
                        "{e.comment}"
                      </Typography>
                    )}
                  </>
                )}
              </Box>
            </Box>
          ))}
        </Stack>
      )}
    </Paper>
  );
}

type FrozenReview = {
  sampleId: number;
  referenceNumber: string;
  displayName?: string | null;
  sectionId?: number;
  sectionName?: string;
  showRetention: boolean;
  retentionQuantity?: number;
  retentionQuantityUnit?: string;
  sampleVersion?: number;
  comment: string;
  meaningStatement: string;
  meaningCode?: string;
};

type FrozenDecision = {
  sampleId: number;
  referenceNumber: string;
  displayName?: string | null;
  sectionId?: number;
  sectionName?: string;
  decision: SampleApprovalDecision;
  certificateRemarks: string;
  selectedTestOrderIds: number[];
  analystOneId?: number;
  analystTwoId?: number;
  analystNames: string[];
  comment: string;
  meaningStatement: string;
  meaningCode?: string;
};

export function SampleSummaryDialog({ open, sampleId, onClose }: Props) {
  const { t } = useTranslation("testingWorkspace");
  const { permissions } = useAuth();
  const canAssignAnalyst = permissions.includes(PERMISSIONS.SAMPLES_ASSIGN_ANALYST);
  const [summary, setSummary] = useState<SampleSummary | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [decision, setDecision] = useState<SampleApprovalDecision | "">("Approve");
  const [certificateRemarks, setCertificateRemarks] = useState("");
  const [selectedTestOrderIds, setSelectedTestOrderIds] = useState<number[]>([]);
  const [analysts, setAnalysts] = useState<UserRecord[]>([]);
  const [analystsLoadFailed, setAnalystsLoadFailed] = useState(false);
  const [newSampleAnalystOneId, setNewSampleAnalystOneId] = useState<number | "">("");
  const [newSampleAnalystTwoId, setNewSampleAnalystTwoId] = useState<number | "">("");
  const [confirmingReview, setConfirmingReview] = useState(false);
  const [confirmingDecision, setConfirmingDecision] = useState(false);
  const [frozenReview, setFrozenReview] = useState<FrozenReview | null>(null);
  const [frozenDecision, setFrozenDecision] = useState<FrozenDecision | null>(null);
  const [returningTestOrder, setReturningTestOrder] = useState<TestOrderSummaryDetail | null>(null);
  const [openPathogenDialog, setOpenPathogenDialog] = useState(false);
  const [exporting, setExporting] = useState<"pdf" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [includePhotosInPdf, setIncludePhotosInPdf] = useState(false);
  const [photoReloadCount, setPhotoReloadCount] = useState(0);
  const [samplePhotos, setSamplePhotos] = useState<EvidencePhotoItem[]>([]);
  const [samplePhotosLoaded, setSamplePhotosLoaded] = useState(false);
  const [photosLoadError, setPhotosLoadError] = useState<string | null>(null);

  const [reviewSectionId, setReviewSectionId] = useState<number | "">("");
  const [retentionQuantity, setRetentionQuantity] = useState<string>("");
  const [retentionQuantityUnit, setRetentionQuantityUnit] = useState<string>("");
  const [approvalSectionId, setApprovalSectionId] = useState<number | "">("");
  const [closingSectionId, setClosingSectionId] = useState<number | "">("");
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [investigations, setInvestigations] = useState<OosInvestigationListItemDto[]>([]);
  const [openingInvestigation, setOpeningInvestigation] = useState(false);
  const dialogBusy = useDialogBusyCounter();
  const [openInvestigationError, setOpenInvestigationError] = useState<string | null>(null);
  const [retainedSample, setRetainedSample] = useState<RetainedSampleSummaryDto | null>(null);
  const [retainedLoadError, setRetainedLoadError] = useState<string | null>(null);
  const [openRegisterRetained, setOpenRegisterRetained] = useState(false);
  const canMoveRetention = permissions.includes(PERMISSIONS.RETENTION_MOVE);
  const canViewRetention = permissions.includes(PERMISSIONS.RETENTION_VIEW);

  const reviewableSections = useMemo(
    () => (summary?.sections ?? []).filter((s) => s.canView && s.status === "UnderReview"),
    [summary?.sections]
  );
  const approvableSections = useMemo(
    () => (summary?.sections ?? []).filter((s) => s.canView && s.status === "UnderApproval"),
    [summary?.sections]
  );
  // Available only after another lab has rejected the sample (design.md
  // §5.3) - a lab that itself rejected already shows Status "Rejected",
  // not one of these open statuses, so it's excluded here automatically.
  const closableSections = useMemo(
    () =>
      (summary?.sections ?? []).filter(
        (s) => s.canView && (s.status === "InTesting" || s.status === "UnderReview" || s.status === "UnderApproval")
      ),
    [summary?.sections]
  );
  const rejectingSection = useMemo(
    () => (summary?.sections ?? []).find((s) => s.status === "Rejected"),
    [summary?.sections]
  );

  const translationFor = (code?: string): string | undefined => {
    // Arabic NewSampleRequested ("طُلبت عينة جديدة") does not match the server English sentence ("I request a new sample.").
    if (!code || code === "NewSampleRequested") return undefined;
    return i18n.getResource("ar", "testingWorkspace", `sampleSummary.signatureMeanings.${code}`);
  };

  const effectiveReviewSectionId =
    reviewableSections.length === 1
      ? reviewableSections[0].sectionId
      : reviewSectionId !== ""
      ? Number(reviewSectionId)
      : undefined;

  const effectiveApprovalSectionId =
    approvableSections.length === 1
      ? approvableSections[0].sectionId
      : approvalSectionId !== ""
      ? Number(approvalSectionId)
      : undefined;

  // The section (and decision) is context shown above the recorded statement;
  // it is left out rather than shown as an empty "Section:" label.
  const reviewSectionName = reviewableSections.find((s) => s.sectionId === effectiveReviewSectionId)?.sectionName;
  const decisionSectionName = approvableSections.find((s) => s.sectionId === effectiveApprovalSectionId)?.sectionName;
  // The server lists the waiting replacements the viewer may read; a section review shows its own section's.
  // Split into replacements waiting for QA vs waiting for a Section Head's signature.
  const replacementWarning = (sectionId?: number) => {
    const visible = (summary?.pendingReplacements ?? [])
      .filter((p) => sectionId === undefined || p.sectionId === sectionId);
    const forQa = visible.filter((p) => p.waitingForQa).map((p) => p.isolateNumber);
    const forHead = visible.filter((p) => !p.waitingForQa).map((p) => p.isolateNumber);
    const parts: string[] = [];
    if (forHead.length) parts.push(t("sampleSummary.replacementWaiting", { isolates: forHead.join(", ") }));
    if (forQa.length) parts.push(t("sampleSummary.replacementWaitingForQa", { isolates: forQa.join(", ") }));
    return parts.length ? parts.join(" ") : undefined;
  };

  // The server's answer about each action, with its own reason. The section a review or a decision is for is
  // part of the question, so each has its own.
  const reviewAvailability = useActionAvailability("sample", open && reviewableSections.length > 0 ? sampleId : null, effectiveReviewSectionId);
  const approvalAvailability = useActionAvailability("sample", open && approvableSections.length > 0 ? sampleId : null, effectiveApprovalSectionId);
  const refreshReviewAvailability = reviewAvailability.refresh;
  const refreshApprovalAvailability = approvalAvailability.refresh;

  // Review by exception: the section's exceptions and this reviewer's "Seen" marks, shown while the reviewer may
  // complete the review. The server computes them and holds the marks (see useReviewExceptions).
  const exceptionsEnabled =
    open && sampleId != null && effectiveReviewSectionId != null && reviewAvailability.get("review.complete")?.allowed !== false;
  const exceptions = useReviewExceptions({
    sampleId,
    sectionId: effectiveReviewSectionId,
    enabled: exceptionsEnabled,
    revision: reloadCount,
    loadFailedText: t("reviewExceptions.loadFailed"),
    tickFailedText: t("reviewExceptions.tickFailed")
  });
  const [refusedCount, setRefusedCount] = useState<number | null>(null);
  const [highlightKeys, setHighlightKeys] = useState<ReadonlySet<string>>(new Set());
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const focusNonce = useRef(0);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const exceptionGateReason = !exceptionsEnabled
    ? null
    : exceptions.status === "ready"
    ? exceptions.remaining > 0
      ? t("reviewExceptions.gate.remaining", { left: exceptions.remaining })
      : null
    : exceptions.status === "error"
    ? t("reviewExceptions.gate.error")
    : t("reviewExceptions.gate.loading");
  const exceptionTestOrderIds = useMemo(
    () => (exceptionsEnabled && exceptions.status === "ready" ? new Set(exceptions.items.map((i) => i.testOrderId)) : undefined),
    [exceptionsEnabled, exceptions.status, exceptions.items]
  );

  useEffect(() => {
    const controller = new AbortController();
    if (open && sampleId) {
      setSummary(null);
      setLoadError(null);
      setComment("");
      setDecision("Approve");
      setCertificateRemarks("");
      setSelectedTestOrderIds([]);
      setNewSampleAnalystOneId("");
      setNewSampleAnalystTwoId("");
      setReturningTestOrder(null);
      setReviewSectionId("");
      setApprovalSectionId("");
      setClosingSectionId("");
      setRetentionQuantity("");
      setRetentionQuantityUnit("");
      setIncludePhotosInPdf(false);
      setRefusedCount(null);
      setHighlightKeys(new Set());
      setFocusRequest(null);
      setInvestigations([]);
      setOpenInvestigationError(null);
      oosInvestigationService
        .getForSample(sampleId, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setInvestigations(data);
        })
        .catch(() => {
          if (!controller.signal.aborted) setInvestigations([]);
        });
      SampleSummaryService.getSummary(sampleId, { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          setSummary(data);
          if (data.retentionQuantity != null) {
            setRetentionQuantity(String(data.retentionQuantity));
            setRetentionQuantityUnit(data.retentionQuantityUnit ?? "");
          }
          const rev = (data.sections ?? []).filter((s) => s.canView && s.status === "UnderReview");
          if (rev.length === 1) {
            setReviewSectionId(rev[0].sectionId);
          }
          const app = (data.sections ?? []).filter((s) => s.canView && s.status === "UnderApproval");
          if (app.length === 1) {
            setApprovalSectionId(app[0].sectionId);
            setCertificateRemarks(app[0].certificateRemarks ?? "");
          }
          const closable = (data.sections ?? []).filter(
            (s) => s.canView && (s.status === "InTesting" || s.status === "UnderReview" || s.status === "UnderApproval")
          );
          if (closable.length === 1) {
            setClosingSectionId(closable[0].sectionId);
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setLoadError(e?.response?.data?.message ?? t("sampleSummary.dialog.loadFailed"));
          }
        });
      if (canAssignAnalyst) {
        setAnalystsLoadFailed(false);
        UserService.getEligibleAnalysts()
          .then((data) => { if (!controller.signal.aborted) setAnalysts(data); })
          .catch(() => {
            if (controller.signal.aborted) return;
            setAnalysts([]);
            setAnalystsLoadFailed(true);
          });
      }
      return () => controller.abort();
    }
    return () => controller.abort();
  }, [open, sampleId, canAssignAnalyst, reloadCount]);

  useEffect(() => {
    if (!open || !sampleId) return;
    const controller = new AbortController();
    setSamplePhotosLoaded(false);
    setPhotosLoadError(null);
    void evidencePhotoService.listForSample(sampleId, controller.signal).then((list) => {
      if (controller.signal.aborted) return;
      setSamplePhotos(list);
      setSamplePhotosLoaded(true);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setSamplePhotos([]);
      setPhotosLoadError(t("photos.loadListFailed", { ns: "common" }));
    });
    return () => controller.abort();
  }, [open, sampleId, photoReloadCount, reloadCount, t]);

  useEffect(() => {
    if (!open || !summary || !canViewRetention) {
      setRetainedSample(null);
      setRetainedLoadError(null);
      return;
    }
    setRetainedLoadError(null);
    const controller = new AbortController();
    retentionService
      .getSampleBySampleId(summary.sampleId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRetainedSample(data ?? null);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          const msg = serverMessage(e) ?? getErrorMessage(e, t("loadError", { ns: "retention" }));
          setRetainedSample(null);
          setRetainedLoadError(msg);
          toast.error(msg);
        }
      });
    return () => controller.abort();
  }, [open, summary, canViewRetention, reloadCount, t]);

  const dirty = Boolean(comment || exceptions.hasUnsavedDrafts || decision !== "Approve" ||
    newSampleAnalystOneId !== "" || newSampleAnalystTwoId !== "" ||
    certificateRemarks !== (approvableSections.find((section) => section.sectionId === effectiveApprovalSectionId)?.certificateRemarks ?? "") ||
    retentionQuantity !== (summary?.retentionQuantity == null ? "" : String(summary.retentionQuantity)) ||
    retentionQuantityUnit !== (summary?.retentionQuantityUnit ?? "") ||
    (reviewableSections.length > 1 && reviewSectionId !== "") ||
    (approvableSections.length > 1 && approvalSectionId !== "") ||
    (closableSections.length > 1 && closingSectionId !== ""));

  const handleApprovalSectionChange = (newSectionId: number | "") => {
    setApprovalSectionId(newSectionId);
    if (newSectionId !== "") {
      const sec = approvableSections.find((s) => s.sectionId === newSectionId);
      setCertificateRemarks(sec?.certificateRemarks ?? "");
    } else {
      setCertificateRemarks("");
    }
  };

  // Re-pre-check the retest checklist toward whichever tests are actually
  // non-conforming whenever the decision switches to a retest flavor (or
  // the summary first loads) - the Section Head can still freely adjust it.
  useEffect(() => {
    if (!summary) return;
    if (decision !== "RetestRetainedSample" && decision !== "NewSampleRequest") return;
    const nonPassing = summary.testOrders
      .filter((t) => !t.isSuperseded && (effectiveApprovalSectionId == null || t.sectionId === effectiveApprovalSectionId) && isTestOrderNonPassing(t))
      .map((t) => t.testOrderId);
    setSelectedTestOrderIds(nonPassing);
  }, [decision, summary, effectiveApprovalSectionId]);

  const handleCloseTestingSuccess = async () => {
    setConfirmingClose(false);
    if (!sampleId) return;
    noteOwnSave("sample", sampleId);
    const updated = await SampleSummaryService.getSummary(sampleId);
    setSummary(updated);
    refreshReviewAvailability();
    refreshApprovalAvailability();
  };

  const handleReturnConfirm = async (reason?: string) => {
    if (!sampleId || !returningTestOrder) return;
    await SampleSummaryService.returnTestToAnalyst(sampleId, returningTestOrder.testOrderId, reason);
    noteOwnSave("sample", sampleId);
    setReturningTestOrder(null);
    const updated = await SampleSummaryService.getSummary(sampleId);
    setSummary(updated);
  };

  const showUnseenExceptions = async () => {
    const fresh = await exceptions.reload();
    const unseen = groupExceptions(fresh?.exceptions ?? []).flatMap((g) => g.items).filter((i) => !i.seen);
    setHighlightKeys(new Set(unseen.map((i) => i.key)));
    setRefusedCount(unseen.length);
    if (unseen.length > 0) {
      focusNonce.current += 1;
      setFocusRequest({ key: unseen[0].key, nonce: focusNonce.current });
    }
    setConfirmingReview(false);
  };

  // Closing with a typed but unsaved exception comment asks first: the comment would be lost.
  const requestClose = () => {
    if (exceptions.hasUnsavedDrafts) setConfirmingDiscard(true);
    else onClose();
  };

  const openReviewSignature = () => {
    if (!summary || !sampleId) return;
    const activeSec = reviewableSections.find((s) => s.sectionId === effectiveReviewSectionId);
    const retentionCheck = reviewAvailability.get("review.complete")?.retention;
    const showRetention = retentionCheck
      ? retentionCheck.code !== "Sample.RetentionNotApplicable" && retentionCheck.code !== "Sample.RetentionAlreadyInUse"
      : isRawMaterialPhyschemReview(summary.category, activeSec?.sectionCode);
    setFrozenReview({
      sampleId,
      referenceNumber: summary.referenceNumber,
      displayName: summary.displayName,
      sectionId: effectiveReviewSectionId,
      sectionName: reviewSectionName,
      showRetention,
      retentionQuantity: showRetention && retentionQuantity ? Number(retentionQuantity) : undefined,
      retentionQuantityUnit: showRetention && retentionQuantityUnit ? retentionQuantityUnit : undefined,
      sampleVersion: showRetention && summary.version != null ? summary.version : undefined,
      comment: comment.trim(),
      meaningStatement: summary.reviewSignature?.meaningText ?? "",
      meaningCode: summary.reviewSignature?.meaning
    });
    setConfirmingReview(true);
  };

  const openDecisionSignature = () => {
    if (!summary || !sampleId || !decision) return;
    const analystNames = decision === "NewSampleRequest"
      ? [newSampleAnalystOneId, newSampleAnalystTwoId]
          .filter((id): id is number => id !== "")
          .map((id) => analysts.find((a) => a.id === id)?.fullName)
          .filter((n): n is string => Boolean(n))
      : [];
    setFrozenDecision({
      sampleId,
      referenceNumber: summary.referenceNumber,
      displayName: summary.displayName,
      sectionId: effectiveApprovalSectionId,
      sectionName: decisionSectionName,
      decision,
      certificateRemarks: decision === "Approve" ? certificateRemarks.trim() : "",
      selectedTestOrderIds: decision === "RetestRetainedSample" || decision === "NewSampleRequest" ? [...selectedTestOrderIds] : [],
      analystOneId: decision === "NewSampleRequest" && newSampleAnalystOneId !== "" ? newSampleAnalystOneId : undefined,
      analystTwoId: decision === "NewSampleRequest" && newSampleAnalystTwoId !== "" ? newSampleAnalystTwoId : undefined,
      analystNames,
      comment: comment.trim(),
      meaningStatement: summary.decisionSignatures?.[decision]?.meaningText ?? "",
      meaningCode: summary.decisionSignatures?.[decision]?.meaning
    });
    setConfirmingDecision(true);
  };

  const handleReviewConfirm = async (password: string) => {
    const snap = frozenReview;
    if (!snap) return;
    if (snap.showRetention && (snap.retentionQuantity == null || !snap.retentionQuantityUnit)) {
      return;
    }
    try {
      const reviewArgs: Parameters<typeof SampleSummaryService.completeReview> = [
        snap.sampleId,
        password,
        snap.comment || undefined,
        snap.sectionId,
        snap.showRetention ? snap.retentionQuantity : undefined,
        snap.showRetention ? snap.retentionQuantityUnit : undefined
      ];
      if (snap.showRetention && snap.sampleVersion != null) reviewArgs[6] = snap.sampleVersion;
      await SampleSummaryService.completeReview(...reviewArgs);
      noteOwnSave("sample", snap.sampleId);
    } catch (e) {
      // The server found exceptions this reviewer has not seen (one was added since the list was read). Show the
      // fresh list with the unseen ones marked, instead of the server's sentence with its keys.
      if (hasServerErrorCodePrefix(e, "Review.ExceptionsNotSeen")) {
        await showUnseenExceptions();
        return;
      }
      throw e;
    } finally {
      refreshReviewAvailability();
    }
    setConfirmingReview(false);
    setFrozenReview(null);
    onClose();
  };

  const handleDecisionConfirm = async (password: string) => {
    const snap = frozenDecision;
    if (!snap) return;
    const isRetestDecision = snap.decision === "RetestRetainedSample" || snap.decision === "NewSampleRequest";
    try {
      await SampleSummaryService.decideApproval(
        snap.sampleId, password, snap.decision, snap.comment || undefined,
        snap.decision === "Approve" ? (snap.certificateRemarks || undefined) : undefined,
        isRetestDecision ? snap.selectedTestOrderIds : undefined,
        snap.decision === "NewSampleRequest" ? snap.analystOneId : undefined,
        snap.decision === "NewSampleRequest" ? snap.analystTwoId : undefined,
        snap.sectionId
      );
      noteOwnSave("sample", snap.sampleId);
    } finally {
      refreshApprovalAvailability();
    }
    setConfirmingDecision(false);
    setFrozenDecision(null);
    onClose();
  };

  // Only when one of the viewer's own sections is waiting - the sample can be under review while none of
  // them is. Whether the viewer may act is the server's answer (the availability below), not a local guess.
  const canReview = reviewableSections.length > 0;
  const canApprove = approvableSections.length > 0;
  // Close testing (design.md §5.3): another lab already rejected the
  // sample and the viewer's own lab still has open work. Permission-gated here
  // in addition to the backend's own enforcement, matching the review/
  // approval buttons above.
  const canCloseTesting =
    summary?.overallStatus === "Rejected" &&
    closableSections.length > 0 &&
    permissions.includes(PERMISSIONS.SAMPLES_APPROVE);
  const effectiveClosingSectionId =
    closableSections.length === 1 ? closableSections[0].sectionId : closingSectionId !== "" ? Number(closingSectionId) : undefined;
  const closingSection = closableSections.find((s) => s.sectionId === effectiveClosingSectionId);

  const sectionInvestigations = useMemo(() => {
    if (effectiveApprovalSectionId == null) return investigations;
    return investigations.filter((i) => i.sectionId === effectiveApprovalSectionId);
  }, [investigations, effectiveApprovalSectionId]);

  // Never change the choice while the signature window is open; once closed, clear it rather than
  // silently falling back to Approve.
  useEffect(() => {
    if (confirmingDecision) return;
    if (decision === "RetestRetainedSample") {
      const entry = approvalAvailability.get("approval.retestRetainedSample");
      if (entry && !entry.allowed) setDecision("");
    } else if (decision === "NewSampleRequest") {
      const entry = approvalAvailability.get("approval.newSampleRequest");
      if (entry && !entry.allowed) setDecision("");
    }
  }, [approvalAvailability, decision, confirmingDecision]);

  const handleOpenInvestigation = async () => {
    if (!sampleId || effectiveApprovalSectionId == null) return;
    setOpeningInvestigation(true);
    setOpenInvestigationError(null);
    try {
      const ver = await SampleSummaryService.getSampleVersion(sampleId);
      if (ver == null) {
        setOpenInvestigationError("Unable to determine sample version.");
        return;
      }
      const opened = await oosInvestigationService.openManually(sampleId, effectiveApprovalSectionId, ver);
      toast.success(opened.number);
      const updated = await oosInvestigationService.getForSample(sampleId).catch(() => []);
      setInvestigations(updated);
      refreshApprovalAvailability();
    } catch (e) {
      const msg = serverMessage(e) ?? "Failed to open investigation.";
      setOpenInvestigationError(msg);
      toast.error(msg);
    } finally {
      setOpeningInvestigation(false);
    }
  };

  const handleExport = async (format: "pdf") => {
    if (!sampleId || !summary) return;
    setExporting(format);
    setExportError(null);
    try {
      await SampleSummaryService.exportPdf(sampleId, summary.referenceNumber, includePhotosInPdf);
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } } | null)?.response?.data?.message;
      setExportError(msg ?? t("sampleSummary.dialog.exportFailed"));
    } finally {
      setExporting(null);
    }
  };

  // Live overall status across all tests (shared with the receiving pilot, so the two cannot disagree)
  const overallStatus = useMemo(() => liveOverallStatus(summary), [summary]);

  // COA is only meaningful once the sample has a final disposition
  // (Approved or Rejected - matches SampleCoaPage.tsx's own gate) and
  // there's something to report: either per-location results (Water/EM/
  // After Cleaning) for the matrix layout, or plain single-value results
  // (Product/RM/PM) for the simple layout. For an OOS origin/intermediate
  // sample resolved via retest propagation, "something to report" comes
  // from the pulled-through resolving retest's results (see
  // SampleSummaryService.ResolveEffectiveTestOrdersAsync), not this
  // sample's own now-superseded TestOrders.
  const coaEligible = useMemo(() => {
    if (!summary) return false;
    const hasResults =
      summary.certificate.sample.matrix !== null || summary.certificate.sample.simple !== null;
    if (!hasResults) return false;

    // Single-section sample (sections <= 1): combinedCoaAvailable already
    // covers "no lab still open" (Approved or Rejected sample.Status), the
    // same rule this used to re-derive from status locally.
    if (!summary.sections || summary.sections.length <= 1) {
      return summary.combinedCoaAvailable;
    }

    // Multi-section sample: available if Combined is eligible (every
    // requested lab final - design.md §5.5, D10: a rejected sample
    // qualifies too, not just an all-Approved one) or any single section
    // is itself eligible (2b).
    const isCombinedEligible = Boolean(summary.allSectionsVisible && summary.combinedCoaAvailable);
    const hasEligibleSection = summary.sections.some((s) => s.canView && s.coaAvailable);
    return isCombinedEligible || hasEligibleSection;
  }, [summary]);

  const isBusy = openingInvestigation || dialogBusy.busy || exceptions.pending.size > 0;

  return (
    <>
      <FloatingDialog
        open={open && !confirmingReview && !confirmingDecision}
        busy={isBusy}
        title={t("sampleSummary.dialog.title")}
        onClose={() => { if (!isBusy) requestClose(); }}
      >
        <DialogBusyContext.Provider value={dialogBusy.contextValue}>
        <DialogBusyStateContext.Provider value={isBusy}>
        {open && summary?.sampleId === sampleId && (
          <RecordChangedBanner type="sample" id={sampleId} dirty={dirty} onReload={() => {
            setReloadCount((count) => count + 1);
            refreshReviewAvailability();
            refreshApprovalAvailability();
          }} />
        )}
        {loadError && <Alert severity="error" sx={{ mb: 2 }}>{loadError}</Alert>}
        {!summary && !loadError && <DialogBodySkeleton blocks={6} blockHeight={64} />}
        {summary && (
          <Stack spacing={3} sx={{ minWidth: { md: 840 } }}>
            {open && <IdentificationRequirements sampleId={summary.sampleId} revision={reloadCount} />}
            {/* Header Description & Export Actions */}
            <Box
              sx={{
                display: "flex",
                flexDirection: { xs: "column", sm: "row" },
                justifyContent: "space-between",
                alignItems: { xs: "flex-start", sm: "center" },
                gap: 1.5,
                pb: 0.5
              }}
            >
              <Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5, flexWrap: "wrap" }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
                    {t("sampleSummary.dialog.overallStatus")}
                  </Typography>
                  <StatusBadge status={summary.overallStatus} />
                  {(summary.allSectionsVisible === false ||
                    summary.timeline.some((e) => e.detailsHidden) ||
                    (summary.hiddenSignatureCount ?? 0) > 0 ||
                    (summary.hiddenUnlinkedSignatureCount ?? 0) > 0) && (
                    <Chip
                      size="small"
                      variant="outlined"
                      icon={<VisibilityOffOutlinedIcon sx={{ fontSize: "14px !important" }} />}
                      label={t("sampleSummary.dialog.partialView")}
                    />
                  )}
                  {summary.manualEntryCount != null && summary.manualEntryCount > 0 && (
                    <Chip
                      size="small"
                      color="warning"
                      variant="outlined"
                      label={t("review.manualEntriesCount", { ns: "instruments", count: summary.manualEntryCount })}
                    />
                  )}
                </Stack>
                <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                  {t("sampleSummary.dialog.subtitle")}
                </Typography>
              </Box>
              <Stack useFlexGap direction="row" spacing={1} sx={{ flexShrink: 0, flexWrap: "wrap", gap: 1 }}>
                {exportError && <Alert severity="error" sx={{ py: 0, px: 1 }}>{exportError}</Alert>}
                {summary.testOrders.some((t) => t.usesSharedTsb) && (
                <Button
                  variant="contained"
                  size="small"
                  startIcon={<ScienceOutlinedIcon />}
                  onClick={() => setOpenPathogenDialog(true)}
                  sx={{
                    bgcolor: brandColors.sectionTitle,
                    color: "common.white",
                    fontWeight: 700,
                    fontSize: 12,
                    "&:hover": { bgcolor: brandColors.pageTitle }
                  }}
                >
                  {t("sampleSummary.dialog.openPathogenWorkflow")}
                </Button>
                )}
                <PrintLabelButton
                  target={{
                    entityType: "Sample",
                    entityId: summary.sampleId,
                    code: summary.referenceNumber,
                    displayName: summary.displayName || summary.referenceNumber
                  }}
                />
                {canMoveRetention && !retainedSample && (
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={() => setOpenRegisterRetained(true)}
                    sx={{ borderColor: "divider", color: "text.secondary" }}
                  >
                    {t("registerPortion.action", { ns: "retention" })}
                  </Button>
                )}
                <Button
                  component={Link}
                  to={`/samples/${sampleId}/report`}
                  target="_blank"
                  rel="noopener"
                  variant="outlined"
                  size="small"
                  startIcon={<PrintIcon />}
                  sx={{ borderColor: "divider", color: "text.secondary" }}
                >
                  {t("sampleSummary.dialog.printableReport")}
                </Button>
                {coaEligible && (
                  <Button
                    component={Link}
                    to={`/samples/${sampleId}/coa`}
                    target="_blank"
                    rel="noopener"
                    variant="outlined"
                    size="small"
                    startIcon={<FactCheckOutlinedIcon />}
                    sx={{ borderColor: "divider", color: "text.secondary" }}
                  >
                    {t("sampleSummary.dialog.viewCoa")}
                  </Button>
                )}
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={includePhotosInPdf}
                      onChange={(e) => setIncludePhotosInPdf(e.target.checked)}
                    />
                  }
                  label={t("photos.includePhotosInPdf", { ns: "common" })}
                  sx={{ mr: 0.5 }}
                />
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<PictureAsPdfIcon />}
                  disabled={!!exporting}
                  onClick={() => handleExport("pdf")}
                  sx={{ borderColor: "divider", color: "text.secondary" }}
                >
                  {exporting === "pdf" ? t("sampleSummary.dialog.exporting") : t("sampleSummary.dialog.exportPdf")}
                </Button>
              </Stack>
            </Box>

            <SampleStabilityChip stability={summary.stability} />
            {retainedLoadError && (
              <Alert severity="warning" role="alert">
                {retainedLoadError}
              </Alert>
            )}
            {retainedSample && (
              <Chip
                size="small"
                component={Link}
                to={`/retention/samples/${retainedSample.id}`}
                clickable
                label={t("registerPortion.chip", {
                  ns: "retention",
                  number: retainedSample.number,
                  remaining: retainedSample.remainingQuantity,
                  unit: retainedSample.unit
                })}
                sx={(tTheme) => ({
                  alignSelf: "flex-start",
                  bgcolor: tTheme.custom.status.info.bg,
                  color: tTheme.custom.status.info.text,
                  border: 1,
                  borderColor: tTheme.custom.status.info.border
                })}
              />
            )}
            {/* Laboratory Sections Chips */}
            {summary.sections && summary.sections.length > 0 && (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
                    {t("sampleSummary.dialog.sectionsLabel")}
                  </Typography>
                  {summary.sections.map((sec) => (
                    <Chip
                      key={sec.sectionId}
                      size="small"
                      label={`${sec.sectionName}: ${t(`sampleSummary.sectionStatus.${sec.status}`, { defaultValue: formatSectionStatus(sec.status) })}`}
                      variant={sec.canView ? "filled" : "outlined"}
                      sx={{
                        fontSize: 12,
                        fontWeight: 600,
                        ...(!sec.canView ? { color: "text.secondary", borderColor: "divider" } : {})
                      }}
                    />
                  ))}
                </Box>
                {/* Closed section detail (design.md §5.3) - who closed it,
                    when, and the required reason (default "Sample rejected
                    by <lab>", but freely editable by the closer). */}
                {summary.sections
                  .filter((sec) => sec.status === "Closed" && sec.canView)
                  .map((sec) => (
                    <Typography key={`closed-${sec.sectionId}`} sx={{ fontSize: 12, color: "text.secondary", pl: 0.5 }}>
                      <Trans
                        i18nKey="sampleSummary.dialog.closedBySection"
                        ns="testingWorkspace"
                        values={{ section: sec.sectionName, closedBy: sec.closedByName ?? "—", date: formatDate(sec.closedAt) }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                      {sec.closeReason ? `: ${sec.closeReason}` : ""}
                    </Typography>
                  ))}
              </Box>
            )}

            {/* 1. Sample Identity */}
            <SignatureRequestNotice requests={summary.waitingRequests} />
            {!canApprove && investigations.length > 0 && (
              <OosBanner investigations={investigations} />
            )}
            <SampleIdentityCard summary={summary} />

            {/* Workflow History - horizontal, right under Sample Identity so
                the sample's lifecycle is visible at a glance, above
                Approval & Signatures */}
            <WorkflowHistoryStrip summary={summary} />

            {/* Preparation (if available) */}
            {summary.preparation && <SamplePreparationCard preparation={summary.preparation} />}

            {/* 2. Test Results */}
            {photosLoadError && (
              <Alert severity="warning" role="status">
                {photosLoadError}
              </Alert>
            )}
            {exceptionsEnabled && (
              <ReviewExceptionsPanel
                state={exceptions}
                highlightKeys={highlightKeys}
                refusedCount={refusedCount}
                focusRequest={focusRequest}
              />
            )}
            <TestResultsSection
              exceptionTestOrderIds={exceptionTestOrderIds}
              testOrders={summary.testOrders}
              showSop={summary.itemId != null}
              labTimeZoneId={summary.labTimeZoneId}
              sopCaptureStartDateUtc={summary.sopCaptureStartDateUtc}
              overallStatus={overallStatus}
              sampleStatus={summary.status}
              sections={summary.sections}
              samplePhotos={samplePhotosLoaded ? samplePhotos : undefined}
              onPhotosChanged={() => setPhotoReloadCount((count) => count + 1)}
              onReturnTest={(order) => setReturningTestOrder(order)}
            />

            {/* 3. Approval & Electronic Signatures */}
            <ApprovalSignaturesCard
              summary={summary}
              canReview={!!canReview}
              reviewBlockedReason={exceptionGateReason}
              reviewAvailability={reviewAvailability}
              approvalAvailability={approvalAvailability}
              canApprove={!!canApprove}
              comment={comment}
              setComment={setComment}
              decision={decision}
              setDecision={setDecision}
              certificateRemarks={certificateRemarks}
              setCertificateRemarks={setCertificateRemarks}
              selectedTestOrderIds={selectedTestOrderIds}
              setSelectedTestOrderIds={setSelectedTestOrderIds}
              analysts={analysts}
              analystsLoadFailed={analystsLoadFailed}
              newSampleAnalystOneId={newSampleAnalystOneId}
              setNewSampleAnalystOneId={setNewSampleAnalystOneId}
              newSampleAnalystTwoId={newSampleAnalystTwoId}
              setNewSampleAnalystTwoId={setNewSampleAnalystTwoId}
              onReviewClick={openReviewSignature}
              onApproveClick={openDecisionSignature}
              reviewableSections={reviewableSections}
              reviewSectionId={reviewSectionId}
              onReviewSectionChange={setReviewSectionId}
              retentionQuantity={retentionQuantity}
              setRetentionQuantity={setRetentionQuantity}
              retentionQuantityUnit={retentionQuantityUnit}
              setRetentionQuantityUnit={setRetentionQuantityUnit}
              approvableSections={approvableSections}
              approvalSectionId={approvalSectionId}
              onApprovalSectionChange={handleApprovalSectionChange}
              effectiveApprovalSectionId={effectiveApprovalSectionId}
              canCloseTesting={!!canCloseTesting}
              closableSections={closableSections}
              closingSectionId={closingSectionId}
              onClosingSectionChange={setClosingSectionId}
              onCloseTestingClick={() => setConfirmingClose(true)}
              oosInvestigations={sectionInvestigations}
              canOpenInvestigation={
                permissions.includes(PERMISSIONS.OOS_MANAGE) && effectiveApprovalSectionId != null
              }
              openingInvestigation={openingInvestigation}
              openInvestigationError={openInvestigationError}
              onOpenInvestigation={() => void handleOpenInvestigation()}
            />

            {/* 4. Full-Width Open Printable Report / View COA Buttons */}
            <Box sx={{ pt: 1 }}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <Button
                  component={Link}
                  to={`/samples/${sampleId}/report`}
                  target="_blank"
                  rel="noopener"
                  variant="contained"
                  fullWidth
                  size="large"
                  startIcon={<PrintIcon />}
                  sx={{
                    bgcolor: brandColors.sectionTitle,
                    py: 1.25,
                    fontWeight: 600,
                    fontSize: 14,
                    "&:hover": { bgcolor: brandColors.pageTitle }
                  }}
                >
                  {t("sampleSummary.dialog.openPrintableReport")}
                </Button>
                {coaEligible && (
                  <Button
                    component={Link}
                    to={`/samples/${sampleId}/coa`}
                    target="_blank"
                    rel="noopener"
                    variant="outlined"
                    fullWidth
                    size="large"
                    startIcon={<FactCheckOutlinedIcon />}
                    sx={{
                      py: 1.25,
                      fontWeight: 600,
                      fontSize: 14,
                      borderColor: brandColors.sectionTitle,
                      color: brandColors.sectionTitle
                    }}
                  >
                    {t("sampleSummary.dialog.viewCertificateOfAnalysis")}
                  </Button>
                )}
              </Stack>
            </Box>

            {/* 5. Controlled Document Footer Information */}
            <Box
              sx={{
                textAlign: "center",
                py: 1,
                borderTop: "1px solid",
                borderColor: "divider",
                color: "text.secondary"
              }}
            >
              <Typography sx={{ fontSize: 12 }}>
                <Trans
                  i18nKey="sampleSummary.dialog.footer"
                  ns="testingWorkspace"
                  values={{ ref: summary.referenceNumber, status: summary.status }}
                  components={{ strong: <strong />, ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
            </Box>
          </Stack>
        )}
        </DialogBusyStateContext.Provider>
        </DialogBusyContext.Provider>
      </FloatingDialog>

      <ConfirmationDialog
        open={confirmingDiscard}
        destructive
        title={t("reviewExceptions.discardTitle")}
        message={t("reviewExceptions.discardMessage")}
        confirmText={t("reviewExceptions.discardConfirm")}
        onCancel={() => setConfirmingDiscard(false)}
        onConfirm={() => {
          setConfirmingDiscard(false);
          exceptions.discardDrafts();
          onClose();
        }}
      />

      {/* Return to Analyst Reason Dialog */}
      {returningTestOrder && (
        <ReturnToAnalystDialog
          open={Boolean(returningTestOrder)}
          testCode={returningTestOrder.testCode}
          testDisplayName={returningTestOrder.testDisplayName}
          onCancel={() => setReturningTestOrder(null)}
          onConfirm={handleReturnConfirm}
        />
      )}

      {/* Signature Confirmation Dialogs */}
      {frozenReview && (
        <SignatureDialog
          open={confirmingReview}
          stepName={t("signature.reviewStep")}
          confirmLabel={t("signature.reviewConfirm")}
          details={{
            facts: [
              { label: t("signature.sample"), value: frozenReview.referenceNumber },
              ...(frozenReview.displayName ? [{ label: t("signature.item"), value: frozenReview.displayName }] : []),
              ...(frozenReview.sectionName ? [{ label: t("signature.section"), value: frozenReview.sectionName }] : []),
              ...(frozenReview.showRetention && frozenReview.retentionQuantity != null && frozenReview.retentionQuantityUnit
                ? [{ label: t("signature.retentionQuantity"), value: `${frozenReview.retentionQuantity} ${frozenReview.retentionQuantityUnit}` }]
                : []),
              ...(frozenReview.comment ? [{ label: t("signature.comment"), value: frozenReview.comment }] : [])
            ]
          }}
          warning={replacementWarning(frozenReview.sectionId)}
          meaningStatement={frozenReview.meaningStatement}
          meaningStatementTranslation={translationFor(frozenReview.meaningCode)}
          onCancel={() => { setConfirmingReview(false); setFrozenReview(null); }}
          onConfirm={handleReviewConfirm}
        />
      )}
      {frozenDecision && (
        <SignatureDialog
          open={confirmingDecision}
          stepName={t("signature.decisionStep")}
          confirmLabel={t("signature.decisionConfirm")}
          confirmColor={frozenDecision.decision === "Reject" ? "error" : "primary"}
          details={{
            facts: [
              { label: t("signature.sample"), value: frozenDecision.referenceNumber },
              ...(frozenDecision.displayName ? [{ label: t("signature.item"), value: frozenDecision.displayName }] : []),
              ...(frozenDecision.sectionName ? [{ label: t("signature.section"), value: frozenDecision.sectionName }] : []),
              { label: t("signature.decision"), value: t(`sampleSummary.decisions.${frozenDecision.decision}`) },
              ...(frozenDecision.decision === "Approve" && frozenDecision.certificateRemarks
                ? [{ label: t("signature.certificateRemarks"), value: frozenDecision.certificateRemarks }]
                : []),
              ...((frozenDecision.decision === "RetestRetainedSample" || frozenDecision.decision === "NewSampleRequest") && frozenDecision.selectedTestOrderIds.length > 0
                ? [{ label: t("signature.selectedTests"), value: String(frozenDecision.selectedTestOrderIds.length) }]
                : []),
              ...(frozenDecision.decision === "NewSampleRequest" && frozenDecision.analystNames.length > 0
                ? [{ label: t("signature.analysts"), value: frozenDecision.analystNames.join(", ") }]
                : []),
              ...(frozenDecision.comment ? [{ label: t("signature.comment"), value: frozenDecision.comment }] : [])
            ]
          }}
          warning={replacementWarning()}
          meaningStatement={frozenDecision.meaningStatement}
          meaningStatementTranslation={translationFor(frozenDecision.meaningCode)}
          onCancel={() => { setConfirmingDecision(false); setFrozenDecision(null); }}
          onConfirm={handleDecisionConfirm}
        />
      )}

      {/* Close Testing Dialog (design.md §5.3) */}
      <CloseTestingDialog
        open={confirmingClose}
        sampleId={sampleId}
        sampleReference={summary?.referenceNumber}
        sampleName={summary?.displayName}
        sectionId={effectiveClosingSectionId ?? null}
        sectionName={closingSection?.sectionName}
        rejectingLabName={rejectingSection?.sectionName}
        onClose={() => setConfirmingClose(false)}
        onSuccess={handleCloseTestingSuccess}
      />

      {/* Pathogen Testing Session Workspace Dialog */}
      <PathogenSessionDialog
        open={openPathogenDialog}
        sampleId={sampleId}
        labTimeZoneId={summary?.labTimeZoneId}
        sampleStatus={summary?.status}
        onClose={() => setOpenPathogenDialog(false)}
        onSessionCompleted={() => {
          setOpenPathogenDialog(false);
          if (sampleId) {
            SampleSummaryService.getSummary(sampleId).then(setSummary);
          }
        }}
      />

      {summary && (
        <RegisterRetainedPortionDialog
          open={openRegisterRetained}
          sampleId={summary.sampleId}
          sampleRef={summary.referenceNumber}
          sections={summary.sections ?? []}
          onClose={() => setOpenRegisterRetained(false)}
          onSuccess={() => {
            setOpenRegisterRetained(false);
            setReloadCount((count) => count + 1);
          }}
        />
      )}
    </>
  );
}
