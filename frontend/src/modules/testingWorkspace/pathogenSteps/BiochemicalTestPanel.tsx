import { useRef, useState } from "react";
import { useReportDialogWrite } from "../../../components/DialogBusyContext";
import { Typography, TextField, Button, Stack, Alert } from "@mui/material";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { TestWorkflowService } from "../services/TestWorkflowService";
import { TestWorkflowStepDto, AnalystDecision } from "../types/testWorkflowTypes";
import { parseWorkflowError, workflowErrorDisplayMessage } from "../utils/workflowErrors";
import { DraftRestoreNotice } from "../../../components/bench/DraftRestoreNotice";
import { useBenchDraft } from "../../../hooks/useBenchDraft";
import { useBenchMode } from "../../../theme/BenchModeContext";
import { OfflineDraftNotice, classifySaveFailure, draftHeaderArgs, useKeptOffline } from "../benchSave";
import { StepActionBar, FixedMediumRow, ObservationOptions } from "./StepLayout";

import { IsolatesPanel } from "../../identification/IsolatesPanel";
import { SectionTitle } from "../../../components/SectionTitle";
import { PhotoStrip } from "../../../components/photos/PhotoStrip";

interface BiochemicalDraftValues {
  text: string;
  organismDetected: boolean | null;
  detectionReason?: string;
}

// Explicit allow-list: analyst decision / phase is never stored in a draft.
function pickBiochemicalDraft(v: BiochemicalDraftValues): Partial<BiochemicalDraftValues> {
  return {
    text: v.text,
    organismDetected: v.organismDetected,
    ...(v.organismDetected && v.detectionReason ? { detectionReason: v.detectionReason } : {})
  };
}

type DetectionChoice = "not-detected" | "detected";

interface Props {
  testOrderId: number;
  sourcePlateResultId: number | null;
  step: TestWorkflowStepDto;
  // Outcome of the completed ConfirmatoryPlating step, exactly as reported
  // by CompletedStepSummary.outcome ("AllConforming" | "Inconclusive" | null)
  // - computed once by PathogenStepDialog and passed down rather than
  // re-derived here.
  confirmatoryOutcome: string | null;
  onSubmitted: () => void;
}

type Phase = "decision" | "form";

