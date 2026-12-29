import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  StructuredFrequencyField,
  type FrequencyValue,
  emptyFrequency,
  frequencyFrom,
  frequencyRule,
  type LimitValues,
  PanelSection
} from "../../../../components/configHierarchy";
import type { ExternalTestDefs } from "../../../../components/TestCodePicker";
import { TestCodePickerMulti } from "../../../../components/TestCodePickerMulti";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import type { EditableCodesStatus } from "../../../../hooks/useEditableTestCodes";
import { useTestDefinitions } from "../../../../hooks/useTestDefinitions";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { isTestCodeInLab } from "../WaterPreparationForm";
import { WaterConfigService } from "../services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept, WaterPointLabFrequency } from "../waterConfigTypes";
import { reloadWaterLocationAndLimits, type WaterPointConflictField } from "./reloadWaterLocation";
import { saveWaterLocationAndLimits, type PointFormFields } from "./saveWaterLocation";
import { WaterLabFrequenciesSection } from "./WaterLabFrequenciesSection";
import { WaterLocationLimitsSection } from "./WaterLocationLimitsSection";
import { buildWaterLabSections, classifyWaterTest, getInitialLimits } from "./waterLimitHelpers";

interface Props {
  open: boolean;
  point: SamplingPoint | null;
  defaultDepartmentId: number | null;
  departments: WaterDept[];
  configs: SamplingConfig[];
  isCountTest: (code: string) => boolean;
  onClose: (partialSavedPointId?: number | null) => void;
  onSaved: (message: string, savedPointId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  editableCodes?: Set<string>;
  editableCodesStatus?: EditableCodesStatus;
  onRetryEditableCodes?: () => void;
  testDefs?: ExternalTestDefs;
}

const freqKey = (f: FrequencyValue) => JSON.stringify(f);

function WaterLocationPanelInner(props: Omit<Props, "testDefs"> & { testDefs: ExternalTestDefs }) {
  const {
    open, point: openedPoint, defaultDepartmentId, departments, configs: openedConfigs,
    isCountTest, onClose, onSaved, onDirtyChange, editableCodes,
    editableCodesStatus = "loaded", onRetryEditableCodes, testDefs
  } = props;
  const { t } = useTranslation("labConfig");
  const { options, error: testDefsError = false, loading: testDefsLoading = false, reload: reloadTestDefs } = testDefs;
  const testDefsUnavailable = Boolean(testDefsError || testDefsLoading);
  const ownershipUnknown = editableCodesStatus !== "loaded";

  const snapshotPointRef = useRef<SamplingPoint | null>(null);
  const snapshotConfigsRef = useRef<SamplingConfig[]>([]);
  const savedKeysRef = useRef<Set<string>>(new Set());
  const allSavedNamesRef = useRef<Set<string>>(new Set());
  const touchedLimitsRef = useRef<Set<string>>(new Set());
  const didPartialSaveRef = useRef(false);
  const [showLimitErrors, setShowLimitErrors] = useState(false);

  const [currentPoint, setCurrentPoint] = useState<SamplingPoint | null>(null);
  const [savedConfigs, setSavedConfigs] = useState<SamplingConfig[]>([]);
  const [pointSavedSnapshot, setPointSavedSnapshot] = useState<PointFormFields | null>(null);
  const [touched, setTouched] = useState(false);
  const [code, setCode] = useState("");
  const [location, setLocation] = useState("");
  const [frequency, setFrequency] = useState<FrequencyValue>(emptyFrequency);
  const [departmentId, setDepartmentId] = useState<number | "">("");
  const [testCodes, setTestCodes] = useState<string[]>([]);
  const [limits, setLimits] = useState<Record<string, LimitValues>>({});
  const [conflicts, setConflicts] = useState<Partial<Record<WaterPointConflictField, string>>>({});
  const [limitConflicts, setLimitConflicts] = useState<Record<string, string>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);

