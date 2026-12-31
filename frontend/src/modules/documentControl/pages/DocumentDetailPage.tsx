import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { DirectionalIcon } from "../../../components/DirectionalIcon";
import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate, useSearchParams, Link as RouterLink } from "react-router-dom";
import { Alert, Box, Button, Chip, CircularProgress, Link, MenuItem, Tab, Tabs, TextField, Typography, useMediaQuery, useTheme, Breadcrumbs } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { toast } from "sonner";

import { useTranslation } from "../../../i18n";
import { useAuth } from "../../../contexts/AuthContext";
import { useTrackRecent } from "../../navigation/useTrackRecent";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { RecordChangedBanner } from "../../../components/RecordChangedBanner";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { LabPage } from "../../../components/lab";
import { StatusBadge } from "../../../components/StatusBadge";
import type { RegisterRowAction } from "../../../components/lab/table/registerTypes";
import { noteOwnSave } from "../../../hooks/useRecordChanged";
import { statusLabel } from "../../../theme/statusTokens";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { documentControlService } from "../services/documentControlService";
import { documentReviewService } from "../services/documentReviewService";
import { documentApprovalService } from "../services/documentApprovalService";
import { periodicReviewService } from "../services/periodicReviewService";
import { documentRevisionService } from "../services/documentRevisionService";
import { ControlledPdfViewer } from "../components/ControlledPdfViewer";
import { DualPdfComparisonViewer } from "../components/DualPdfComparisonViewer";
import { FileUploadDialog } from "../components/FileUploadDialog";
import { DraftMetadataDialog } from "../components/DraftMetadataDialog";
import { VoidDocumentDialog } from "../components/VoidDocumentDialog";
import { CancelDraftDialog } from "../components/CancelDraftDialog";
import { AssignmentDialog } from "../components/AssignmentDialog";
import { SubmitForReviewDialog } from "../components/SubmitForReviewDialog";
import { TechnicalReviewDialog } from "../components/TechnicalReviewDialog";
import { CreateRevisionDialog } from "../components/CreateRevisionDialog";
import { RevisionImpactAssessmentDialog } from "../components/RevisionImpactAssessmentDialog";
import { RevisionChangeItemsDialog } from "../components/RevisionChangeItemsDialog";
import { AssignApproverDialog } from "../components/AssignApproverDialog";
import { ApprovalWorkspaceDialog } from "../components/ApprovalWorkspaceDialog";
import { PeriodicReviewWorkspaceDialog } from "../components/PeriodicReviewWorkspaceDialog";
import { DocumentTab, type ReadinessLine } from "../record/DocumentTab";
import { RevisionsTab } from "../record/RevisionsTab";
import { WorkflowTab } from "../record/WorkflowTab";
import { HistoryTab, type AuditState } from "../record/HistoryTab";
import { RecordStrip } from "../record/RecordStrip";
import type { RecordStep } from "../record/StepStrip";
import type { FileActions } from "../record/RevisionFiles";
import { activeFile, openReviewTask, pendingApprovalTask, recordRevisions, type RecordRevisions } from "../record/recordModel";
import type {
  DocumentApprovalTaskDto,
  DocumentMasterDto,
  DocumentReviewTaskDto,
  ElectronicSignatureDto,
  PeriodicReviewTaskDto
} from "../types/documentControlTypes";

const TABS = ["document", "revisions", "workflow", "history"] as const;
type RecordTab = (typeof TABS)[number];

// Each part fails on its own; null means it could not be loaded, which is never shown as "none".
interface Parts {
  reviews: DocumentReviewTaskDto[] | null;
  approvals: DocumentApprovalTaskDto[] | null;
  periodic: PeriodicReviewTaskDto[] | null;
}

type OpenWindow =
  | "upload" | "metadata" | "void" | "cancel" | "assignment" | "submit"
  | "createRevision" | "impact" | "changeItems" | "assignApprover" | null;

interface ViewerFile {
  fileId: number;
  fileName: string;
  revision: string;
  status: string;
}