// GMP decision-recovery note (Task 8 scope addition):
// After an all-conforming confirmatory result, the analyst must record
// SubmitAsDetected/ProceedToBiochemical via recordAnalystDecision. That
// call is single-shot server-side (WorkflowErrorCodes.
// AnalystDecisionAlreadyRecorded) - a second attempt throws rather than
// silently succeeding. The only way this panel can be re-mounted with
// confirmatoryOutcome === "AllConforming" *and* a decision already on
// record is if ProceedToBiochemical was chosen in an earlier session
// (SubmitAsDetected finalizes the whole workflow immediately via
// FinalizeWorkflowAsync, so allStepsComplete would be true and this panel
// would never mount again). So on that specific error code, the correct
// recovery is unconditional: stop showing the decision UI and fall
// through to the biochemical form - never string-match the message.
export function BiochemicalTestPanel({ testOrderId, step, sourcePlateResultId, confirmatoryOutcome, onSubmitted }: Props) {
  const { t } = useTranslation(["testingWorkspace", "identification"]);
  const { benchMode } = useBenchMode();
  const [keptOffline, setKeptOffline] = useKeptOffline();
  const [phase, setPhase] = useState<Phase>(confirmatoryOutcome === "AllConforming" ? "decision" : "form");
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [detectionReason, setDetectionReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const decideInFlightRef = useRef(false);
  useReportDialogWrite(submitting);
  const [formError, setFormError] = useState<string | null>(null);
  // Never inferred from the free-text result - an earlier version of this
  // workflow always finalized as Detected regardless of what the result
  // text said, which produced a real false-positive pathogen result once
  // this step became reachable after an Inconclusive confirmatory reading.
  const [organismDetected, setOrganismDetected] = useState<boolean | null>(null);

  const detectionOptions: { value: DetectionChoice; title: string; detail: string }[] = [
    { value: "not-detected", title: t("pathogenSteps.biochemical.notDetected"), detail: t("pathogenSteps.biochemical.notDetectedDetail") },
    { value: "detected", title: t("pathogenSteps.biochemical.detected"), detail: t("pathogenSteps.biochemical.detectedDetail") }
  ];

  const draft = useBenchDraft<BiochemicalDraftValues>({
    formKey: "pathogen-biochemical",
    recordKey: `${testOrderId}:${step.stepName}`,
    recordVersion: null,
    title: `${step.stepName}: #${testOrderId}`,
    values: { text, organismDetected, detectionReason },
    pick: pickBiochemicalDraft,
    enabled: benchMode && phase === "form"
  });

  const restoreDraft = () => {
    const saved = draft.acceptRestore();
    if (!saved) return;
    setDetectionReason(saved.detectionReason ?? "");
    if (typeof saved.text === "string") setText(saved.text);
    if (typeof saved.organismDetected === "boolean" || saved.organismDetected === null) {
      setOrganismDetected(saved.organismDetected);
    }
  };

  const decide = async (decision: AnalystDecision) => {
    if (decideInFlightRef.current || submitting) return;
    decideInFlightRef.current = true;
    setDecisionError(null);
    setSubmitting(true);
    try {
      await TestWorkflowService.recordAnalystDecision(testOrderId, decision);
      if (decision === "SubmitAsDetected") {
        onSubmitted();
      } else {
        setPhase("form");
      }
    } catch (e) {
      const parsed = parseWorkflowError(e);
      if (parsed.code === "ANALYST_DECISION_ALREADY_RECORDED") {
        setPhase("form");
        return;
      }
      setDecisionError(workflowErrorDisplayMessage(parsed));
    } finally {
      decideInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const submit = async () => {
    setFormError(null);
    if (organismDetected === null) { setFormError(t("pathogenSteps.biochemical.selectDetected")); return; }
    setSubmitting(true);
    try {
      await TestWorkflowService.submitBiochemical(
        testOrderId,
        {
          stepName: step.stepName,
          biochemicalResultText: text.trim() || null,
          attachmentId: null,
          organismDetected,
          detectionReason: organismDetected ? detectionReason.trim() || null : null
        },
        ...draftHeaderArgs(draft.submitHeaders())
      );
      await draft.onSubmitted();
      setKeptOffline(false);
      onSubmitted();
    } catch (e) {
      const failure = classifySaveFailure(e);
      if (failure.kind === "network") {
        setKeptOffline(true);
      } else if (failure.kind === "conflict") {
        await draft.onRejected(failure.message);
        setFormError(failure.message);
      } else {
        setFormError(workflowErrorDisplayMessage(parseWorkflowError(e)));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (phase === "decision") {
    return (
      <Stack spacing={2}>
        {decisionError && <Alert severity="error">{decisionError}</Alert>}
        <Alert severity="success">
          <Trans i18nKey="pathogenSteps.biochemical.decisionAlert" ns="testingWorkspace" components={{ strong: <strong /> }} />
        </Alert>
        <Alert severity="warning">
          {t("pathogenSteps.biochemical.decisionWarning")}
        </Alert>
        <StepActionBar>
          <Button variant="outlined" color="warning" disabled={submitting} onClick={() => decide("SubmitAsDetected")}>
            {t("pathogenSteps.biochemical.submitAsDetected")}
          </Button>
          <Button variant="contained" disabled={submitting} onClick={() => decide("ProceedToBiochemical")}>
            {t("pathogenSteps.biochemical.proceedToBiochemical")}
          </Button>
        </StepActionBar>
      </Stack>
    );
  }

  const types = step.phenotypicTestTypes?.length ? step.phenotypicTestTypes : (step.phenotypicTestType ? [step.phenotypicTestType] : []);
  return (
    <Stack spacing={2}>
      {benchMode && <DraftRestoreNotice startedAt={draft.restoredStartedAt} onRestore={restoreDraft} onDiscard={() => void draft.discard()} />}
      {benchMode && keptOffline && <OfflineDraftNotice onTryAgain={() => void submit()} />}
      {formError && <Alert severity="error">{formError}</Alert>}
      {confirmatoryOutcome === "Inconclusive" && (
        <Alert severity="warning">
          <Trans i18nKey="pathogenSteps.biochemical.inconclusiveAlert" ns="testingWorkspace" components={{ strong: <strong /> }} />
        </Alert>
      )}
      {types.length > 0 && (
        <FixedMediumRow
          label={types.length === 1 ? t("pathogenSteps.biochemical.singleTest") : t("pathogenSteps.biochemical.combinedTests")}
          mediaName={types.map((tp) => t(`pathogenSteps.biochemical.types.${tp}`, { defaultValue: tp })).join(", ")}
        />
      )}
      <SectionTitle>{t("isolates", { ns: "identification" })}</SectionTitle>
      {sourcePlateResultId != null ? (
        <IsolatesPanel key={sourcePlateResultId} testOrderId={testOrderId} workflowStepResultId={sourcePlateResultId} />
      ) : <Alert severity="info">{t("unreadSourcePlate", { ns: "identification" })}</Alert>}
      <TextField
        id="biochemical-result"
        multiline minRows={4} label={t("pathogenSteps.biochemical.resultLabel")} value={text}
        onChange={(e) => setText(e.target.value)}
        helperText={t("pathogenSteps.biochemical.identitySummaryHelper")}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t("pathogenSteps.biochemical.decisionQuestion")}
      </Typography>
      <ObservationOptions
        name="biochemical-detection"
        value={organismDetected === null ? "" : organismDetected ? "detected" : "not-detected"}
        onChange={(v) => setOrganismDetected(v === "detected")}
        options={detectionOptions}
      />
      {organismDetected && (
        <TextField
          label={t("pathogenSteps.biochemical.detectionReason")}
          value={detectionReason}
          onChange={(event) => setDetectionReason(event.target.value)}
          multiline
        />
      )}
      <PhotoStrip
        target={{ targetType: "Pending", testOrderId, stepName: step.stepName }}
        photoRequired={Boolean(step.photoRequired)}
      />
      <StepActionBar note={organismDetected === null ? t("pathogenSteps.biochemical.selectDetected") : t("pathogenSteps.biochemical.noteReady")}>
        <Button variant="contained" disabled={organismDetected === null} loading={submitting} onClick={submit}>{t("pathogenSteps.biochemical.submitResult")}</Button>
      </StepActionBar>
    </Stack>
  );
}
