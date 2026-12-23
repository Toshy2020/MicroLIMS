import { useState, useEffect, useRef } from "react";
import {
  Box,
  Typography,
  Stack,
  Stepper,
  Step,
  StepButton,
  Chip,
  Alert,
  Button,
  TextField,
  CircularProgress
} from "@mui/material";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { PathogenTestingSessionDto } from "../types/pathogenSessionTypes";
import { PathogenSessionService } from "../services/PathogenSessionService";
import { SessionOverviewPanel } from "./SessionOverviewPanel";
import { SharedTsbEnrichmentPanel } from "./SharedTsbEnrichmentPanel";
import { DownstreamWorkflowsPanel } from "./DownstreamWorkflowsPanel";
import { PrimaryObservationMatrixPanel } from "./PrimaryObservationMatrixPanel";
import { BatchConfirmatoryPlatingPanel } from "./BatchConfirmatoryPlatingPanel";
import { SessionReviewPanel } from "./SessionReviewPanel";
import { DialogBodySkeleton } from "../../../components/DialogBodySkeleton";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { brandColors } from "../../../theme";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { FieldHint, hintDescribedBy } from "../../../components/FieldHint";
import { hints } from "../hints";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { AppDialog } from "../../../components/AppDialog";
import { PhotoRecordingContext } from "../../../components/photos/PhotoRecordingContext";
import { DialogBusyContext, DialogBusyStateContext, useDialogBusyCounter } from "../../../components/DialogBusyContext";

interface Props {
  open: boolean;
  sampleId: number | null;
  labTimeZoneId?: string;
  sampleStatus?: string;
  onClose: () => void;
  onSessionUpdated?: (updatedSession: PathogenTestingSessionDto) => void;
  onSessionCompleted?: () => void;
}

const STEP_KEYS = [
  "overview",              // Step 0
  "sharedTsb",             // Step 1
  "testWorkflows",         // Step 2
  "primaryMatrix",         // Step 3 (Panel A)
  "confirmatoryPlating",   // Step 4 (Panel B)
  "reviewComplete"         // Step 5 (Panel C)
] as const;

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const apiErr = err as { response?: { data?: { message?: string } }; message?: string };
    return apiErr.response?.data?.message ?? apiErr.message ?? fallback;
  }
  return fallback;
}