  const [savedPointId, setSavedPointId] = useState<number | null>(null);
  const [pointVersion, setPointVersion] = useState<number | undefined>(undefined);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [labFrequencies, setLabFrequencies] = useState<WaterPointLabFrequency[]>([]);
  const [editingLabId, setEditingLabId] = useState<number | null>(null);
  const [editingFrequency, setEditingFrequency] = useState<FrequencyValue>(emptyFrequency);
  const [initialEditingFreqKey, setInitialEditingFreqKey] = useState<string>(freqKey(emptyFrequency));
  const [labSavingId, setLabSavingId] = useState<number | null>(null);
  const [labError, setLabError] = useState<string | null>(null);

  const change = useRecordChanged("waterSamplingPoint", open && currentPoint ? currentPoint.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotPointRef.current = openedPoint;
    snapshotConfigsRef.current = openedConfigs;
    savedKeysRef.current = new Set();
    allSavedNamesRef.current = new Set();
    touchedLimitsRef.current = new Set();
    didPartialSaveRef.current = false;
    setShowLimitErrors(false);
    setCurrentPoint(openedPoint);
    setSavedConfigs(openedConfigs);
    const nextCode = openedPoint?.code ?? "";
    const nextLocation = openedPoint?.location ?? "";
    const nextFreq = frequencyFrom(openedPoint);
    const nextDeptId = openedPoint?.waterDepartmentId ?? defaultDepartmentId ?? "";
    const assigned = openedPoint?.assignedTestCodes ?? [];

    setCode(nextCode);
    setLocation(nextLocation);
    setFrequency(nextFreq);
    setDepartmentId(nextDeptId);
    setTestCodes(assigned);
    setPointSavedSnapshot(
      openedPoint
        ? { code: nextCode, location: nextLocation, departmentId: nextDeptId, testCodes: assigned, frequencyKey: freqKey(nextFreq) }
        : null
    );

    const initialLimits: Record<string, LimitValues> = {};
    for (const c of openedConfigs) {
      const kind = classifyWaterTest(c.testCode, options, isCountTest, c, testDefsUnavailable);
      initialLimits[c.testCode] = getInitialLimits(c, kind === "count");
    }
    for (const tCode of assigned) {
      if (!initialLimits[tCode]) {
        const kind = classifyWaterTest(tCode, options, isCountTest, undefined, testDefsUnavailable);
        initialLimits[tCode] = getInitialLimits(undefined, kind === "count");
      }
    }
    setLimits(initialLimits);
    setConflicts({});
    setLimitConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setSavedPointId(openedPoint?.id ?? null);
    setPointVersion(openedPoint?.version);
    setLabFrequencies(openedPoint?.labFrequencies ?? []);
    setEditingLabId(null);
    setLabSavingId(null);
    setLabError(null);
    setTouched(false);
    setReloading(false);
    setError(null);
    // Do NOT depend on defaultDepartmentId, options, or t so open forms never reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedPoint?.id]);

  useEffect(() => {
    if (!open || options.length === 0) return;
    setLimits((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const c of savedConfigs) {
        if (!next[c.testCode]) {
          const kind = classifyWaterTest(c.testCode, options, isCountTest, c, testDefsUnavailable);
          next[c.testCode] = getInitialLimits(c, kind === "count");
          changed = true;
        }
      }
      for (const tCode of testCodes) {
        if (!next[tCode]) {
          const kind = classifyWaterTest(tCode, options, isCountTest, undefined, testDefsUnavailable);
          next[tCode] = getInitialLimits(undefined, kind === "count");
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [open, options, savedConfigs, testCodes, isCountTest, testDefsUnavailable]);

  const labSections = useMemo(() => buildWaterLabSections(testCodes, options), [testCodes, options]);

  const canConfigureLab = (group: { id: number; testCodes: string[] }) => {
    if (ownershipUnknown) return false;
    if (editableCodes === undefined) return true;
    return (
      group.testCodes.some((c) => editableCodes.has(c)) ||
      Array.from(editableCodes).some((c) => isTestCodeInLab(c, group.id, options))
    );
  };

  const handleReloadPoint = async () => {
    if (!currentPoint || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const res = await reloadWaterLocationAndLimits({
        t, pointId: currentPoint.id,
        beforePoint: snapshotPointRef.current ?? currentPoint,
        beforeConfigs: snapshotConfigsRef.current,
        departments, options, isCountTest,
        testDefsUnavailable,
        touchedLimits: touchedLimitsRef.current,
        current: { code, location, departmentId, testCodes, frequency, limits }
      });
      if (res.deleted || !res.freshPoint || !res.freshConfigs) {
        setDeletedByOther(true);
        setError(t("water.panel.deletedByOther"));
        return;
      }
      // Clear saved-keys memory on reload so Save sends only what differs from the fresh record.
      savedKeysRef.current = new Set();
      allSavedNamesRef.current = new Set();
      setShowLimitErrors(false);
      snapshotPointRef.current = res.freshPoint;
      snapshotConfigsRef.current = res.freshConfigs;
      setCurrentPoint(res.freshPoint);
      setDeletedByOther(false);
      setPointVersion(res.freshPoint.version);
      setSavedConfigs(res.freshConfigs);
      setLabFrequencies(res.freshPoint.labFrequencies ?? []);
      setCode(res.mergedCode ?? code);
      setLocation(res.mergedLocation ?? location);
      setDepartmentId(res.mergedDepartmentId ?? departmentId);
      setTestCodes(res.mergedTestCodes ?? testCodes);
      if (res.mergedFrequency) setFrequency(res.mergedFrequency);
      if (res.mergedLimits) setLimits(res.mergedLimits);
      setPointSavedSnapshot({
        code: res.freshPoint.code ?? "",
        location: res.freshPoint.location ?? "",
        departmentId: res.freshPoint.waterDepartmentId ?? "",
        testCodes: res.freshPoint.assignedTestCodes ?? [],
        frequencyKey: freqKey(frequencyFrom(res.freshPoint))
      });
      setConflicts(res.conflicts);
      setLimitConflicts(res.limitConflicts);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const startEditLab = (secId: number) => {
    setLabError(null);
    setEditingLabId(secId);
    const existing = labFrequencies.find((f) => f.sectionId === secId && f.frequencyType);
    const startFreq = existing ? frequencyFrom(existing) : frequencyFrom(currentPoint);
    setEditingFrequency(startFreq);
    setInitialEditingFreqKey(freqKey(startFreq));
  };

  const labFrequencyDirty = editingLabId !== null && freqKey(editingFrequency) !== initialEditingFreqKey;

  const saveLabFrequency = async (secId: number) => {
    const activePointId = savedPointId ?? currentPoint?.id;
    if (!activePointId) return setLabError(t("water.panel.saveLocationFirst"));
    if (editingFrequency.type === "Weekly" && !editingFrequency.weekday) return setLabError(t("water.panel.weeklyNeedsDay"));
    setLabSavingId(secId);
    setLabError(null);
    try {
      const updated = await WaterConfigService.setPointLabFrequency(activePointId, secId, frequencyRule(editingFrequency));
      noteOwnSave("waterPointLabFrequency", updated.id);
      setLabFrequencies((prev) => [...prev.filter((f) => f.sectionId !== secId), updated]);
      didPartialSaveRef.current = true;
      setEditingLabId(null);
    } catch (e: unknown) {
      setLabError(getErrorMessage(e, t("water.panel.labSaveError")));
    } finally {
      setLabSavingId(null);
    }
  };

  const resetLabFrequency = async (secId: number) => {
    const activePointId = savedPointId ?? currentPoint?.id;
    if (!activePointId) return;
    setLabSavingId(secId);
    setLabError(null);
    try {
      await WaterConfigService.deletePointLabFrequency(activePointId, secId);
      noteOwnSave("waterPointLabFrequency", labFrequencies.find((f) => f.sectionId === secId)?.id);
      setLabFrequencies((prev) => prev.filter((f) => f.sectionId !== secId));
      didPartialSaveRef.current = true;
      if (editingLabId === secId) setEditingLabId(null);
    } catch (e: unknown) {
      setLabError(getErrorMessage(e, t("water.panel.labResetError")));
    } finally {
      setLabSavingId(null);
    }
  };

  const reloadLabFrequency = async (pointId: number, sectionId: number) => {
    setLabError(null);
    try {
      const points = (await WaterConfigService.getSamplingPoints()) as SamplingPoint[];
      const fresh = points.find((p) => p.id === pointId)?.labFrequencies?.find((f) => f.sectionId === sectionId);
      setLabFrequencies((previous) => [...previous.filter((f) => f.sectionId !== sectionId), ...(fresh ? [fresh] : [])]);
      setEditingLabId((previous) => (previous === sectionId ? null : previous));
    } catch (e: unknown) {
      setLabError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    }
  };

  const save = async () => {
    if (deletedByOther) return;
    if (!code.trim() || departmentId === "") return setError(t("water.panel.codeAndSystemRequired"));
    if (frequency.type === "Weekly" && !frequency.weekday) return setError(t("water.panel.weeklyNeedsDay"));

    setSaving(true);
    setError(null);
    setSaveConflict(false);

    const res = await saveWaterLocationAndLimits({
      t, code, location, departmentId: Number(departmentId), frequency, testCodes, limits, options,
      isCountTest, editableCodes, ownershipUnknown, testDefsUnavailable,
      savedPointId, pointVersion, pointSavedSnapshot,
      savedKeys: savedKeysRef.current, savedConfigs
    });

    savedKeysRef.current = res.savedKeys;
    if (res.didSaveAny) didPartialSaveRef.current = true;
    setSavedPointId(res.savedPointId);
    setPointVersion(res.pointVersion);
    setPointSavedSnapshot(res.pointSavedSnapshot);
    setSavedConfigs(res.savedConfigs);
    snapshotConfigsRef.current = res.savedConfigs;
    setSaving(false);

    if (res.validationError) {
      setShowLimitErrors(true);
      return setError(res.validationError);
    }
    if (res.pointSaveError) {
      if (isConflictError(res.pointSaveErrorRaw) && currentPoint) setSaveConflict(true);
      return setError(res.pointSaveError);
    }
    if (res.failed.length > 0) {
      if (res.hadConflict && currentPoint) setSaveConflict(true);
      for (const n of res.savedNames) allSavedNamesRef.current.add(n);
      const savedList = Array.from(allSavedNamesRef.current);
      const savedSummary = savedList.length > 0 ? t("water.panel.partialSavedList", { items: savedList.join(", ") }) : "";
      setError([savedSummary, t("water.panel.limitsNotSaved", { failures: res.failed.join(" ") })].filter(Boolean).join(" "));
      return;
    }

    allSavedNamesRef.current = new Set();
    didPartialSaveRef.current = false;
    setTouched(false);
    onSaved(
      currentPoint ? t("water.panel.updated", { code: code.trim() }) : t("water.panel.added", { code: code.trim() }),
      res.savedPointId ?? undefined
    );
  };

  const deptName = departments.find((d) => d.id === departmentId)?.name;

  return (
    <PlaceSidePanel
      open={open}
      overline={deptName}
      title={currentPoint ? t("water.panel.editTitle", { code: currentPoint.code }) : t("water.panel.addTitle")}
      dirty={touched || labFrequencyDirty}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentPoint ? t("water.panel.saveChanges") : t("water.panel.addTitle")}
      error={error}
      errorAction={
        saveConflict && currentPoint ? (
          <Button color="inherit" size="small" onClick={() => void handleReloadPoint()}>
            {t("places.reloadLatestVersion")}
          </Button>
        ) : undefined
      }
      onClose={() => onClose(didPartialSaveRef.current ? (savedPointId ?? currentPoint?.id ?? null) : null)}
      onSave={save}
      onDirtyChange={onDirtyChange}
    >
      {open && currentPoint && !deletedByOther && <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReloadPoint()} />}
      <PanelSection title={t("water.panel.section1")}>
        <Stack spacing={1.5}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <div style={{ flex: 1 }}>
              <TextField fullWidth size="small" label={t("water.panel.pointCode")} required value={code} onChange={(e) => { setTouched(true); setCode(e.target.value); setConflicts((prev) => ({ ...prev, code: undefined })); }} />
              {conflicts.code && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflicts.code} />}
            </div>
            <div style={{ flex: 1 }}>
              <TextField fullWidth select size="small" label={t("water.panel.waterSystem")} required value={departmentId} onChange={(e) => { setTouched(true); setDepartmentId(Number(e.target.value)); setConflicts((prev) => ({ ...prev, departmentId: undefined })); }}>
                {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
              {conflicts.departmentId && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflicts.departmentId} />}
            </div>
          </Stack>
          <div>
            <TextField fullWidth size="small" label={t("water.panel.pointName")} placeholder={t("water.panel.pointNamePlaceholder")} value={location} onChange={(e) => { setTouched(true); setLocation(e.target.value); setConflicts((prev) => ({ ...prev, location: undefined })); }} />
            {conflicts.location && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflicts.location} />}
          </div>
          <div>
            <StructuredFrequencyField idPrefix="water-point-frequency" value={frequency} onChange={(v) => { setTouched(true); setFrequency(v); setConflicts((prev) => ({ ...prev, frequency: undefined })); }} weekdayRequired />
            {conflicts.frequency && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflicts.frequency} />}
          </div>
        </Stack>
      </PanelSection>

      <PanelSection title={t("water.panel.section2")} hint={t("water.panel.section2Hint")}>
        <TestCodePickerMulti
          value={testCodes}
          onChange={(codes) => { setTouched(true); setTestCodes(codes); setConflicts((prev) => ({ ...prev, testCodes: undefined })); }}
          label={t("water.panel.assignedTests")}
          editableCodes={editableCodes}
          ownershipUnknown={ownershipUnknown}
          testDefs={testDefs}
        />
        {conflicts.testCodes && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflicts.testCodes} />}
      </PanelSection>

      <PanelSection title={t("water.panel.section3")} hint={t("water.panel.section3Hint")}>
        <WaterLabFrequenciesSection
          open={open} pointId={savedPointId ?? currentPoint?.id ?? null} pointFrequency={frequency}
          labSections={labSections} labFrequencies={labFrequencies} editingLabId={editingLabId}
          editingFrequency={editingFrequency} editingDirty={labFrequencyDirty}
          ownershipUnknown={ownershipUnknown} onRetryOwnership={onRetryEditableCodes}
          labSavingId={labSavingId} labError={labError}
          canConfigureLab={canConfigureLab} onStartEditLab={startEditLab} onEditingFrequencyChange={setEditingFrequency}
          onSaveLabFrequency={(secId) => void saveLabFrequency(secId)} onResetLabFrequency={(secId) => void resetLabFrequency(secId)}
          onCancelEditLab={() => setEditingLabId(null)} onReloadLabFrequency={(pId, sId) => void reloadLabFrequency(pId, sId)}
        />
      </PanelSection>

      <PanelSection title={t("water.panel.section4")} hint={t("water.panel.section4Hint")}>
        {testDefsError && (
          <Alert severity="warning" sx={{ mb: 1 }} action={<Button color="inherit" size="small" onClick={() => void reloadTestDefs().catch(() => {})}>{t("water.page.retry")}</Button>}>
            {t("water.prep.testDefsLoadError")}
          </Alert>
        )}
        <WaterLocationLimitsSection
          testCodes={testCodes} options={options} configs={savedConfigs} limits={limits} limitConflicts={limitConflicts}
          isCountTest={isCountTest} editableCodes={editableCodes} ownershipUnknown={ownershipUnknown}
          testDefsUnavailable={testDefsUnavailable}
          resetKey={currentPoint?.id ?? "new"}
          showErrors={showLimitErrors}
          onChangeLimit={(testCode, next) => {
            setTouched(true);
            touchedLimitsRef.current.add(testCode);
            setLimits((prev) => ({ ...prev, [testCode]: next }));
            setLimitConflicts((prev) => { const copy = { ...prev }; delete copy[testCode]; return copy; });
          }}
        />
        {testDefsError && testCodes.length > 0 && (
          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("water.panel.testListMissingNote")}</Typography>
        )}
      </PanelSection>
    </PlaceSidePanel>
  );
}

function WaterLocationPanelWithHook(props: Omit<Props, "testDefs">) {
  const testDefs = useTestDefinitions();
  return <WaterLocationPanelInner {...props} testDefs={testDefs} />;
}

export function WaterLocationPanel({ testDefs, ...props }: Props) {
  if (testDefs) return <WaterLocationPanelInner {...props} testDefs={testDefs} />;
  return <WaterLocationPanelWithHook {...props} />;
}
