import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { i18n, useTranslation } from "../../../i18n";
import { TestWorkflowService } from "../services/TestWorkflowService";
import { lookupCache, ReleasedMediaItem, IncubatorEquipmentItem } from "../../../services/lookupCache";
import { MAINTENANCE_HEADER } from "../../../services/maintenanceSignal";
import { CurrentStepResponse, PreviousStepDetail, TestWorkflowStepDto } from "../types/testWorkflowTypes";

const STEP_CACHE_TTL_MS = 60 * 1000; // 1 minute
const stepCache = new Map<number, { data: CurrentStepResponse; timestamp: number }>();

export function invalidateStepCache(testOrderId?: number) {
  if (testOrderId != null) {
    stepCache.delete(testOrderId);
  } else {
    stepCache.clear();
  }
}

// Cards stay mounted while another dialog changes their test's state (for
// example a stage change made in the workflow dialog). Dropping the cached step
// and telling the mounted card is what makes it read the server again.
const stepRefreshListeners = new Set<(testOrderId: number) => void>();

export function refreshStep(testOrderId: number) {
  stepCache.delete(testOrderId);
  stepRefreshListeners.forEach((listener) => listener(testOrderId));
}

interface ApiErrorShape {
  message?: string;
  response?: { status?: number; data?: { message?: string }; headers?: Record<string, unknown> };
}

function asApiError(err: unknown): ApiErrorShape {
  return typeof err === "object" && err !== null ? (err as ApiErrorShape) : {};
}

// While maintenance mode is on the API answers writes with 503 and this
// header. That is the server's definite refusal, not an unanswered request.
function isMaintenanceRefusal(err: ApiErrorShape): boolean {
  return err.response?.status === 503 && String(err.response.headers?.[MAINTENANCE_HEADER] ?? "").toLowerCase() === "on";
}

// The server did not answer (no response, 408) or failed (any 5xx). The
// request may or may not have been applied, so this is neither a refusal nor a
// success: the caller must ask the server before saying either.
function isAmbiguousFailure(err: ApiErrorShape): boolean {
  if (isMaintenanceRefusal(err)) return false;
  const status = err.response?.status;
  return status == null || status === 408 || status >= 500;
}

// An end time is only usable when it parses. A missing or invalid value is
// "unknown", never "already passed".
function secondsUntil(endUtc: string | null | undefined): number | null {
  if (!endUtc) return null;
  const endMs = new Date(endUtc).getTime();
  if (Number.isNaN(endMs)) return null;
  return Math.max(0, Math.floor((endMs - Date.now()) / 1000));
}

export interface ActiveIncubation {
  incubationEndUtc: string | null | undefined;
  // null = the server gave no usable end time; never read it as zero.
  remainingSeconds: number | null;
  isLocked: boolean;
  mediaName: string | null | undefined;
  incubatorName: string | null | undefined;
  incubatorSetTemp: number | null | undefined;
}

// The OPEN incubation of the current step. A two-stage step also has completed
// rows with the same step name; their lot, incubator and temperature are
// history, never the incubation that is running.
function findOpenIncubationRow(data: CurrentStepResponse | null): PreviousStepDetail | null {
  const step = data?.step;
  if (!step) return null;
  return (data?.previousSteps ?? []).find((p) => p.stepName === step.stepName && p.status === "Incubating") ?? null;
}

