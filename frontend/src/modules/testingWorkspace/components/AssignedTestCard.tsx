import React, { useCallback, useState, useEffect, useId, useMemo, useRef } from "react";
import {
  Paper,
  Box,
  Typography,
  Button,
  IconButton,
  Collapse,
  Select,
  MenuItem,
  CircularProgress,
  Tooltip,
  useTheme
} from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { Ltr } from "../../../components/Ltr";
import { StatusBadge } from "../../../components/StatusBadge";
import type { StatusShape } from "../../../theme/statusTokens";
import { TestOrderSummary, SampleCard as WorkspaceSampleCard } from "../types/workspaceTypes";
import { useTestStepQuickAction } from "../hooks/useTestStepQuickAction";
import { useTranslation } from "../../../i18n";
import { clickable } from "../../../utils/clickable";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { OverrideDialog } from "../../competency/OverrideDialog";
import { RaiseDeviationButton } from "../../quality/components/RaiseDeviationButton";
import { QualityRecordsPanel } from "../../quality/components/QualityRecordsPanel";

interface AssignedTestCardProps {
  test: TestOrderSummary;
  sample: WorkspaceSampleCard;
  onTestClick: (test: TestOrderSummary, sample: WorkspaceSampleCard) => void;
  onActionComplete: () => void;
}

// Keys typed inside the open drawer are the drawer's, except Escape: it must
// still reach parent handlers (dialogs, overlays) that close on it.
function stopKeysExceptEscape(e: React.KeyboardEvent) {
  if (e.key !== "Escape") e.stopPropagation();
}

// Closed test states come from the backend (WorkflowStateResolver). A closed
// test has no next step, so these win over every incubation/step rule below.
const CLOSED_TEST_STATUSES: Record<string, string> = {
  REJECTED: "Rejected",
  VOIDED: "Voided",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Superseded",
  ON_HOLD: "OnHold"
};