export function PathogenSessionDialog({ open, sampleId, labTimeZoneId, sampleStatus, onClose, onSessionUpdated, onSessionCompleted }: Props) {
  const { t } = useTranslation("testingWorkspace");
  const { permissions } = useAuth();
  const dialogBusy = useDialogBusyCounter();
  // Reset discards every step record and result for the sample - Section Head only.
  const canResetSession = permissions.includes(PERMISSIONS.TEST_WORKFLOW_SUPERVISE);
  const [activeStep, setActiveStep] = useState(0);
  const [session, setSession] = useState<PathogenTestingSessionDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !sampleId) {
      setSession(null);
      setActiveStep(0);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    PathogenSessionService.getSession(sampleId)
      .then((data) => {
        setSession(data);
        if (data.completedResultCount > 0 && data.completedResultCount === data.requiredResultCount) {
          setActiveStep(5); // Review & Complete
        } else if (data.completedResultCount > 0 || data.resultMatrix.some((c) => c.primaryObservation)) {
          setActiveStep(3); // Primary Matrix
        } else if (data.sharedTsb.isStarted) {
          setActiveStep(1); // Shared TSB
        } else {
          setActiveStep(0);
        }
      })
      .catch((err: unknown) => {
        setError(getErrorMessage(err, t("pathogenSession.dialog.loadError")));
      })
      .finally(() => setLoading(false));
  }, [open, sampleId, t]);

  const handleSessionUpdated = (updated: PathogenTestingSessionDto) => {
    setSession(updated);
    if (onSessionUpdated) {
      onSessionUpdated(updated);
    }
  };

  const handleCompleted = (completed: PathogenTestingSessionDto) => {
    setSession(completed);
    if (onSessionCompleted) {
      onSessionCompleted();
    }
    onClose();
  };

  // Confirmatory readings typed but not saved: leaving the screen (closing, another step, back) asks first.
  const [readingsDirty, setReadingsDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const leaveOrAsk = (leave: () => void) => {
    if (readingsDirty) setPendingLeave(() => leave);
    else leave();
  };

  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetReason, setResetReason] = useState("");
  const [resetting, setResetting] = useState(false);
  const resetCancelRef = useRef<HTMLButtonElement | null>(null);
  const resetInFlightRef = useRef(false);

  const handleResetSession = async () => {
    if (!sampleId || resetInFlightRef.current || resetting || !resetReason.trim()) return;
    resetInFlightRef.current = true;
    setResetting(true);
    setError(null);
    try {
      const updated = await PathogenSessionService.resetSession(sampleId, resetReason || t("pathogenSession.dialog.defaultResetReason"));
      setSession(updated);
      setActiveStep(0);
      setResetDialogOpen(false);
      setResetReason("");
      if (onSessionUpdated) {
        onSessionUpdated(updated);
      }
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("pathogenSession.dialog.resetFailed")));
    } finally {
      resetInFlightRef.current = false;
      setResetting(false);
    }
  };

  const hasEligibleConfirmations = session
    ? session.resultMatrix.some(
        (c) =>
          c.isEligibleForConfirmation ||
          c.primaryObservation === "GrowthConforming" ||
          c.primaryObservation === "GrowthNonConforming" ||
          c.confirmationStatus === "Eligible" ||
          c.confirmationStatus === "InProgress" ||
          c.confirmationStatus === "Complete" ||
          (c.confirmatoryPlates && c.confirmatoryPlates.length > 0)
      )
    : false;

  const canReview = session &&
    session.completedResultCount === session.requiredResultCount &&
    session.requiredResultCount > 0 &&
    !session.sharedTsb.isIncubating;

  return (
    <FloatingDialog
      open={open}
      busy={dialogBusy.busy || resetting}
      onClose={() => { if (!dialogBusy.busy && !resetting) leaveOrAsk(onClose); }}
      maxWidth="xl"
      paperSx={{
        borderRadius: 2.5,
        minHeight: "85vh",
        maxHeight: "92vh",
        bgcolor: "background.paper"
      }}
      titleSx={{
        bgcolor: brandColors.sectionTitle,
        color: "common.white",
        py: 2,
        px: 3
      }}
      title={
        <Stack component="span" direction="row" spacing={1.5} sx={{
          alignItems: "center"
        }}>
          <Box
            component="span"
            sx={{
              width: 38,
              height: 38,
              borderRadius: 2,
              flexShrink: 0,
              bgcolor: "rgba(255,255,255,0.15)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <ScienceOutlinedIcon sx={{ fontSize: 24, color: "common.white" }} />
          </Box>
          <Box component="span" sx={{ display: "block" }}>
            <Typography component="span" sx={{ display: "block", fontSize: 17, fontWeight: 800, color: "common.white", lineHeight: 1.2 }}>
              {t("pathogenSession.dialog.title")}
            </Typography>
            {session && (
              <Typography component="span" sx={{ display: "block", fontSize: 12, color: "rgba(255,255,255,0.85)", mt: 0.25 }}>
                <Trans
                  i18nKey="pathogenSession.dialog.sessionSubtitle"
                  ns="testingWorkspace"
                  values={{
                    sessionId: session.sessionId,
                    sampleRef: session.sampleReferenceNumber,
                    department: session.departmentOrAreaName
                  }}
                  components={{ strong: <strong />, ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
            )}
          </Box>
        </Stack>
      }
      titleActions={
        <>
          {session && (
            <Chip
              label={session.overallSessionStatusDisplay ?? session.overallSessionStatus}
              size="small"
              sx={{
                bgcolor: "rgba(255,255,255,0.2)",
                color: "common.white",
                fontWeight: 700,
                fontSize: 12
              }}
            />
          )}
          {session && canResetSession && (
            <Button
              variant="outlined"
              size="small"
              startIcon={<RestartAltIcon />}
              disabled={dialogBusy.busy}
              onClick={() => setResetDialogOpen(true)}
              sx={{
                color: "common.white",
                borderColor: "rgba(255,255,255,0.4)",
                fontSize: 12,
                fontWeight: 600,
                "&:hover": { borderColor: "common.white", bgcolor: "rgba(255,255,255,0.1)" }
              }}
            >
              {t("pathogenSession.dialog.resetSession")}
            </Button>
          )}
        </>
      }
      subHeader={
        session && (
          <Box sx={{ px: { xs: 2, sm: 4 }, overflowX: "auto", pt: 2.5, pb: 1.5, bgcolor: "background.paper" }}>
            <Stepper nonLinear activeStep={activeStep}>
              {STEP_KEYS.map((stepKey, index) => {
                const isTsbStep = index === 1;
                const hasTsb = session.assignedTests.some((testItem) => testItem.requiresTsb);
                const isConfirmatoryStep = index === 4;
                const isConfDisabled = isConfirmatoryStep && !hasEligibleConfirmations;
                const isReviewStep = index === 5;
                const isReviewDisabled = isReviewStep && !canReview;
                const isNaturallyDisabled = isConfDisabled || isReviewDisabled;
                const isStepDisabled = isNaturallyDisabled || dialogBusy.busy;

                let stepLabelSuffix = "";
                if (isTsbStep && !hasTsb) stepLabelSuffix = t("pathogenSession.dialog.naSuffix");
                if (isConfirmatoryStep && !hasEligibleConfirmations) stepLabelSuffix = t("pathogenSession.dialog.naSuffix");

                return (
                  <Step key={stepKey} disabled={isStepDisabled}>
                    <StepButton
                      disabled={isStepDisabled}
                      onClick={() => {
                        if (!isStepDisabled && index !== activeStep) {
                          leaveOrAsk(() => setActiveStep(index));
                        }
                      }}
                      sx={{
                        "& .MuiStepLabel-label": {
                          fontWeight: activeStep === index ? 800 : 600,
                          fontSize: 13
                        }
                      }}
                    >
                      <Stack direction="row" spacing={0.5} sx={{
                        alignItems: "center"
                      }}>
                        <span>{t(`pathogenSession.dialog.steps.${stepKey}`)} {stepLabelSuffix}</span>
                        {isNaturallyDisabled && <LockOutlinedIcon sx={{ fontSize: 12, color: "text.secondary" }} />}
                      </Stack>
                    </StepButton>
                  </Step>
                );
              })}
            </Stepper>
          </Box>
        )
      }
    >
      {loading && <DialogBodySkeleton blocks={4} blockHeight={56} />}
      {error && !session && <Alert severity="error">{error}</Alert>}

      {session && (
        <DialogBusyContext.Provider value={dialogBusy.contextValue}>
        <DialogBusyStateContext.Provider value={dialogBusy.busy}>
        <PhotoRecordingContext.Provider
          value={{
            locked: ["Approved", "Rejected", "Cancelled", "Voided"].includes(sampleStatus ?? "")
              || ["Approved", "Rejected", "Cancelled", "Voided"].includes(session.overallSessionStatus),
            timeZone: labTimeZoneId
          }}
        >
        <Box>
          {activeStep === 0 && (
            <SessionOverviewPanel
              session={session}
              onStartWorkflow={() => {
                const hasTsb = session.assignedTests.some((t) => t.requiresTsb);
                setActiveStep(hasTsb ? 1 : 2);
              }}
            />
          )}

          {activeStep === 1 && (
            <SharedTsbEnrichmentPanel
              session={session}
              onUpdated={handleSessionUpdated}
              onNext={() => setActiveStep(2)}
            />
          )}

          {activeStep === 2 && (
            <DownstreamWorkflowsPanel
              session={session}
              onNext={() => setActiveStep(3)}
            />
          )}

          {activeStep === 3 && (
            <PrimaryObservationMatrixPanel
              session={session}
              onUpdated={handleSessionUpdated}
              onNext={(skipToReview) => {
                if (skipToReview || !hasEligibleConfirmations) {
                  setActiveStep(5);
                } else {
                  setActiveStep(4);
                }
              }}
            />
          )}

          {activeStep === 4 && (
            <BatchConfirmatoryPlatingPanel
              session={session}
              onBack={() => leaveOrAsk(() => setActiveStep(3))}
              onNext={() => setActiveStep(5)}
              onUpdated={handleSessionUpdated}
              onDirtyChange={setReadingsDirty}
            />
          )}

          {activeStep === 5 && (
            <SessionReviewPanel
              session={session}
              onSessionCompleted={handleCompleted}
              onBackToMatrix={() => setActiveStep(3)}
            />
          )}
        </Box>
        </PhotoRecordingContext.Provider>
        </DialogBusyStateContext.Provider>
        </DialogBusyContext.Provider>
      )}

      <ConfirmationDialog
        open={pendingLeave !== null}
        destructive
        title={t("pathogenSession.dialog.unsavedReadingsTitle")}
        message={t("pathogenSession.dialog.unsavedReadingsMessage")}
        confirmText={t("pathogenSession.dialog.unsavedReadingsConfirm")}
        cancelText={t("pathogenSession.dialog.unsavedReadingsKeep")}
        onConfirm={() => {
          const leave = pendingLeave;
          setPendingLeave(null);
          setReadingsDirty(false);
          leave?.();
        }}
        onCancel={() => setPendingLeave(null)}
      />

      {/* Reset Confirmation Dialog */}
      <AppDialog
        open={resetDialogOpen}
        title={t("pathogenSession.dialog.resetConfirmTitle")}
        titleSx={{ fontWeight: 700 }}
        busy={resetting}
        showClose={false}
        mobileFullScreen={false}
        maxWidth="sm"
        initialFocusRef={resetCancelRef}
        onClose={() => { if (!resetting) setResetDialogOpen(false); }}
        paperSx={{ borderRadius: 2 }}
        actions={
          <Box sx={{ px: 2, pb: 1, display: "flex", gap: 1 }}>
            <Button ref={resetCancelRef} autoFocus onClick={() => setResetDialogOpen(false)} disabled={resetting}>{t("pathogenSession.dialog.cancel")}</Button>
            <Button
              variant="contained"
              color="error"
              onClick={handleResetSession}
              disabled={resetting || !resetReason.trim()}
              startIcon={resetting ? <CircularProgress size={16} color="inherit" /> : <RestartAltIcon />}
            >
              {resetting ? t("pathogenSession.dialog.resetting") : t("pathogenSession.dialog.confirmReset")}
            </Button>
          </Box>
        }
      >
        <Typography variant="body2" sx={{ mb: 2 }}>
          <Trans
            i18nKey="pathogenSession.dialog.resetConfirmBody"
            ns="testingWorkspace"
            values={{ sampleRef: session?.sampleReferenceNumber ?? "" }}
            components={{ strong: <strong />, ltr: <Ltr>{null}</Ltr> }}
          />
        </Typography>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start", minWidth: 0 }}>
          <TextField
            slotProps={{ input: { "aria-describedby": hintDescribedBy("pathogen-reason-for-reset") } }}
            label={t("pathogenSession.dialog.resetReasonLabel")}
            fullWidth
            size="small"
            value={resetReason}
            onChange={(e) => setResetReason(e.target.value)}
            placeholder={t("pathogenSession.dialog.resetReasonPlaceholder")}
            multiline
            rows={2}
          />
          <FieldHint id="pathogen-reason-for-reset" label={t("pathogenSession.dialog.resetReasonHintLabel")} hint={hints.reasonForReset} />
        </Stack>
      </AppDialog>
    </FloatingDialog>
  );
}