// Active incubation resolution (inspects the open row, shared TSB, or incubation lock).
// Medium, incubator and temperature come from the open row only; a value the
// row does not carry is omitted, never filled from configuration.
function resolveActiveIncubation(data: CurrentStepResponse | null): ActiveIncubation | null {
  if (!data) return null;
  const step = data.step;
  const openRow = findOpenIncubationRow(data);

  // 1. Direct incubationLock from the server
  if (data.incubationLock?.incubationEndUtc) {
    const endUtc = data.incubationLock.incubationEndUtc;
    return {
      incubationEndUtc: endUtc,
      remainingSeconds: data.incubationLock.remainingSeconds ?? secondsUntil(endUtc),
      isLocked: data.incubationLock.isLocked,
      mediaName: openRow?.mediaName || openRow?.lotNumber,
      incubatorName: openRow?.incubatorName,
      incubatorSetTemp: openRow?.incubatorSetTemp
    };
  }

  // 2. Shared TSB summary (for pathogen session test orders)
  if (
    step &&
    (step.stepType === "BrothEnrichment" || step.stepName.toLowerCase().includes("tsb")) &&
    data.sharedTsbSummary
  ) {
    const tsb = data.sharedTsbSummary;
    const endUtc = tsb.incubationEndUtc || tsb.minReadyAt;
    return {
      incubationEndUtc: endUtc,
      remainingSeconds: secondsUntil(endUtc),
      isLocked: tsb.isLocked ?? !tsb.isCompleted,
      mediaName: tsb.mediaLotNumber,
      incubatorName: tsb.incubatorCode,
      incubatorSetTemp: null
    };
  }

  // 3. The incubation row of the ACTIVE step that is still incubating
  if (openRow) {
    const endUtc = openRow.incubationEndUtc;
    return {
      incubationEndUtc: endUtc,
      remainingSeconds: secondsUntil(endUtc),
      isLocked: true,
      mediaName: openRow.mediaName || openRow.lotNumber,
      incubatorName: openRow.incubatorName,
      incubatorSetTemp: openRow.incubatorSetTemp
    };
  }

  return null;
}

function isIncubatingData(data: CurrentStepResponse | null): boolean {
  return Boolean(
    data?.incubationLock != null || findOpenIncubationRow(data) || resolveActiveIncubation(data) != null
  );
}

function readCachedStep(testOrderId: number): CurrentStepResponse | null {
  const cached = stepCache.get(testOrderId);
  return cached && Date.now() - cached.timestamp < STEP_CACHE_TTL_MS ? cached.data : null;
}

// The server runs an incubation. When its lot or incubator is not what the user
// chose, the user did not start it: say what is running instead.
function describeOtherStart(
  data: CurrentStepResponse,
  selection: { lot: string | null; incubatorNames: string[] }
): { lot: string | null; incubator: string | null } | null {
  const row = findOpenIncubationRow(data);
  if (!row) return null;
  const lotDiffers = row.lotNumber != null && selection.lot != null && row.lotNumber !== selection.lot;
  const incubatorDiffers =
    row.incubatorName != null && selection.incubatorNames.length > 0 && !selection.incubatorNames.includes(row.incubatorName);
  return lotDiffers || incubatorDiffers ? { lot: row.lotNumber, incubator: row.incubatorName } : null;
}

// What the last start attempt left behind, for one step of one test order.
// - refused: the server answered with an error (its own message is kept).
// - differentStart: the server already runs an incubation that was started
//   with other selections than the user's.
// - notRecordedYet / unconfirmed / savedNotRefreshed: the server's state is not
//   known; Start stays blocked until the user's own check says otherwise.
// - notRecordedConfirmed: a second, user-made read still shows no incubation.
type OutcomeBody =
  | { kind: "refused"; message: string }
  | { kind: "differentStart"; lot: string | null; incubator: string | null; message: string | null }
  | { kind: "notRecordedYet" }
  | { kind: "notRecordedConfirmed" }
  | { kind: "unconfirmed" }
  | { kind: "savedNotRefreshed" };

export type StartOutcome = { id: number; stepName: string } & OutcomeBody;

type ReconcileMode = "saved" | "ambiguous" | "recheck" | "refused";

interface UseTestStepQuickActionOptions {
  testOrderId: number;
  testCode: string;
  expanded: boolean;
  // False when the card never reads step data (closed tests), so the
  // current-step call - 12-26 queries each - is not made at all.
  enabled?: boolean;
  // Changes when the test's server-side state changes. Cards stay mounted
  // across register reloads, so this is what makes them refetch their step.
  refreshKey?: string;
  onSuccess?: () => void;
}