export function AssignedTestCard({
  test,
  sample,
  onTestClick,
  onActionComplete
}: AssignedTestCardProps) {
  const { t } = useTranslation("testingWorkspace");
  const theme = useTheme();
  const auth = useOptionalAuth();
  const canOverride = auth?.permissions.includes(PERMISSIONS.COMPETENCY_OVERRIDE) ?? false;
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [qualityRefreshKey, setQualityRefreshKey] = useState(0);

  const formatDuration = (seconds: number): string => {
    if (seconds <= 0) return t("assignedCard.readyToRead");
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hours > 0) {
      return t("assignedCard.remainingHours", { hours, minutes });
    }
    if (minutes > 0) {
      return t("assignedCard.remainingMinutes", { minutes, seconds: secs });
    }
    return t("assignedCard.remainingSeconds", { seconds: secs });
  };

  // Water, EM and After Cleaning create their test orders inside PrepareAsync,
  // so before preparation those samples have no tests to interact with at all.
  // Product-like samples get their tests at receipt, so the tests sit here
  // fully clickable while the sample is still unprepared - the analyst starts
  // one, the backend correctly refuses it, and the only feedback is an error.
  // Offer the action only once it can actually succeed.
  // FP tests have no preparation stage, so they stay open on a mixed sample.
  const awaitingPreparation = sample.preparationStatus === "NeedsPreparation" && !test.skipsPreparation;

  const [expanded, setExpanded] = useState(false);
  const [trackedTestOrderId, setTrackedTestOrderId] = useState(test.testOrderId);
  if (trackedTestOrderId !== test.testOrderId) {
    // The card now shows another test order: its drawer starts closed.
    setTrackedTestOrderId(test.testOrderId);
    setExpanded(false);
  }

  const [nowMs, setNowMs] = useState<number>(Date.now());
  const drawerId = useId();
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const openWorkflowRef = useRef<HTMLButtonElement | null>(null);
  const checkButtonRef = useRef<HTMLButtonElement | null>(null);

  // Focus must never fall to the document body when the control that had it
  // goes away. It moves only when it was inside the drawer (or nowhere); a user
  // who has moved elsewhere keeps their place.
  const focusIsFree = useCallback(() => {
    const active = document.activeElement;
    return !active || active === document.body || Boolean(drawerRef.current?.contains(active));
  }, []);
  const moveFocusToCard = useCallback(() => {
    if (!focusIsFree()) return;
    const target = openWorkflowRef.current && !openWorkflowRef.current.disabled ? openWorkflowRef.current : cardRef.current;
    target?.focus();
  }, [focusIsFree]);

  // For closed tests and tests past result entry, dynamicBadge and centerText
  // return before reading any step data, so their current step isn't fetched.
  const stepDataUnused =
    Boolean(test.workflowState && CLOSED_TEST_STATUSES[test.workflowState]) ||
    test.workflowState === "APPROVED" || test.status === "Approved" ||
    test.workflowState === "REVIEWED" || test.status === "Reviewed" ||
    test.workflowState === "RESULTS_RECORDED" || test.status === "UnderReview";
  const canOfferOverride = canOverride && test.assignedAnalystId != null && !stepDataUnused;

  const {
    loading,
    lookupsLoading,
    submitting,
    checking,
    error,
    reload,
    step,
    requiresMediaSetup,
    matchingMedia,
    permittedMaterialNames,
    matchingIncubators,
    selectedMediaId,
    setSelectedMediaId,
    selectedIncubatorId,
    setSelectedIncubatorId,
    startOutcome,
    startBlocked,
    refreshStartStatus,
    dismissStartMessage,
    stage1TempMin,
    stage1TempMax,
    stage1IncMinHours,
    isIncubating,
    activeIncubation,
    remainingSeconds,
    incubationEndUtc,
    ctaLabel,
    handleStartIncubation
  } = useTestStepQuickAction({
    testOrderId: test.testOrderId,
    testCode: test.testCode,
    expanded,
    enabled: !stepDataUnused,
    refreshKey: `${test.status}|${test.workflowState ?? ""}|${test.workflowStatus ?? ""}`,
    onSuccess: () => {
      moveFocusToCard();
      setExpanded(false);
      onActionComplete();
    }
  });

  const unit = sample.category === "EnvironmentalMonitoring" ? t("assignedCard.unitRooms") : t("assignedCard.unitParts");
  const locationLabel = test.locationCount > 0 ? ` (${test.locationCount} ${unit})` : "";

  // Incubation state comes only from the server (step data and the test's
  // workflow state). Nothing is shown as incubating before the server confirms it.
  const effectiveIsIncubating = isIncubating ||
    test.workflowState === "TSB_INCUBATING" ||
    test.workflowState === "COUNT_INCUBATING" ||
    test.workflowState === "INCUBATING" ||
    test.workflowState === "DOWNSTREAM_INCUBATING";

  // Real-time ticking interval while incubating. The clock is read again the
  // moment incubation begins, so a card that has been open for a long time does
  // not count down from its mount time.
  useEffect(() => {
    if (!effectiveIsIncubating) return;
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [effectiveIsIncubating]);

  // Remaining seconds from the server's end time (ticks down live every
  // second). null = the server gave no usable end time: unknown, never "done".
  const dynamicRemainingSeconds = useMemo<number | null>(() => {
    const endUtc = incubationEndUtc || activeIncubation?.incubationEndUtc;
    if (endUtc) {
      const endMs = new Date(endUtc).getTime();
      if (!Number.isNaN(endMs)) {
        return Math.max(0, Math.floor((endMs - nowMs) / 1000));
      }
    }
    if (remainingSeconds != null && remainingSeconds > 0) {
      return remainingSeconds;
    }
    return null;
  }, [incubationEndUtc, activeIncubation, nowMs, remainingSeconds]);

  // Dynamic Badge resolution: distinguish between media/incubator setup vs actual result entry
  const dynamicBadge = useMemo((): { status: string; label: string | undefined; shape?: StatusShape } => {
    const closedStatus = test.workflowState ? CLOSED_TEST_STATUSES[test.workflowState] : undefined;
    if (closedStatus && test.workflowState) {
      return { status: closedStatus, label: t(`assignedCard.closed.${test.workflowState}.label`) };
    }
    // Blocked by the server: never shown as ready, whatever the timestamps say.
    if (test.workflowState === "WINDOW_NOT_CONFIGURED") {
      return { status: "Blocked", label: t("assignedCard.badge.windowNotConfigured") };
    }
    if (test.workflowState === "APPROVED" || test.status === "Approved") {
      return { status: "Approved", label: t("assignedCard.badge.approved") };
    }
    if (test.workflowState === "REVIEWED" || test.status === "Reviewed") {
      return { status: "Reviewed", label: t("assignedCard.badge.reviewed") };
    }
    if (test.workflowState === "RESULTS_RECORDED" || test.status === "UnderReview") {
      return { status: "PendingReview", label: t("assignedCard.badge.pendingReview") };
    }
    if (effectiveIsIncubating) {
      const endUtc = incubationEndUtc || activeIncubation?.incubationEndUtc;
      if (endUtc && nowMs >= new Date(endUtc).getTime()) {
        if (test.workflowState === "TSB_INCUBATING" || test.usesSharedTsb || step?.stepType === "BrothEnrichment" || step?.stepType === "SelectiveBroth") {
          return { status: "Ready: Plating", label: t("assignedCard.badge.readyPlating") };
        }
        return { status: "EnterResult", label: t("assignedCard.badge.enterResult") };
      }
      return { status: "InProgress", label: t("assignedCard.badge.incubating"), shape: "waiting" };
    }

    // Step-aware resolution when step metadata is loaded
    if (step) {
      // 1. Broth steps (BrothEnrichment, SelectiveBroth) -> Always media/incubator setup
      if (step.stepType === "BrothEnrichment" || step.stepType === "SelectiveBroth") {
        return { status: "Ready: Broth", label: t("assignedCard.badge.readyBroth") };
      }

      // 2. Selective Plating step
      if (step.stepType === "SelectivePlating") {
        const isPlatingIncComplete = test.workflowState === "AWAITING_RESULTS" && !requiresMediaSetup;

        if (isPlatingIncComplete) {
          return { status: "EnterResult", label: t("assignedCard.badge.enterResult") };
        }
        return { status: "Ready: Plating", label: t("assignedCard.badge.readyPlating") };
      }

      // 3. Plate Count step (TAMC, TYMC, etc.)
      if (step.stepType === "PlateCount") {
        const isCountIncComplete = test.workflowState === "AWAITING_RESULTS" && !requiresMediaSetup;

        if (isCountIncComplete) {
          return { status: "EnterResult", label: t("assignedCard.badge.enterResult") };
        }
        return { status: "Ready: Setup", label: t("assignedCard.badge.readySetup") };
      }

      // 4. Confirmatory Plating step
      if (step.stepType === "ConfirmatoryPlating") {
        // An open incubation is handled above (effectiveIsIncubating); here the
        // confirmatory plating has not been started.
        return { status: "Ready: Confirmatory", label: t("assignedCard.badge.readyConfirmatory") };
      }

      // 5. Biochemical Test step -> actual result entry
      if (step.stepType === "BiochemicalTest") {
        return { status: "EnterResult", label: t("assignedCard.badge.enterResult") };
      }
    }

    // Fallbacks if step metadata is loading or from workspace state
    if (test.workflowState === "READY_FOR_DOWNSTREAM") {
      return { status: "Ready: Plating", label: t("assignedCard.badge.readyPlating") };
    }
    if (test.workflowStatus === "EnterResult" || test.workflowState === "AWAITING_RESULTS") {
      return { status: "EnterResult", label: t("assignedCard.badge.enterResult") };
    }

    return { status: test.workflowStatus ?? test.status, label: undefined };
  }, [
    test,
    step,
    effectiveIsIncubating,
    incubationEndUtc,
    activeIncubation,
    nowMs,
    requiresMediaSetup,
    t
  ]);

  // Center text resolution (e.g. Ready for Selective Plating or countdown timer)
  const centerText = useMemo(() => {
    const closedStatus = test.workflowState ? CLOSED_TEST_STATUSES[test.workflowState] : undefined;
    if (closedStatus && test.workflowState) {
      return t(`assignedCard.closed.${test.workflowState}.text`);
    }
    if (test.workflowState === "WINDOW_NOT_CONFIGURED") {
      return t("assignedCard.center.windowNotConfigured");
    }
    if (test.workflowState === "APPROVED" || test.status === "Approved") {
      return t("assignedCard.center.approved");
    }
    if (test.workflowState === "REVIEWED" || test.status === "Reviewed") {
      return t("assignedCard.center.reviewed");
    }
    if (test.workflowState === "RESULTS_RECORDED" || test.status === "UnderReview") {
      return t("assignedCard.center.pendingReview");
    }

    if (effectiveIsIncubating) {
      // Medium, incubator and temperature of a running incubation come from its
      // open server row only; a value the server did not send is left out, and a
      // configured medium or range is never shown as the one in use.
      const mediaLabel = activeIncubation?.mediaName ?? "";
      const incLabel = activeIncubation?.incubatorName ?? "";
      const incSuffix = incLabel ? ` (${incLabel})` : "";
      const setTemp = activeIncubation?.incubatorSetTemp;
      const summary = [mediaLabel, setTemp != null ? `${setTemp}°C` : ""].filter(Boolean).join(" · ");

      if (dynamicRemainingSeconds != null && dynamicRemainingSeconds > 0) {
        return `⏳ ${[summary, formatDuration(dynamicRemainingSeconds)].filter(Boolean).join(" · ")}${incSuffix}`;
      }

      // Check if endUtc has actually passed
      const endUtc = incubationEndUtc || activeIncubation?.incubationEndUtc;
      if (endUtc && nowMs >= new Date(endUtc).getTime()) {
        if (test.workflowState === "TSB_INCUBATING" || test.usesSharedTsb || step?.stepType === "BrothEnrichment" || step?.stepType === "SelectiveBroth") {
          return t("assignedCard.center.incubationCompleteDownstream", { summary: summary || test.testCode, incSuffix });
        }
        return t("assignedCard.center.incubationComplete", { summary: summary || test.testCode, incSuffix });
      }

      if (!summary && !incSuffix) return t("assignedCard.center.incubationNeutral");
      return t("assignedCard.center.incubationInProgress", { summary: summary || test.testCode, incSuffix });
    }

    // When step is ready for action:
    if (step) {
      // 1. Broth steps (BrothEnrichment, SelectiveBroth) -> media/incubator setup
      if (step.stepType === "BrothEnrichment" || step.stepType === "SelectiveBroth") {
        return t("assignedCard.center.readyForStep", { stepName: step.stepName });
      }

      // 2. Selective Plating
      if (step.stepType === "SelectivePlating") {
        const isPlatingIncComplete = test.workflowState === "AWAITING_RESULTS" && !requiresMediaSetup;

        if (isPlatingIncComplete) {
          return t("assignedCard.center.readyGrowthObservation", { stepName: step.stepName });
        }
        return t("assignedCard.center.readyForStep", { stepName: step.stepName });
      }

      // 3. Plate Count
      if (step.stepType === "PlateCount") {
        const isCountIncComplete = test.workflowState === "AWAITING_RESULTS" && !requiresMediaSetup;

        if (isCountIncComplete) {
          return t("assignedCard.center.readyColonyCount");
        }
        const mediaLabel = permittedMaterialNames ? ` · ${permittedMaterialNames}` : "";
        const tempLabel = stage1TempMin > 0 ? ` · ${stage1TempMin}–${stage1TempMax}°C` : "";
        const hoursLabel = stage1IncMinHours > 0 ? ` (${stage1IncMinHours}h)` : "";
        return t("assignedCard.center.nextWithSummary", { stepName: step.stepName, summary: `${mediaLabel}${tempLabel}${hoursLabel}` });
      }

      // 4. Confirmatory Plating
      if (step.stepType === "ConfirmatoryPlating") {
        return t("assignedCard.center.readyConfirmatoryPlating", { stepName: step.stepName });
      }

      // 5. Biochemical Test
      if (step.stepType === "BiochemicalTest") {
        return t("assignedCard.center.readyBiochemical");
      }

      return t("assignedCard.center.readyForStep", { stepName: step.stepName });
    }

    // Fallbacks if step metadata is loading or from workspace state
    if (test.workflowState === "READY_FOR_DOWNSTREAM") {
      return t("assignedCard.center.readySelectivePlating");
    }
    if (test.workflowState === "AWAITING_RESULTS" || test.isResultEntryAllowed) {
      return t("assignedCard.center.readyResultEntry");
    }

    const stepLabel = test.currentStep || t("assignedCard.center.incubationFallback");
    return t("assignedCard.center.nextStep", { stepLabel });
  }, [
    effectiveIsIncubating,
    activeIncubation,
    permittedMaterialNames,
    stage1TempMin,
    stage1TempMax,
    stage1IncMinHours,
    dynamicRemainingSeconds,
    incubationEndUtc,
    nowMs,
    requiresMediaSetup,
    test,
    step,
    t
  ]);

  // The card opens the workflow only where the Open Workflow button would.
  const handleCardClick = () => {
    if (awaitingPreparation) return;
    onTestClick(test, sample);
  };

  const handleToggleExpand = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Closed while a request runs, a refusal would go unseen.
    if (submitting) return;
    if (expanded) dismissStartMessage();
    setExpanded((prev) => !prev);
  };

  // Setup is no longer needed once the server shows an incubation (or the step
  // moved on): the drawer closes and focus goes to a control that still exists.
  useEffect(() => {
    if (expanded && step && !requiresMediaSetup) {
      moveFocusToCard();
      setExpanded(false);
    }
  }, [expanded, step, requiresMediaSetup, moveFocusToCard]);

  // A blocked start offers one way forward; move to it when it appears, unless
  // the user has gone elsewhere. Each new outcome (also a repeated failed
  // check) is a new announcement.
  const outcomeId = startOutcome?.id;
  useEffect(() => {
    if (outcomeId != null && startBlocked && focusIsFree()) checkButtonRef.current?.focus();
  }, [outcomeId, startBlocked, focusIsFree]);

  const outcomeNode = startOutcome ? (
    <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
      <Box key={startOutcome.id} role="alert">
        {startOutcome.kind === "differentStart" && startOutcome.message && (
          <Typography sx={{ fontSize: 12, color: "error.main" }}>{startOutcome.message}</Typography>
        )}
        <Typography sx={{ fontSize: 12, color: startOutcome.kind === "notRecordedConfirmed" ? "text.secondary" : "error.main" }}>
          {startOutcome.kind === "refused"
            ? startOutcome.message
            : startOutcome.kind === "differentStart"
            ? t("quickAction.differentStart", { lot: startOutcome.lot ?? "-", incubator: startOutcome.incubator ?? "-" })
            : startOutcome.kind === "notRecordedYet"
            ? t("quickAction.notRecordedYet")
            : startOutcome.kind === "notRecordedConfirmed"
            ? t("quickAction.stillNotRecorded")
            : startOutcome.kind === "savedNotRefreshed"
            ? t("quickAction.savedNotRefreshed")
            : t("quickAction.unconfirmed")}
        </Typography>
      </Box>
      {startBlocked && (
        <Button
          ref={checkButtonRef}
          size="small"
          variant="outlined"
          data-no-row-click="true"
          aria-disabled={submitting ? true : undefined}
          onClick={() => void refreshStartStatus()}
          sx={{ fontSize: 12, textTransform: "none", py: 0, px: 1 }}
        >
          {startOutcome.kind === "savedNotRefreshed" ? t("quickAction.refresh") : t("quickAction.checkAgain")}
        </Button>
      )}
      {(startOutcome.kind === "refused" || startOutcome.kind === "differentStart" || startOutcome.kind === "notRecordedConfirmed") && !expanded && (
        <Button
          size="small"
          variant="text"
          data-no-row-click="true"
          onClick={dismissStartMessage}
          sx={{ fontSize: 12, textTransform: "none", py: 0, px: 1 }}
        >
          {t("quickAction.dismiss")}
        </Button>
      )}
    </Box>
  ) : null;
  const quickSetupAria = t("assignedCard.quickSetupAria", { testCode: test.testCode, orderId: test.testOrderId });
  const busyAria = t("assignedCard.quickSetupBusyAria", { testCode: test.testCode, orderId: test.testOrderId });
  const selectionsLocked = submitting || startBlocked;
  const outcomeInDrawer = expanded && requiresMediaSetup;
  const showDrawerLoading = !submitting && !startOutcome && (lookupsLoading || (loading && !requiresMediaSetup));

  return (
    <Paper
      ref={cardRef}
      elevation={0}
      data-no-row-click="true"
      onClick={handleCardClick}
      sx={{
        px: 1.5,
        py: 0.75,
        minHeight: 46,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        borderRadius: 1.5,
        border: "1px solid",
        borderColor: expanded ? theme.palette.primary.main : "divider",
        borderInlineStart: "3px solid",
        borderInlineStartColor:
          dynamicBadge.status === "Approved"
            ? theme.custom.status.notDetected.text
            : effectiveIsIncubating
            ? theme.custom.status.info.text
            : awaitingPreparation
            ? theme.palette.divider
            : theme.palette.primary.main,
        bgcolor: "background.paper",
        cursor: "pointer",
        transition: "border-color 150ms cubic-bezier(0.4, 0, 0.2, 1), background-color 150ms cubic-bezier(0.4, 0, 0.2, 1), box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1)",
        "&:hover": {
          borderColor: theme.palette.primary.main,
          boxShadow: "0 2px 8px rgba(31, 35, 53, 0.08)",
          bgcolor: theme.custom.status.purple.bg
        }
      }}
      {...clickable(handleCardClick, { containsControls: true })}
    >
      {/* 1. Ultra-Compact Single-Line Horizontal Row (~46px) */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.25, width: "100%" }}>
        {/* Left: Test Code (bold), Order #, Status Badge */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexShrink: 0 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary", whiteSpace: "nowrap" }}>
            <Ltr>{test.testCode}</Ltr>{locationLabel}
          </Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            <Ltr>#{test.testOrderId}</Ltr>
          </Typography>
          <StatusBadge status={dynamicBadge.status} label={dynamicBadge.label} shape={dynamicBadge.shape} />
        </Box>

        {/* Center: Step text or timer countdown */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0, flex: 1, justifyContent: "center" }}>
          <Typography
            noWrap
            sx={{
              fontSize: 12,
              fontWeight: effectiveIsIncubating ? 600 : 500,
              fontVariantNumeric: "tabular-nums",
              color: effectiveIsIncubating ? theme.custom.status.info.text : "text.secondary"
            }}
          >
            {centerText}
          </Typography>
        </Box>

        {/* Right: "Open Workflow ->" Link + 24x24px Chevron Toggle */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
          <Tooltip
            title={
              awaitingPreparation
                ? t("assignedCard.prepTooltip")
                : ""
            }
          >
            {/* span: a disabled MUI Button fires no events, so the tooltip
                needs a wrapper that still does. */}
            <span>
              <Button
                ref={openWorkflowRef}
                size="small"
                variant="text"
                data-no-row-click="true"
                disabled={awaitingPreparation}
                endIcon={<ArrowForwardIcon sx={{ fontSize: 13 }} />}
                onClick={(e) => {
                  e.stopPropagation();
                  onTestClick(test, sample);
                }}
                sx={{
                  color: theme.palette.primary.main,
                  fontSize: 12,
                  fontWeight: 700,
                  p: 0,
                  minWidth: "auto",
                  textTransform: "none",
                  "&:hover": { bgcolor: "transparent", textDecoration: "underline" }
                }}
              >
                {t("assignedCard.openWorkflow")}
              </Button>
            </span>
          </Tooltip>

          {canOfferOverride && (
            <Button
              size="small"
              variant="outlined"
              data-no-row-click="true"
              aria-label={t("assignedCard.grantOverrideAria", { testCode: test.testCode })}
              onClick={(e) => {
                e.stopPropagation();
                setOverrideOpen(true);
              }}
              sx={{ fontSize: 12, textTransform: "none", py: 0.25, px: 1 }}
            >
              {t("assignedCard.grantOverride")}
            </Button>
          )}
          {/* Chevron button: 24x24px. Shown when step requires media lot + incubator setup */}
          {!effectiveIsIncubating && test.status !== "Approved" && requiresMediaSetup && !awaitingPreparation && (
            <Tooltip title={submitting ? busyAria : expanded ? t("assignedCard.closeQuickSetup") : t("assignedCard.openQuickSetup")}>
              <IconButton
                size="small"
                data-no-row-click="true"
                aria-label={submitting ? busyAria : quickSetupAria}
                aria-expanded={expanded}
                aria-controls={expanded ? drawerId : undefined}
                aria-disabled={submitting ? true : undefined}
                onClick={handleToggleExpand}
                sx={{
                  width: 24,
                  height: 24,
                  p: 0,
                  color: expanded ? theme.palette.primary.main : "text.secondary",
                  bgcolor: expanded ? "action.selected" : "transparent",
                  borderRadius: 0.75,
                  border: "1px solid",
                  borderColor: expanded ? theme.palette.primary.main : "divider",
                  "&:hover": { bgcolor: "action.hover" }
                }}
              >
                {expanded ? (
                  <KeyboardArrowUpIcon sx={{ fontSize: 16 }} />
                ) : (
                  <KeyboardArrowDownIcon sx={{ fontSize: 16 }} />
                )}
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>

      {startOutcome && !outcomeInDrawer && <Box sx={{ mt: 0.5 }}>{outcomeNode}</Box>}

      {/* 2. Temporary Quick-Action Drawer. The click is stopped on the Collapse itself so
          no part of the open drawer, its padding included, opens the workflow. */}
      <Collapse in={expanded} timeout="auto" unmountOnExit onClick={(e) => e.stopPropagation()}>
        <Box
          id={drawerId}
          ref={drawerRef}
          data-no-row-click="true"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={stopKeysExceptEscape}
          sx={{
            mt: 1,
            pt: 1,
            borderTop: "1px dashed",
            borderColor: "divider"
          }}
        >
          {showDrawerLoading ? (
            <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.5 }}>
              <CircularProgress size={14} aria-hidden="true" />
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("assignedCard.loadingRequirements")}
              </Typography>
            </Box>
          ) : (
            <>
          {error && (
            <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, py: 0.5 }}>
              <Box role="alert">
                <Typography sx={{ fontSize: 12, color: "error.main" }}>{error}</Typography>
              </Box>
              <Button
                size="small"
                variant="outlined"
                data-no-row-click="true"
                onClick={reload}
                sx={{ fontSize: 12, textTransform: "none", py: 0, px: 1 }}
              >
                {t("quickAction.retry")}
              </Button>
            </Box>
          )}
          {requiresMediaSetup ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                flexWrap: { xs: "wrap", sm: "nowrap" },
                gap: 1
              }}
            >
              {/* Media Lot Dropdown (height: 28px). Read-only, not disabled, while a request
                  runs or Start is blocked, so keyboard focus is never dropped. */}
              <Select<number | "">
                size="small"
                displayEmpty
                data-no-row-click="true"
                readOnly={selectionsLocked}
                SelectDisplayProps={selectionsLocked ? { "aria-disabled": true } : undefined}
                value={selectedMediaId}
                onChange={(e) => setSelectedMediaId(e.target.value === "" ? "" : Number(e.target.value))}
                sx={{
                  height: 28,
                  fontSize: 12,
                  flex: 1,
                  minWidth: 160,
                  bgcolor: "background.paper",
                  "& .MuiSelect-select": { py: 0.5, px: 1 }
                }}
                inputProps={{ "aria-label": t("assignedCard.mediaLotAria") }}
              >
                <MenuItem value="" sx={{ fontSize: 12 }}>
                  <em>{t("assignedCard.selectMediaLot", { names: permittedMaterialNames || t("assignedCard.approvedFallback") })}</em>
                </MenuItem>
                {matchingMedia.map((m) => (
                  <MenuItem key={m.id} value={m.id} sx={{ fontSize: 12, py: 0.5 }}>
                    <Ltr>{m.lotNumber}</Ltr> {m.materialName ? `(${m.materialName})` : ""}
                  </MenuItem>
                ))}
                {matchingMedia.length === 0 && (
                  <MenuItem disabled value="" sx={{ fontSize: 12 }}>
                    {t("assignedCard.noReleasedLots")}
                  </MenuItem>
                )}
              </Select>

              {/* Incubator Dropdown (height: 28px) */}
              <Select<number | "">
                size="small"
                displayEmpty
                data-no-row-click="true"
                readOnly={selectionsLocked}
                SelectDisplayProps={selectionsLocked ? { "aria-disabled": true } : undefined}
                value={selectedIncubatorId}
                onChange={(e) => setSelectedIncubatorId(e.target.value === "" ? "" : Number(e.target.value))}
                sx={{
                  height: 28,
                  fontSize: 12,
                  flex: 1,
                  minWidth: 150,
                  bgcolor: "background.paper",
                  "& .MuiSelect-select": { py: 0.5, px: 1 }
                }}
                inputProps={{ "aria-label": t("assignedCard.incubatorAria") }}
              >
                <MenuItem value="" sx={{ fontSize: 12 }}>
                  <em>{t("assignedCard.incubatorRange", { min: stage1TempMin, max: stage1TempMax })}</em>
                </MenuItem>
                {matchingIncubators.map((inc) => (
                  <MenuItem key={inc.id} value={inc.id} sx={{ fontSize: 12, py: 0.5 }}>
                    <Ltr>{inc.code}</Ltr> (<Ltr>{inc.setPointTemperature}°C</Ltr>)
                  </MenuItem>
                ))}
                {matchingIncubators.length === 0 && (
                  <MenuItem disabled value="" sx={{ fontSize: 12 }}>
                    {t("assignedCard.noMatchingIncubator")}
                  </MenuItem>
                )}
              </Select>

              {/* Primary Action Button (height: 28px). aria-disabled, not disabled, while a
                  request runs or Start is blocked: the click guards live in the hook. */}
              <Button
                size="small"
                variant="contained"
                data-no-row-click="true"
                disabled={!selectedMediaId || !selectedIncubatorId}
                aria-disabled={selectionsLocked ? true : undefined}
                onClick={() => void handleStartIncubation()}
                sx={{
                  height: 28,
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: "none",
                  px: 1.5,
                  whiteSpace: "nowrap",
                  "&[aria-disabled='true']": {
                    bgcolor: "action.disabledBackground",
                    color: "action.disabled",
                    boxShadow: "none"
                  }
                }}
              >
                {submitting && !checking ? t("assignedCard.starting") : ctaLabel}
              </Button>
            </Box>
            {/* Always mounted so assistive technology announces the pending text when it appears. */}
            <Box role="status" aria-live="polite">
              {submitting && (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <CircularProgress size={14} aria-hidden="true" />
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                    {checking ? t("quickAction.checkingStatus") : t("quickAction.pendingStatus")}
                  </Typography>
                </Box>
              )}
            </Box>
            {outcomeInDrawer && outcomeNode}
            </Box>
          ) : (
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", py: 0.25 }}>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("assignedCard.requiresFullWorkflow")}
              </Typography>
              <Button
                size="small"
                variant="text"
                data-no-row-click="true"
                onClick={() => onTestClick(test, sample)}
                sx={{ fontSize: 12, fontWeight: 700, p: 0, textTransform: "none" }}
              >
                {t("assignedCard.openWorkflowArrow")}
              </Button>
            </Box>
          )}
            </>
          )}

          <Box
            data-no-row-click="true"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={stopKeysExceptEscape}
            sx={{ mt: 1.5, display: "flex", flexDirection: "column", gap: 1 }}
          >
            <Box>
              <RaiseDeviationButton
                targetType="TestOrder"
                targetId={test.testOrderId}
                sectionId={sample.labSectionId ?? null}
                onRaised={() => setQualityRefreshKey((k) => k + 1)}
              />
            </Box>
            <QualityRecordsPanel
              targetType="TestOrder"
              targetId={test.testOrderId}
              refreshKey={qualityRefreshKey}
              compact
            />
          </Box>
        </Box>
      </Collapse>
      {canOfferOverride && overrideOpen && test.assignedAnalystId != null && (
        <Box data-no-row-click="true" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <OverrideDialog
            open
            testOrderId={test.testOrderId}
            testLabel={test.testCode}
            candidates={[
              {
                userId: test.assignedAnalystId,
                fullName: test.assignedAnalystName ?? String(test.assignedAnalystId)
              }
            ]}
            defaultAnalystUserId={test.assignedAnalystId}
            onClose={() => setOverrideOpen(false)}
            onGranted={() => {
              setOverrideOpen(false);
              onActionComplete();
            }}
          />
        </Box>
      )}
    </Paper>
  );
}