export function DocumentDetailPage() {
  const { t } = useTranslation("documentControl");
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { role, userId } = useAuth();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: RecordTab = TABS.find((key) => key === searchParams.get("tab")) ?? "document";

  const [document, setDocument] = useState<DocumentMasterDto | null>(null);
  useTrackRecent("document", document?.id);
  const [error, setError] = useState<string | null>(null);
  const [parts, setParts] = useState<Parts>({ reviews: [], approvals: [], periodic: [] });
  const [audit, setAudit] = useState<AuditState>({ kind: "loading" });
  const [signature, setSignature] = useState<ElectronicSignatureDto | null>(null);
  const [impactState, setImpactState] = useState<boolean | null>(null);
  const [findingCount, setFindingCount] = useState<{ open: number; total: number } | null>(null);
  useBreadcrumb(document ? [document.companyDocumentCode, document.title].filter(Boolean).join(" ") : error ? t("detail.unavailable") : null, false, true);

  const [openWindow, setOpenWindow] = useState<OpenWindow>(null);
  // The submit window stays open under the windows its checklist links to.
  const [submitOpen, setSubmitOpen] = useState(false);
  const [checkKey, setCheckKey] = useState(0);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [reviewTask, setReviewTask] = useState<DocumentReviewTaskDto | null>(null);
  const [approvalTaskId, setApprovalTaskId] = useState<number | null>(null);
  const [periodicTaskId, setPeriodicTaskId] = useState<number | null>(null);
  const [originatingTaskId, setOriginatingTaskId] = useState<number | undefined>(undefined);
  const [assignmentToRemove, setAssignmentToRemove] = useState<number | null>(null);

  // Only the answer to the newest load is shown.
  const loadRef = useRef(0);
  // Counts the loads shown: a fresh record clears the "changed by someone else" banner.
  const [shownLoad, setShownLoad] = useState(0);

  const fetchDocument = useCallback(async () => {
    if (!id) return;
    const load = ++loadRef.current;
    const stale = () => load !== loadRef.current;
    setError(null);

    let data: DocumentMasterDto;
    try {
      data = await documentControlService.getById(Number(id));
    } catch (err: unknown) {
      if (!stale()) setError(getErrorMessage(err, t("detail.loadError")));
      return;
    }
    if (stale()) return;
    setDocument(data);
    setShownLoad(load);

    const revisions = recordRevisions(data);
    const target = revisions.current;
    const orNull = <T,>(request: Promise<T[]>) =>
      request.then((rows) => (Array.isArray(rows) ? rows : [])).catch(() => null);

    const [periodic, reviews, approvals] = await Promise.all([
      orNull(periodicReviewService.getMasterHistory(Number(id))),
      target ? orNull(documentReviewService.getReviewTasksByRevisionId(target.id)) : Promise.resolve([]),
      target ? orNull(documentApprovalService.getApprovalTasks({ revisionId: target.id })) : Promise.resolve([])
    ]);
    if (stale()) return;
    setParts({ periodic, reviews, approvals });
  }, [id, t]);

  const auditRef = useRef(0);
  const fetchAudit = useCallback(async () => {
    if (!id) return;
    // A late answer for the document left behind must not replace this one's history.
    const load = ++auditRef.current;
    setAudit({ kind: "loading" });
    try {
      const logs = await documentControlService.getDocumentAudit(Number(id));
      if (load === auditRef.current) setAudit({ kind: "ready", logs: Array.isArray(logs) ? logs : [] });
    } catch (err: unknown) {
      if (load !== auditRef.current) return;
      const status = (err as { response?: { status?: number } }).response?.status;
      setAudit(status === 403 ? { kind: "refused", reason: serverMessage(err) ?? "" } : { kind: "failed" });
    }
  }, [id]);

  useEffect(() => {
    setDocument(null);
    setParts({ reviews: [], approvals: [], periodic: [] });
    void fetchDocument();
    void fetchAudit();
  }, [fetchDocument, fetchAudit]);

  const reload = useCallback(() => {
    void fetchDocument();
    void fetchAudit();
  }, [fetchDocument, fetchAudit]);

  // Called after this tab saved something on the document: marks the save as our own so the
  // "changed by someone else" banner does not fire for its echo, then refreshes.
  const afterOwnAction = useCallback(() => {
    noteOwnSave("document", id ? Number(id) : null);
    setCheckKey((key) => key + 1);
    reload();
  }, [id, reload]);

  const revisions: RecordRevisions | null = document ? recordRevisions(document) : null;
  const preparation = revisions?.preparation ?? null;

  // The signature of a revision that is approved and waiting for its date.
  const signedTaskId = preparation?.revisionStatus === "FutureEffective"
    ? parts.approvals?.find((task) => task.status === "Approved")?.id
    : undefined;
  useEffect(() => {
    setSignature(null);
    if (!signedTaskId) return;
    let stale = false;
    documentApprovalService
      .getApprovalSignature(signedTaskId)
      .then((value) => {
        if (!stale) setSignature(value ?? null);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [signedTaskId]);

  // What a draft still needs: read only for someone who may submit it.
  const isController = role === "SectionHead";
  const isOwner = !!document && document.documentOwnerUserId === userId;
  const isAuthor = !!document?.assignments.some((a) => a.userId === userId && a.assignmentRole === "Author" && a.isActive);
  const isVoid = document?.recordStatus === "Void";
  const isObsolete = document?.derivedStatus === "Obsolete";
  // Mirrors the server's CanEditDraftMetadataAsync: the Document Controller, the owner or an assigned
  // author - a System Administrator controls the system, not the document.
  const canManage = !!document && !isVoid && (isController || isOwner || isAuthor);
  const current = revisions?.current ?? null;
  const canEditDraft = canManage && current?.revisionStatus === "Draft";
  const draftId = canEditDraft ? current?.id : undefined;

  useEffect(() => {
    setImpactState(null);
    setFindingCount(null);
    if (!draftId) return;
    let stale = false;
    documentRevisionService
      .getImpactAssessment(draftId)
      .then((value) => {
        if (!stale) setImpactState(value?.isComplete ?? false);
      })
      .catch(() => {});
    documentRevisionService
      .getChangeItems(draftId)
      .then((items) => {
        if (stale) return;
        const fromFindings = items.filter((i) => i.originatingReviewFindingId || i.originatingPeriodicReviewFindingId);
        setFindingCount({ total: fromFindings.length, open: fromFindings.filter((i) => i.status !== "Addressed").length });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [draftId, checkKey]);

  // The one path of the page, as on the laboratory configuration record pages.
  const backLink = (crumb: React.ReactNode) => (
    <Breadcrumbs aria-label={t("breadcrumb.label", { ns: "common" })} separator={<DirectionalIcon><ChevronRightIcon sx={{ fontSize: 16 }} /></DirectionalIcon>} sx={{ fontSize: 13 }}>
      <Link component={RouterLink} to="/document-control/library" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: { xs: 44, sm: 24 } }}>
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("detail.documentLibrary")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>{crumb}</Box>
    </Breadcrumbs>
  );

  if (!document || !revisions) {
    return (
      <Box sx={{ py: 4 }}>
        <Box sx={{ mb: 2 }}>{backLink(error ? t("detail.unavailable") : t("detail.loading"))}</Box>
        {error ? (
          <>
            <Button startIcon={<ArrowBackIcon />} onClick={() => navigate("/document-control/library")} sx={{ mb: 2 }}>
              {t("detail.backToLibrary")}
            </Button>
            <LoadErrorAlert message={error} onRetry={reload} />
          </>
        ) : (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", py: 4 }} role="status">
            <CircularProgress size={40} />
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 2 }}>{t("detail.loading")}</Typography>
          </Box>
        )}
      </Box>
    );
  }

  const { effective, inWork, everEffective } = revisions;
  const reviews = parts.reviews ?? [];
  const approvals = parts.approvals ?? [];
  const periodic = parts.periodic;
  const activePdf = activeFile(current, "ControlledPdf");
  // The server takes a submission only with the controlled PDF; the Word source is optional.
  const canBeSubmitted = !!activePdf;
  const effectivePdf = activeFile(effective, "ControlledPdf");
  const scheduled = preparation?.revisionStatus === "FutureEffective" ? preparation : null;
  const review = openReviewTask(reviews);
  const approval = pendingApprovalTask(approvals);
  const obsolescence = !isVoid && approval?.purpose === "Obsolescence" ? approval : null;
  const recommendation = obsolescence
    ? periodic?.find((p) => p.outcome === "ObsolescenceRecommended" && p.status === "Completed") ?? null
    : null;
  const returned = current?.revisionStatus === "Draft"
    ? reviews.find((task) => task.status === "ReturnedForCorrection") ?? approvals.find((task) => task.status === "ReturnedForCorrection")
    : undefined;

  const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "");
  const due = (name: string, value: string | null | undefined) =>
    value ? t("detail.steps.personDue", { name, date: date(value) }) : name;
  // A periodic review that is waiting, and what this person has to do with it.
  const periodicOpen = periodic?.find((p) => p.status === "Pending" || p.status === "InProgress") ?? null;
  const periodicMine = !!periodicOpen && periodicOpen.assignedReviewerUserId === userId;
  const periodicSentence = !periodicOpen
    ? null
    : periodicMine
      ? t("detail.next.periodicMine", { date: date(periodicOpen.scheduledDueDate) })
      : periodicOpen.assignedReviewerFullName
        ? t("detail.next.waitingPeriodic", { name: periodicOpen.assignedReviewerFullName, date: date(periodicOpen.scheduledDueDate) })
        : t("detail.next.waitingPeriodicUnassigned", { date: date(periodicOpen.scheduledDueDate) });
  const periodicButton = periodicOpen && periodicMine
    ? { key: "periodic", label: t("detail.periodicReview.openWorkspace"), onClick: () => setPeriodicTaskId(periodicOpen.id) }
    : null;
  // Without the list, the page cannot say that nothing is waiting.
  const nothingWaiting = periodic === null ? t("detail.parts.periodic") : t("detail.next.noStep");

  const open = (window: OpenWindow) => () => {
    if (window === "createRevision") setOriginatingTaskId(undefined);
    setOpenWindow(window);
  };
  const close = () => setOpenWindow(null);
  const openSubmit = () => setSubmitOpen(true);
  const openTechnicalReview = (task: DocumentReviewTaskDto) => setReviewTask(task);

  // The one button: only what this person is the one to do now. Everything else is under "More".
  let sentence: string;
  let detail = "";
  let main: { key: string; label: string; onClick: () => void } | null = null;

  if (isVoid) {
    sentence = t("detail.next.void");
    detail = t("detail.next.voidBy", {
      name: document.voidedByName ?? "",
      date: formatUtcDateTime(document.voidedAt),
      reason: document.voidReason ?? ""
    });
  } else if (isObsolete) {
    sentence = t("detail.next.obsolete");
  } else if (obsolescence) {
    const mine = obsolescence.assignedApproverUserId === userId;
    sentence = mine
      ? t("detail.next.obsolescenceMine")
      : t("detail.next.waitingApproval", { name: due(obsolescence.assignedApproverFullName, obsolescence.dueDate) });
    detail = t("detail.next.staysInUse", { number: obsolescence.revisionNumber });
    if (mine) {
      main = { key: "approval", label: t("detail.actions.openObsolescence"), onClick: () => setApprovalTaskId(obsolescence.id) };
    }
  } else if (inWork?.restricted) {
    sentence = t("detail.next.inPreparation", { number: inWork.revisionNumber });
    detail = t("detail.restricted");
  } else if (current?.revisionStatus === "Draft") {
    if (!canEditDraft) {
      sentence = t("detail.next.waitingAuthor", { name: current.createdByName });
    } else if (returned) {
      sentence = t("detail.next.answerFindings");
      detail = t("detail.next.returnedBy", {
        name: "assignedReviewerFullName" in returned ? returned.assignedReviewerFullName : returned.assignedApproverFullName,
        date: date(returned.decisionAt)
      });
    } else {
      sentence = canBeSubmitted ? t("detail.next.submit") : t("detail.next.upload");
    }
    if (canEditDraft) {
      main = canBeSubmitted
        ? { key: "submit", label: t("detail.actions.submitForTechnicalReview"), onClick: openSubmit }
        : { key: "upload", label: t("detail.actions.uploadControlledFile"), onClick: open("upload") };
    }
  } else if (current?.revisionStatus === "InReview") {
    if (parts.reviews === null) {
      sentence = t("detail.next.inReview");
      detail = t("detail.parts.reviews");
    } else if (review && review.assignedReviewerUserId === userId) {
      sentence = t("detail.next.reviewMine");
      main = { key: "review", label: t("detail.actions.openTechnicalReview", { status: statusLabel(review.status, t) }), onClick: () => openTechnicalReview(review) };
    } else {
      sentence = review
        ? t("detail.next.waitingReview", { name: due(review.assignedReviewerFullName, review.dueDate) })
        : t("detail.next.inReview");
      detail = t("detail.next.onlyReviewer");
    }
  } else if (current?.revisionStatus === "AwaitingApproval") {
    if (parts.approvals === null) {
      sentence = t("detail.next.awaitingApproval");
      detail = t("detail.parts.approvals");
    } else if (approval) {
      const mine = approval.assignedApproverUserId === userId;
      sentence = mine
        ? t("detail.next.approveMine")
        : t("detail.next.waitingApproval", { name: due(approval.assignedApproverFullName, approval.dueDate) });
      if (mine) {
        main = { key: "approval", label: t("detail.actions.openApprovalWorkspace", { status: statusLabel(approval.status, t) }), onClick: () => setApprovalTaskId(approval.id) };
      }
    } else if (canManage) {
      sentence = t("detail.next.chooseApprover");
      main = { key: "assign-approver", label: t("detail.actions.assignApprover"), onClick: open("assignApprover") };
    } else {
      sentence = t("detail.next.noApprover");
    }
  } else if (scheduled) {
    const values = { number: scheduled.revisionNumber, date: date(scheduled.effectiveDate), inUse: effective?.revisionNumber ?? "" };
    sentence = effective ? t("detail.next.scheduled", values) : t("detail.next.scheduledFirst", values);
    detail = periodicSentence ?? nothingWaiting;
    main = periodicButton;
  } else if (effective) {
    const inUse = t("detail.next.effective", { number: effective.revisionNumber });
    sentence = periodicSentence ?? inUse;
    detail = periodicSentence ? inUse : nothingWaiting;
    main = periodicButton;
  } else {
    sentence = t("detail.next.noActions");
  }

  // ---- More: the other actions, and refused ones with the server's reason ----
  const more: RegisterRowAction[] = [];
  const add = (key: string, action: RegisterRowAction | false) => {
    if (action && main?.key !== key) more.push(action);
  };
  if (!isVoid) {
    const latestReview = review ?? reviews[0];
    add("review", !!latestReview && {
      label: t("detail.actions.openTechnicalReview", { status: statusLabel(latestReview.status, t) }),
      onClick: () => openTechnicalReview(latestReview)
    });
    const latestApproval = approval ?? approvals[0];
    add("approval", !!latestApproval && (current?.revisionStatus === "AwaitingApproval" || !!obsolescence) && {
      label: obsolescence
        ? t("detail.actions.openObsolescence")
        : t("detail.actions.openApprovalWorkspace", { status: statusLabel(latestApproval.status, t) }),
      onClick: () => setApprovalTaskId(latestApproval.id)
    });
    add("upload", canEditDraft && !activePdf && { label: t("detail.actions.uploadControlledFile"), onClick: open("upload") });
    add("replace", canEditDraft && !!activePdf && { label: t("detail.actions.replaceControlledFile"), onClick: open("upload") });
    if (inWork && !inWork.restricted) {
      add("change-items", { label: t("detail.actions.changeItems"), onClick: open("changeItems") });
      add("impact", { label: t("detail.actions.impactAssessment"), onClick: open("impact") });
    }
    if (canManage && everEffective && !isObsolete) {
      add("create-revision", {
        label: t("detail.actions.createRevision"),
        onClick: open("createRevision"),
        reason: scheduled
          ? t("detail.refusals.scheduled", { number: scheduled.revisionNumber })
          : inWork ? t("detail.refusals.inWorkflow") : undefined
      });
    }
    add("metadata", canManage && everEffective && { label: t("detail.actions.editMetadata"), onClick: open("metadata"), reason: t("detail.refusals.metadata") });
    add("metadata", canEditDraft && !everEffective && { label: t("detail.actions.editMetadata"), onClick: open("metadata") });
    add("cancel-draft", canEditDraft && { label: t("detail.actions.cancelDraftRevision"), onClick: open("cancel"), danger: true });
    // A document that has been in use is retired by obsolescence, never voided; the entry says so.
    add("void", isController && !effective && {
      label: t("detail.actions.voidDocumentMaster"),
      onClick: open("void"),
      danger: true,
      reason: everEffective ? t("detail.refusals.void") : undefined
    });
  }

  // ---- Steps ----
  let steps: RecordStep[] = [];
  let caption = "";
  if (!isVoid && !isObsolete) {
    const notYet = t("detail.steps.notYet");
    const step = (key: string, index: number, at: number, label: string, doneDetail: string, currentDetail: string): RecordStep => ({
      key,
      label,
      state: index < at ? "done" : index === at ? "current" : "todo",
      detail: index < at ? doneDetail : index === at ? currentDetail : notYet
    });
    if (obsolescence) {
      caption = t("detail.steps.obsolescenceCaption", { number: obsolescence.revisionNumber });
      steps = [
        step("effective", 0, 2, t("detail.steps.effective"), date(effective?.effectiveDate), ""),
        step("recommended", 1, 2, t("detail.steps.recommended"),
          recommendation ? due(recommendation.completedByFullName ?? "", undefined) + (recommendation.completedAt ? `, ${date(recommendation.completedAt)}` : "") : date(obsolescence.assignedAt), ""),
        step("approval", 2, 2, t("detail.steps.approval"), "",
          obsolescence.assignedApproverUserId === userId ? t("detail.steps.you", { name: obsolescence.assignedApproverFullName }) : obsolescence.assignedApproverFullName),
        step("obsolete", 3, 2, t("detail.steps.obsolete"), "", "")
      ];
    } else if (preparation && !preparation.restricted) {
      const at = { Draft: 0, InReview: 1, AwaitingApproval: 2, FutureEffective: 3 }[preparation.revisionStatus as "Draft"];
      const doneReview = reviews.find((task) => task.status === "Completed");
      const doneApproval = approvals.find((task) => task.status === "Approved");
      caption = preparation.revisionSequence <= 1
        ? t("detail.steps.firstIssue", { number: preparation.revisionNumber })
        : preparation.revisionStatus === "FutureEffective"
          ? t("detail.steps.waitingCaption", { number: preparation.revisionNumber })
          : t("detail.steps.caption", { number: preparation.revisionNumber });
      steps = [
        step("draft", 0, at, t("detail.steps.draft"), date(preparation.createdAt), t("detail.steps.started", { date: date(preparation.createdAt) })),
        step("review", 1, at, t("detail.steps.review"), date(doneReview?.decisionAt), review ? due(review.assignedReviewerFullName, review.dueDate) : ""),
        step("approval", 2, at, t("detail.steps.approval"), date(doneApproval?.decisionAt), approval ? due(approval.assignedApproverFullName, approval.dueDate) : ""),
        step("from", 3, at, t("detail.steps.effectiveFrom"), date(preparation.effectiveDate), date(preparation.effectiveDate)),
        step("live", 4, at, t("detail.steps.effective"), "", "")
      ];
    }
  }

  // ---- What a new draft needs ----
  let readiness: ReadinessLine[] | null = null;
  if (canEditDraft && current && !effective) {
    const firstIssue = current.revisionSequence <= 1;
    readiness = [
      {
        key: "file",
        label: t("detail.readiness.file"),
        state: canBeSubmitted ? t("detail.readiness.done") : t("detail.readiness.notDone"),
        action: { label: t("detail.readiness.upload"), onClick: open("upload") }
      },
      {
        key: "impact",
        label: t("detail.readiness.impact"),
        state: impactState ? t("detail.readiness.done")
          : firstIssue ? t("detail.readiness.notNeeded", { number: current.revisionNumber })
            : impactState === false ? t("detail.readiness.notDone") : t("detail.readiness.unknown"),
        action: { label: t("detail.actions.impactAssessment"), onClick: open("impact") }
      },
      {
        key: "findings",
        label: t("detail.readiness.findings"),
        state: !findingCount ? t("detail.readiness.unknown")
          : findingCount.total === 0 ? t("detail.readiness.noFindings")
            : findingCount.open === 0 ? t("detail.readiness.done") : t("detail.readiness.open", { count: findingCount.open }),
        action: { label: t("detail.actions.changeItems"), onClick: open("changeItems") }
      }
    ];
  }

  const fileActions: FileActions = {
    view: (revision, file) => setViewer({ fileId: file.id, fileName: file.fileName, revision: revision.revisionNumber, status: revision.revisionStatus }),
    download: async (file) => {
      try {
        await documentControlService.downloadFile(file.id, file.fileName);
      } catch (err: unknown) {
        toast.error(t("detail.files.downloadFailed", { error: getErrorMessage(err, t("common.unknownError")) }), { duration: Infinity });
      }
    }
  };

  const confirmRemoveAssignment = async () => {
    if (!assignmentToRemove) return;
    try {
      await documentControlService.removeAssignment(document.id, assignmentToRemove);
      toast.success(t("detail.assignments.removedToast"));
      afterOwnAction();
    } catch (err: unknown) {
      toast.error(t("detail.assignments.removeFailedToast", { error: getErrorMessage(err, t("common.unknownError")) }), { duration: Infinity });
    } finally {
      setAssignmentToRemove(null);
    }
  };

  // The badge says the real status of the revision in use, else of the one the page is about.
  const shown = effective ?? current;
  const badge = isVoid || isObsolete
    ? <StatusBadge status={isVoid ? "Void" : "Obsolete"} />
    : shown
      ? <StatusBadge status={shown.revisionStatus} label={t("detail.header.badge", { number: shown.revisionNumber, status: statusLabel(shown.revisionStatus, t).toLowerCase() })} />
      : null;

  const tabLabel: Record<RecordTab, string> = {
    document: t("detail.tabs.document"),
    revisions: t("detail.tabs.revisions", { count: revisions.newestFirst.length }),
    workflow: t("detail.tabs.workflow", {
      // The rows the tab shows: the owner, the active assignments, the reviews.
      count: 1 + document.assignments.filter((a) => a.isActive).length + reviews.length + (periodic?.length ?? 0)
    }),
    history: audit.kind === "ready" ? t("detail.tabs.auditTrail", { count: audit.logs.length }) : t("detail.history.title")
  };
  const chooseTab = (next: RecordTab) =>
    setSearchParams((previous) => {
      const params = new URLSearchParams(previous);
      if (next === "document") params.delete("tab");
      else params.set("tab", next);
      return params;
    }, { replace: true });

  return (
    <LabPage
      title={`${document.companyDocumentCode} · ${document.title}`}
      hideStar
      lead={backLink(<Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{document.companyDocumentCode}</Box>)}
    >
      <RecordChangedBanner key={shownLoad} type="document" id={document.id} dirty={false} onReload={reload} />
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        {badge}
        <Chip label={document.documentTypeCode} size="small" variant="outlined" />
        {document.recordOrigin === "Migrated" && <Chip label={t("detail.migratedRecord")} size="small" variant="outlined" />}
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {[document.microLimsDocumentId, document.departmentName, document.sectionName, t("detail.header.owner", { name: document.documentOwnerName })].join(" · ")}
        </Typography>
      </Box>

      {isVoid && <Alert severity="error">{t("detail.voided.readOnly")}</Alert>}
      {(parts.reviews === null || parts.approvals === null || parts.periodic === null) && (
        <LoadErrorAlert message={t("detail.parts.tasks")} onRetry={reload} />
      )}

      <RecordStrip
        steps={steps}
        caption={caption}
        sentence={sentence}
        detail={detail}
        main={main}
        more={more}
        compact={tab !== "document"}
      />

      {isPhone ? (
        <TextField select fullWidth size="small" label={t("detail.tabs.label")} value={tab} onChange={(e) => chooseTab(e.target.value as RecordTab)} slotProps={{ input: { sx: { minHeight: 44 } } }}>
          {TABS.map((key) => <MenuItem key={key} value={key} sx={{ minHeight: 44 }}>{tabLabel[key]}</MenuItem>)}
        </TextField>
      ) : (
        <Tabs value={tab} onChange={(_, next: RecordTab) => chooseTab(next)} aria-label={t("detail.tabs.label")} sx={{ borderBottom: 1, borderColor: "divider" }}>
          {TABS.map((key) => <Tab key={key} value={key} label={tabLabel[key]} id={`record-tab-${key}`} aria-controls="record-tabpanel" />)}
        </Tabs>
      )}

      <Box id="record-tabpanel" role={isPhone ? undefined : "tabpanel"} aria-labelledby={isPhone ? undefined : `record-tab-${tab}`}>
        {tab === "document" && (
          <DocumentTab
            document={document}
            revisions={revisions}
            fileActions={fileActions}
            readiness={readiness}
            signature={signature}
            recommendation={recommendation}
          />
        )}
        {tab === "revisions" && <RevisionsTab revisions={revisions.newestFirst} fileActions={fileActions} />}
        {tab === "workflow" && (
          <WorkflowTab
            document={document}
            canManage={canManage}
            onAddAssignment={open("assignment")}
            onRemoveAssignment={setAssignmentToRemove}
            reviews={parts.reviews}
            periodic={parts.periodic}
            onRetry={reload}
            onOpenReview={openTechnicalReview}
            onCompare={effectivePdf && activePdf && activePdf.id !== effectivePdf.id ? () => setCompareOpen(true) : undefined}
            onOpenPeriodic={setPeriodicTaskId}
          />
        )}
        {tab === "history" && <HistoryTab audit={audit} onRetry={() => void fetchAudit()} />}
      </Box>

      <PeriodicReviewWorkspaceDialog
        open={periodicTaskId !== null}
        taskId={periodicTaskId}
        onClose={() => setPeriodicTaskId(null)}
        onSuccess={afterOwnAction}
        onTriggerCreateRevision={(_masterId, taskId) => {
          setOriginatingTaskId(taskId);
          setOpenWindow("createRevision");
        }}
      />

      <ControlledPdfViewer
        open={viewer !== null}
        onClose={() => setViewer(null)}
        fileId={viewer?.fileId ?? null}
        fileName={viewer?.fileName ?? ""}
        companyDocumentCode={document.companyDocumentCode}
        microLimsDocumentId={document.microLimsDocumentId}
        revisionNumber={viewer?.revision ?? ""}
        title={document.title}
        revisionStatus={viewer?.status ?? ""}
      />

      {current && (
        <>
          <FileUploadDialog
            open={openWindow === "upload"}
            onClose={close}
            onSuccess={afterOwnAction}
            onReload={reload}
            revisionId={current.id}
            revisionNumber={current.revisionNumber}
            companyDocumentCode={document.companyDocumentCode}
            hasExistingActiveFile={!!activePdf}
          />
          <CancelDraftDialog
            open={openWindow === "cancel"}
            onClose={close}
            onSuccess={afterOwnAction}
            onReload={reload}
            revisionId={current.id}
            version={current.version}
            revisionNumber={current.revisionNumber}
            companyDocumentCode={document.companyDocumentCode}
          />
          <SubmitForReviewDialog
            open={submitOpen}
            onClose={() => setSubmitOpen(false)}
            onSubmitted={afterOwnAction}
            onReload={reload}
            revisionId={current.id}
            revisionNumber={current.revisionNumber}
            revisionSequence={current.revisionSequence}
            version={current.version}
            files={current.files ?? []}
            companyDocumentCode={document.companyDocumentCode}
            documentTitle={document.title}
            authorUserId={current.createdByUserId}
            currentUserId={userId || 0}
            checkKey={checkKey}
            onAttachFile={open("upload")}
            onOpenImpact={open("impact")}
            onOpenChangeItems={open("changeItems")}
          />
        </>
      )}

      <DraftMetadataDialog
        open={openWindow === "metadata"}
        onClose={close}
        onSuccess={(updated) => {
          setDocument(updated);
          afterOwnAction();
        }}
        onReload={reload}
        document={document}
      />
      <VoidDocumentDialog open={openWindow === "void"} onClose={close} onSuccess={afterOwnAction} onReload={reload} document={document} />
      <AssignmentDialog
        open={openWindow === "assignment"}
        onClose={close}
        onSuccess={afterOwnAction}
        documentMasterId={document.id}
        companyDocumentCode={document.companyDocumentCode}
      />

      {reviewTask && (
        <TechnicalReviewDialog
          taskId={reviewTask.id}
          code={document.companyDocumentCode}
          documentTitle={document.title}
          revision={revisions.newestFirst.find((r) => r.id === reviewTask.documentRevisionId) ?? null}
          effective={effective ?? null}
          currentUserId={userId || 0}
          onClose={() => setReviewTask(null)}
          onTaskUpdated={afterOwnAction}
        />
      )}

      <DualPdfComparisonViewer
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        effectiveFileId={effectivePdf?.id || null}
        effectiveRevisionNumber={effective?.revisionNumber || "—"}
        effectiveFileName={effectivePdf?.fileName}
        effectiveSha256={effectivePdf?.contentSha256}
        proposedFileId={activePdf?.id || null}
        proposedRevisionNumber={current?.revisionNumber || "—"}
        proposedFileName={activePdf?.fileName}
        proposedSha256={activePdf?.contentSha256}
        companyDocumentCode={document.companyDocumentCode}
        documentTitle={document.title}
      />

      <CreateRevisionDialog
        open={openWindow === "createRevision"}
        onClose={close}
        onCreated={afterOwnAction}
        onReload={reload}
        originatingPeriodicReviewTaskId={originatingTaskId}
        masterId={document.id}
        companyDocumentCode={document.companyDocumentCode}
        currentEffectiveRevisionNumber={effective?.revisionNumber || "01"}
        // Document Controller only - the revision-number override is one of the
        // controls a System Administrator is explicitly not granted (FRS-1B §3.2:184).
        isController={isController}
      />

      {current && (
        <>
          <RevisionImpactAssessmentDialog
            open={openWindow === "impact"}
            onClose={close}
            revisionId={current.id}
            revisionNumber={current.revisionNumber}
            revisionVersion={current.version}
            documentLabel={`${document.companyDocumentCode} · ${document.title}`}
            isEditable={canEditDraft}
            onSaved={afterOwnAction}
            onReload={reload}
          />
          <RevisionChangeItemsDialog
            open={openWindow === "changeItems"}
            onClose={close}
            revisionId={current.id}
            revisionNumber={current.revisionNumber}
            isEditable={canEditDraft}
            onChanged={afterOwnAction}
          />
          {openWindow === "assignApprover" && (
            <AssignApproverDialog
              open
              onClose={close}
              onAssigned={afterOwnAction}
              revisionId={current.id}
              companyDocumentCode={document.companyDocumentCode}
              revisionNumber={current.revisionNumber}
              authorUserId={current.createdByUserId}
              reviewerUserIds={reviews.map((task) => task.assignedReviewerUserId)}
            />
          )}
        </>
      )}

      {approvalTaskId !== null && (
        <ApprovalWorkspaceDialog
          open
          onClose={() => setApprovalTaskId(null)}
          approvalTaskId={approvalTaskId}
          currentUserId={userId || 0}
          onDecisionExecuted={afterOwnAction}
          recommendation={recommendation}
          effective={effective ?? null}
        />
      )}

      <ConfirmationDialog
        open={assignmentToRemove !== null}
        title={t("detail.assignments.removeDialogTitle")}
        message={t("detail.assignments.removeDialogMessage")}
        confirmText={t("detail.assignments.removeDialogConfirm")}
        destructive
        onConfirm={confirmRemoveAssignment}
        onCancel={() => setAssignmentToRemove(null)}
      />
    </LabPage>
  );
}