export function useTestStepQuickAction({
  testOrderId,
  testCode,
  expanded,
  enabled = true,
  refreshKey,
  onSuccess
}: UseTestStepQuickActionOptions) {
  const { t } = useTranslation("testingWorkspace");
  const [stepLoading, setStepLoading] = useState(false);
  const [lookupsLoading, setLookupsLoading] = useState(false);
  const loading = (enabled && stepLoading) || lookupsLoading;
  // "start" = the start request itself; "check" = a read of the server state.
  const [busyKind, setBusyKind] = useState<"start" | "check" | null>(null);
  const submitting = busyKind !== null;
  const [stepError, setStepError] = useState<string | null>(null);
  const [lookupsError, setLookupsError] = useState<string | null>(null);
  const error = stepError ?? lookupsError;
  const [startOutcome, setStartOutcomeState] = useState<StartOutcome | null>(null);
  const outcomeRef = useRef<StartOutcome | null>(null);
  const outcomeIdRef = useRef(0);

  const [currentStepData, setCurrentStepData] = useState<CurrentStepResponse | null>(() => readCachedStep(testOrderId));

  const [releasedMedia, setReleasedMedia] = useState<ReleasedMediaItem[]>([]);
  const [incubators, setIncubators] = useState<IncubatorEquipmentItem[]>([]);

  const [selectedMediaId, setSelectedMediaId] = useState<number | "">("");
  const [selectedIncubatorId, setSelectedIncubatorId] = useState<number | "">("");

  // Bumped whenever this hook starts or stops serving a test order (switch,
  // A -> B -> A, StrictMode double effects, unmount). An answer is written only
  // when the epoch it started in is still the current one.
  const epochRef = useRef(0);
  // One sequence for every read of the step (load and reconcile): only the
  // latest may write state or cache.
  const loadSeqRef = useRef(0);
  const lookupsSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const reconcileAbortRef = useRef<AbortController | null>(null);
  // Synchronous one-request guard: `disabled` only takes effect after a render.
  const submitRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => {
    onSuccessRef.current = onSuccess;
  });
  useEffect(() => {
    epochRef.current += 1;
    submitRef.current = false;
    return () => {
      epochRef.current += 1;
      loadAbortRef.current?.abort();
      reconcileAbortRef.current?.abort();
    };
  }, [testOrderId]);

  const setOutcome = useCallback((outcome: StartOutcome | null) => {
    outcomeRef.current = outcome;
    setStartOutcomeState(outcome);
  }, []);
  const makeOutcome = (stepName: string, body: OutcomeBody): StartOutcome => {
    outcomeIdRef.current += 1;
    return { id: outcomeIdRef.current, stepName, ...body };
  };

  // The card is reused for another test order: nothing of the old record
  // (step data, selections, messages, pending state) may carry over.
  const [trackedTestOrderId, setTrackedTestOrderId] = useState(testOrderId);
  if (trackedTestOrderId !== testOrderId) {
    setTrackedTestOrderId(testOrderId);
    setCurrentStepData(readCachedStep(testOrderId));
    setSelectedMediaId("");
    setSelectedIncubatorId("");
    setBusyKind(null);
    setStepLoading(false);
    setLookupsLoading(false);
    setOutcome(null);
    setStepError(null);
    setLookupsError(null);
  }

  // A fresh read that shows another step ends every start outcome. One that shows
  // an incubation of the same step answers "did it start?", but a refusal and a
  // different start are the server's answer already: the register reload that
  // follows them must not erase the message before the user has read it.
  const applyLoadedStep = useCallback(
    (data: CurrentStepResponse) => {
      const outcome = outcomeRef.current;
      if (!outcome) return;
      const keepsUntilDismissed = outcome.kind === "refused" || outcome.kind === "differentStart";
      if (data.step?.stepName !== outcome.stepName || (isIncubatingData(data) && !keepsUntilDismissed)) {
        setOutcome(null);
        setSelectedMediaId("");
        setSelectedIncubatorId("");
      }
    },
    [setOutcome]
  );

  const loadStep = useCallback(
    async (forceRefresh = false) => {
      // A start or check is running: its own read decides, and its pending
      // status must not be replaced by a background load.
      if (submitRef.current) return;
      const cached = stepCache.get(testOrderId);
      if (!forceRefresh && cached && Date.now() - cached.timestamp < STEP_CACHE_TTL_MS) {
        setCurrentStepData(cached.data);
        applyLoadedStep(cached.data);
        return;
      }
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const epoch = epochRef.current;
      loadSeqRef.current += 1;
      const seq = loadSeqRef.current;
      const isCurrent = () => epoch === epochRef.current && seq === loadSeqRef.current && !controller.signal.aborted;
      setStepLoading(true);
      setStepError(null);
      try {
        const data = await TestWorkflowService.getCurrentStep(testOrderId, controller.signal);
        if (!isCurrent()) return;
        stepCache.set(testOrderId, { data, timestamp: Date.now() });
        setCurrentStepData(data);
        applyLoadedStep(data);
      } catch (err) {
        if (!isCurrent()) return;
        setStepError(asApiError(err).response?.data?.message || i18n.t("quickAction.loadError", { ns: "testingWorkspace", testCode }));
      } finally {
        if (isCurrent()) setStepLoading(false);
      }
    },
    [testOrderId, testCode, applyLoadedStep]
  );

  // Media lots and incubators only feed the quick-setup drawer, so they load
  // when it opens. Starting an incubation marks them stale (lot availability
  // changes), and the next open refreshes them. The mark is cleared only after
  // a refresh that succeeded.
  const lookupsStaleRef = useRef(false);
  const loadLookups = useCallback(
    async (forceRefresh = false): Promise<boolean> => {
      const epoch = epochRef.current;
      lookupsSeqRef.current += 1;
      const seq = lookupsSeqRef.current;
      const isCurrent = () => epoch === epochRef.current && seq === lookupsSeqRef.current;
      setLookupsLoading(true);
      setLookupsError(null);
      try {
        const [mediaList, incubatorList] = await Promise.all([
          lookupCache.getReleasedMedia(forceRefresh),
          lookupCache.getIncubators(forceRefresh)
        ]);
        if (!isCurrent()) return false;
        setReleasedMedia(mediaList);
        setIncubators(incubatorList);
        return true;
      } catch (err) {
        if (!isCurrent()) return false;
        setLookupsError(asApiError(err).response?.data?.message || i18n.t("quickAction.loadError", { ns: "testingWorkspace", testCode }));
        return false;
      } finally {
        if (isCurrent()) setLookupsLoading(false);
      }
    },
    [testCode]
  );

  const lastRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (!enabled) return;
    const stateChanged = lastRefreshKeyRef.current !== refreshKey;
    lastRefreshKeyRef.current = refreshKey;
    void loadStep(stateChanged);
    // A re-run, a switch, disabling and unmount all stop the read in flight.
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [enabled, refreshKey, loadStep]);

  useEffect(() => {
    if (!enabled) return;
    const listener = (changedId: number) => {
      if (changedId === testOrderId) void loadStep(true);
    };
    stepRefreshListeners.add(listener);
    return () => {
      stepRefreshListeners.delete(listener);
    };
  }, [enabled, testOrderId, loadStep]);

  useEffect(() => {
    if (!expanded) return;
    const forceRefresh = lookupsStaleRef.current;
    void loadLookups(forceRefresh).then((ok) => {
      if (ok && forceRefresh) lookupsStaleRef.current = false;
    });
  }, [expanded, loadLookups]);

  const step: TestWorkflowStepDto | null = currentStepData?.step ?? null;

  // Derive permitted media
  const permittedProductIds = useMemo(() => {
    return new Set((step?.stepMedia ?? []).map((m) => m.mediaProductId));
  }, [step]);

  const matchingMedia = useMemo(() => {
    const now = new Date();
    return releasedMedia.filter((m) => {
      const isAllowedMaterial = m.material?.mediaProductId != null && permittedProductIds.has(m.material.mediaProductId);
      const isReleased = m.isReleasedForUse && m.status === "Active";
      const notExpired = !m.expiryDate || new Date(m.expiryDate) > now;
      return isAllowedMaterial && isReleased && notExpired;
    });
  }, [releasedMedia, permittedProductIds]);

  const permittedMaterialNames = useMemo(() => {
    return (step?.stepMedia ?? []).map((m) => m.mediaProductName).filter(Boolean).join(t("quickAction.orJoiner"));
  }, [step, t]);

  // Derive temperature and duration constraints based on selected media or step media
  const selectedMediaLot = useMemo(() => {
    return releasedMedia.find((m) => m.id === selectedMediaId);
  }, [releasedMedia, selectedMediaId]);

  const selectedStepMedium = useMemo(() => {
    return (step?.stepMedia ?? []).find((m) => selectedMediaLot?.material?.mediaProductId != null && m.mediaProductId === selectedMediaLot.material.mediaProductId);
  }, [step, selectedMediaLot]);

  const activeMedium = selectedStepMedium ?? (step?.stepMedia?.length === 1 ? step.stepMedia[0] : null);

  // The chosen medium's own Test Master window; otherwise the step window the
  // server resolved - never a locally computed or default value. These feed the
  // setup form only, never the display of a running incubation.
  const stage1TempMin = activeMedium?.tempMin ?? step?.temperatureMin ?? 0;
  const stage1TempMax = activeMedium?.tempMax ?? step?.temperatureMax ?? 0;
  const stage1IncMinHours = activeMedium?.incubationMinHours ?? step?.incubationMinHours ?? 0;
  const stage1IncMaxHours = activeMedium?.incubationMaxHours ?? step?.incubationMaxHours ?? 0;

  // Eligible incubators matching temperature range
  const matchingIncubators = useMemo(() => {
    return incubators.filter((i) => {
      if (i.setPointTemperature == null) return false;
      if (i.calibrationStatus && i.calibrationStatus.toLowerCase() === "expired") return false;
      return i.setPointTemperature >= stage1TempMin && i.setPointTemperature <= stage1TempMax;
    });
  }, [incubators, stage1TempMin, stage1TempMax]);

  const activeIncubation = useMemo(() => resolveActiveIncubation(currentStepData), [currentStepData]);

  const openIncubationRow = useMemo(() => findOpenIncubationRow(currentStepData), [currentStepData]);

  const isIncubating = Boolean(
    currentStepData?.incubationLock != null ||
    openIncubationRow ||
    activeIncubation != null
  );

  // null = no usable server end time. Callers must not read it as "finished".
  const remainingSeconds = activeIncubation?.remainingSeconds ?? null;
  const incubationEndUtc = activeIncubation?.incubationEndUtc;

  // Step requires media + incubator setup
  const requiresMediaSetup = Boolean(
    step &&
    !isIncubating &&
    !currentStepData?.allStepsComplete &&
    (step.stepType === "PlateCount" ||
      step.stepType === "BrothEnrichment" ||
      step.stepType === "SelectiveBroth" ||
      step.stepType === "SelectivePlating")
  );

  // Dynamic CTA label
  const ctaLabel = useMemo(() => {
    if (!step) return t("quickAction.startIncubation");
    if (step.stepType === "BrothEnrichment" || step.stepType === "SelectiveBroth") return t("quickAction.startBrothIncubation");
    if (step.stepType === "SelectivePlating") return t("quickAction.startPlatingIncubation");
    if (step.stepType === "PlateCount") return t("quickAction.startIncubation");
    return t("quickAction.startIncubation");
  }, [step, t]);

  // Start is offered again only when the server's state is known.
  const startBlocked =
    startOutcome?.kind === "notRecordedYet" ||
    startOutcome?.kind === "unconfirmed" ||
    startOutcome?.kind === "savedNotRefreshed";

  // What the user chose, to compare with what the server turns out to run.
  const currentSelection = () => {
    const lot = releasedMedia.find((m) => m.id === selectedMediaId)?.lotNumber ?? null;
    const inc = incubators.find((i) => i.id === selectedIncubatorId);
    return { lot, incubatorNames: inc ? [inc.code, inc.name].filter(Boolean) : [] };
  };

  // Reads the server's current step, the only source of what happened.
  const reconcile = async (params: {
    epoch: number;
    requestedId: number;
    stepName: string;
    mode: ReconcileMode;
    selection: { lot: string | null; incubatorNames: string[] };
    refusal?: string;
  }) => {
    const { epoch, requestedId, stepName, mode, selection, refusal } = params;
    loadAbortRef.current?.abort();
    reconcileAbortRef.current?.abort();
    const controller = new AbortController();
    reconcileAbortRef.current = controller;
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const isCurrent = () => epoch === epochRef.current && seq === loadSeqRef.current && !controller.signal.aborted;
    try {
      const data = await TestWorkflowService.getCurrentStep(requestedId, controller.signal);
      if (!isCurrent()) return;
      stepCache.set(requestedId, { data, timestamp: Date.now() });
      setCurrentStepData(data);
      setStepError(null);
      const incubating = isIncubatingData(data);

      if (mode === "refused") {
        // The server said no. If it nevertheless runs an incubation, show it;
        // the server's own message stays readable either way.
        if (incubating) {
          const other = describeOtherStart(data, selection);
          if (other) {
            setOutcome(makeOutcome(stepName, { kind: "differentStart", lot: other.lot, incubator: other.incubator, message: refusal ?? null }));
          }
          onSuccessRef.current?.();
        }
        return;
      }
      if (mode === "saved") {
        setSelectedMediaId("");
        setSelectedIncubatorId("");
        setOutcome(null);
        onSuccessRef.current?.();
        return;
      }
      if (incubating) {
        const other = describeOtherStart(data, selection);
        setSelectedMediaId("");
        setSelectedIncubatorId("");
        setOutcome(
          other ? makeOutcome(stepName, { kind: "differentStart", lot: other.lot, incubator: other.incubator, message: null }) : null
        );
        onSuccessRef.current?.();
        return;
      }
      // Not incubating. One read is not proof: Start unlocks only after a
      // second, user-made read that still shows nothing recorded.
      setOutcome(makeOutcome(stepName, { kind: mode === "recheck" ? "notRecordedConfirmed" : "notRecordedYet" }));
    } catch {
      if (!isCurrent()) return;
      if (mode === "refused") return;
      setOutcome(makeOutcome(stepName, { kind: mode === "saved" ? "savedNotRefreshed" : "unconfirmed" }));
    } finally {
      if (isCurrent()) setStepLoading(false);
    }
  };

  // Execute start incubation. Never throws: every outcome is in `startOutcome`.
  const handleStartIncubation = async () => {
    if (submitRef.current || startBlocked) return;
    if (!step || !selectedMediaId || !selectedIncubatorId) {
      setOutcome(makeOutcome(step?.stepName ?? "", { kind: "refused", message: t("quickAction.selectMediaAndIncubator") }));
      return;
    }
    const epoch = epochRef.current;
    const requestedId = testOrderId;
    const stepName = step.stepName;
    const selection = currentSelection();
    submitRef.current = true;
    setOutcome(null);
    setBusyKind("start");
    try {
      try {
        if (step.stepType === "SelectivePlating") {
          await TestWorkflowService.startSelectivePlatingIncubation(
            requestedId,
            stepName,
            Number(selectedMediaId),
            Number(selectedIncubatorId)
          );
        } else {
          await TestWorkflowService.selectMedia(
            requestedId,
            stepName,
            Number(selectedMediaId),
            Number(selectedIncubatorId)
          );
        }
      } catch (err) {
        // The request may have been applied: lots and the step state can have
        // changed, so cached copies are dropped either way.
        invalidateStepCache(requestedId);
        lookupsStaleRef.current = true;
        if (epoch !== epochRef.current) return;
        const apiErr = asApiError(err);
        if (isAmbiguousFailure(apiErr)) {
          // No usable answer: ask the server. The POST is never sent again here.
          await reconcile({ epoch, requestedId, stepName, mode: "ambiguous", selection });
        } else {
          const message =
            apiErr.response?.data?.message || (isMaintenanceRefusal(apiErr) ? apiErr.message : undefined) || t("quickAction.startFailed");
          setOutcome(makeOutcome(stepName, { kind: "refused", message }));
          await reconcile({ epoch, requestedId, stepName, mode: "refused", selection, refusal: message });
        }
        return;
      }
      invalidateStepCache(requestedId);
      lookupsStaleRef.current = true;
      if (epoch !== epochRef.current) return;
      await reconcile({ epoch, requestedId, stepName, mode: "saved", selection });
    } finally {
      if (epoch === epochRef.current) {
        submitRef.current = false;
        setBusyKind(null);
      }
    }
  };

  // "Refresh" / "Check again": reads the server state only, never re-posts.
  const refreshStartStatus = async () => {
    if (submitRef.current) return;
    const outcome = outcomeRef.current;
    if (!outcome || !startBlocked) return;
    const epoch = epochRef.current;
    const requestedId = testOrderId;
    const mode: ReconcileMode =
      outcome.kind === "savedNotRefreshed" ? "saved" : outcome.kind === "notRecordedYet" ? "recheck" : "ambiguous";
    submitRef.current = true;
    setBusyKind("check");
    try {
      await reconcile({ epoch, requestedId, stepName: outcome.stepName, mode, selection: currentSelection() });
    } finally {
      if (epoch === epochRef.current) {
        submitRef.current = false;
        setBusyKind(null);
      }
    }
  };

  // A refusal or "checked" message stays until the user changes a selection,
  // retries or closes; the blocking outcomes only leave through a read.
  const dismissStartMessage = () => {
    const outcome = outcomeRef.current;
    if (outcome && (outcome.kind === "refused" || outcome.kind === "notRecordedConfirmed" || outcome.kind === "differentStart")) {
      setOutcome(null);
    }
  };

  const changeMedia = (value: number | "") => {
    if (submitRef.current || startBlocked) return;
    setSelectedMediaId(value);
    dismissStartMessage();
  };
  const changeIncubator = (value: number | "") => {
    if (submitRef.current || startBlocked) return;
    setSelectedIncubatorId(value);
    dismissStartMessage();
  };

  return {
    loading,
    lookupsLoading,
    submitting,
    checking: busyKind === "check",
    error,
    currentStepData,
    step,
    requiresMediaSetup,
    matchingMedia,
    permittedMaterialNames,
    matchingIncubators,
    selectedMediaId,
    setSelectedMediaId: changeMedia,
    selectedIncubatorId,
    setSelectedIncubatorId: changeIncubator,
    startOutcome,
    startBlocked,
    refreshStartStatus,
    dismissStartMessage,
    stage1TempMin,
    stage1TempMax,
    stage1IncMinHours,
    stage1IncMaxHours,
    isIncubating,
    activeIncubation,
    remainingSeconds,
    incubationEndUtc,
    openIncubationRow,
    ctaLabel,
    handleStartIncubation,
    reload: () => {
      void loadStep(true);
      if (expanded) void loadLookups(true);
    }
  };
}
