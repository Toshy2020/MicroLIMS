import { useEffect, useRef, useState } from "react";
import { Alert, Button, Chip, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  ChemistryLimitFields,
  LimitFields,
  type LimitValues,
  PanelSection,
  emptyLimits
} from "../../../../components/configHierarchy";
import { TestCodePicker, type ExternalTestDefs } from "../../../../components/TestCodePicker";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { useEditableTestCodes, type EditableCodesStatus } from "../../../../hooks/useEditableTestCodes";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { useTestDefinitions } from "../../../../hooks/useTestDefinitions";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { AfterCleaningConfigService } from "../services/AfterCleaningConfigService";
import { AC_COUNT_TYPES, type MachinePart, type PartConfig } from "../acConfigTypes";
import { mergeAcCountConfig, validateAcPhyschemLimit } from "./acCountHelpers";

interface CountProps {
  open: boolean;
  part: MachinePart | null;
  config: PartConfig | null;
  onClose: () => void;
  onSaved: (message: string, partId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  editableCodes?: Set<string>;
  editableCodesStatus?: EditableCodesStatus;
  onRetryEditableCodes?: () => void;
  testDefs?: ExternalTestDefs;
}

function AcCountTestPanelInner(
  props: Omit<CountProps, "testDefs" | "editableCodes" | "editableCodesStatus"> & {
    testDefs: ExternalTestDefs;
    editableCodes?: Set<string>;
    editableCodesStatus: EditableCodesStatus;
  }
) {
  const {
    open, part, config: openedConfig, onClose, onSaved, onDirtyChange,
    editableCodes, editableCodesStatus, onRetryEditableCodes, testDefs
  } = props;
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<PartConfig | null>(null);
  const userTouchedLimitRef = useRef(false);
  const [currentConfig, setCurrentConfig] = useState<PartConfig | null>(null);
  const [touched, setTouched] = useState(false);
  const [showLimitErrors, setShowLimitErrors] = useState(false);

  const { options: testDefinitions, error: testDefsError = false, loading: testDefsLoading = false, reload: reloadTestDefs } = testDefs;
  const ownershipUnknown = editableCodesStatus !== "loaded";

  const [testType, setTestType] = useState(AC_COUNT_TYPES[0].value);
  const [testCode, setTestCode] = useState("");
  const [limits, setLimits] = useState<LimitValues>(emptyLimits);
  const [conflicts, setConflicts] = useState<Partial<Record<"testType" | "testCode" | "limits", string>>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("machinePartConfiguration", open && currentConfig ? currentConfig.id : null);

  const activeDef = testDefinitions.find((td) => td.code === testCode);
  const isHplc = activeDef?.workflowType === "HplcMethodAssay";
  const isIcp = activeDef?.workflowType === "IcpMethodAssay";
  const isMethodLimit = isHplc || isIcp;
  const methodCheckUnknown = Boolean(testCode) && !activeDef && Boolean(testDefsError || testDefsLoading);
  // Only a physicochemical test has a technique in the server's answer.
  const isPhyschem = activeDef ? Boolean(activeDef.cleaningTechnique) : currentConfig?.limitType != null;
  // The technique is the server's answer; only an unknown test falls back to its stored limit.
  const technique = activeDef ? activeDef.cleaningTechnique : (currentConfig?.limitType === "Qualitative" ? "UV" : undefined);
  const isUv = technique === "UV";

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedConfig;
    setCurrentConfig(openedConfig);
    setTestType(openedConfig?.testType ?? AC_COUNT_TYPES[0].value);
    setTestCode(openedConfig?.testCode ?? "");
    if (openedConfig) {
      const def = testDefinitions.find((td) => td.code === openedConfig.testCode);
      const isMethod = def?.workflowType === "HplcMethodAssay" || def?.workflowType === "IcpMethodAssay";
      if (isMethod) {
        setLimits(emptyLimits);
      } else {
        const isChem = def ? Boolean(def.cleaningTechnique) : openedConfig.limitType != null;
        const tech = def ? def.cleaningTechnique : (openedConfig.limitType === "Qualitative" ? "UV" : undefined);
        setLimits({
          alertLimit: openedConfig.alertLimit ?? "",
          actionLimit: openedConfig.actionLimit ?? "",
          specLimit: openedConfig.specLimit ?? "",
          unit: openedConfig.unit ?? "",
          limitType: openedConfig.limitType ?? (isChem ? (tech === "UV" ? "Qualitative" : "Range") : "Range"),
          lowerLimit: openedConfig.lowerLimit ?? null,
          upperLimit: openedConfig.upperLimit ?? null,
          lowerInclusive: openedConfig.lowerInclusive ?? true,
          upperInclusive: openedConfig.upperInclusive ?? true,
          expectedResultText: openedConfig.expectedResultText ?? (tech === "UV" ? "No peaks" : "")
        });
      }
    } else {
      setLimits(emptyLimits);
    }
    setConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setTouched(false);
    setShowLimitErrors(false);
    userTouchedLimitRef.current = false;
    setReloading(false);
    setError(null);
    // Do NOT reset typed values when testDefinitions finishes loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedConfig?.id, part?.id]);

  const handleReload = async () => {
    if (!currentConfig || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await AfterCleaningConfigService.getPartConfigurations(currentConfig.machinePartId)) as PartConfig[];
      const fresh = list.find((x) => x.id === currentConfig.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("afterCleaning.count.deletedByOther", { defaultValue: "This test configuration was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentConfig;
      const { merged, conflicts: nextConflicts } = mergeAcCountConfig(
        { testType, testCode, limits },
        before,
        fresh,
        isPhyschem,
        userTouchedLimitRef.current,
        t
      );
      snapshotRef.current = fresh;
      setCurrentConfig(fresh);
      setDeletedByOther(false);
      setShowLimitErrors(false);
      setTestType(merged.testType);
      setTestCode(merged.testCode);
      setLimits({
        alertLimit: merged.alertLimit,
        actionLimit: merged.actionLimit,
        specLimit: merged.specLimit,
        unit: merged.unit,
        limitType: merged.limitType,
        lowerLimit: merged.lowerLimit,
        upperLimit: merged.upperLimit,
        lowerInclusive: merged.lowerInclusive,
        upperInclusive: merged.upperInclusive,
        expectedResultText: merged.expectedResultText
      });
      setConflicts(nextConflicts);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const handleTestCodeChange = (newCode: string) => {
    setTouched(true);
    setTestCode(newCode);
    setConflicts((prev) => ({ ...prev, testCode: undefined }));
    const def = testDefinitions.find((td) => td.code === newCode);
    const isMethod = def?.workflowType === "HplcMethodAssay" || def?.workflowType === "IcpMethodAssay";
    if (isMethod) {
      setLimits(emptyLimits);
      return;
    }
    const isChem = Boolean(def?.cleaningTechnique);
    if (isChem) {
      const tech = def?.cleaningTechnique;
      if (tech === "Other") {
        // Nothing is filled in for an other test: a range with empty fields.
        setLimits({ ...emptyLimits, limitType: "Range" });
      } else if (tech === "UV") {
        setLimits((prev) => ({
          ...prev,
          limitType: "Qualitative",
          lowerLimit: null,
          upperLimit: null,
          expectedResultText: prev.expectedResultText || "No peaks"
        }));
      } else {
        setLimits((prev) => ({
          ...prev,
          limitType: prev.limitType === "Qualitative" ? "Range" : (prev.limitType ?? "Range"),
          lowerLimit: typeof prev.lowerLimit === "number" && Number.isNaN(prev.lowerLimit) ? null : prev.lowerLimit,
          upperLimit: typeof prev.upperLimit === "number" && Number.isNaN(prev.upperLimit) ? null : prev.upperLimit
        }));
      }
    }
  };

  const save = async () => {
    if (deletedByOther || ownershipUnknown || !part) return;
    if (!testCode) return setError(t("afterCleaning.count.chooseTest"));
    if (methodCheckUnknown) return setError(t("afterCleaning.count.methodCheckLocked"));

    if (isPhyschem && !isMethodLimit) {
      const err = validateAcPhyschemLimit(limits, isUv, t);
      if (err) {
        setShowLimitErrors(true);
        return setError(err);
      }
    }

    setSaving(true);
    setError(null);
    setSaveConflict(false);

    let spec = limits.specLimit;
    if (isPhyschem && !isMethodLimit) {
      const type = limits.limitType ?? (isUv ? "Qualitative" : "Range");
      if (type === "Range") {
        if (limits.lowerLimit != null && limits.upperLimit != null) spec = `${limits.lowerLimit}-${limits.upperLimit}`;
        else if (limits.lowerLimit != null) spec = `NLT ${limits.lowerLimit}`;
        else if (limits.upperLimit != null) spec = `NMT ${limits.upperLimit}`;
      } else if (type === "NotMoreThan") spec = limits.upperLimit != null ? `NMT ${limits.upperLimit}` : "";
      else if (type === "NotLessThan") spec = limits.lowerLimit != null ? `NLT ${limits.lowerLimit}` : "";
      else if (type === "Qualitative") spec = limits.expectedResultText ?? "";
    }

    const extra = isPhyschem && !isMethodLimit
      ? {
          limitType: limits.limitType ?? (isUv ? "Qualitative" : "Range"),
          lowerLimit: limits.lowerLimit ?? null,
          upperLimit: limits.upperLimit ?? null,
          lowerInclusive: limits.lowerInclusive ?? true,
          upperInclusive: limits.upperInclusive ?? true,
          expectedResultText: limits.expectedResultText ?? null
        }
      : undefined;

    const alertLimit = isMethodLimit ? "" : limits.alertLimit;
    const actionLimit = isMethodLimit ? "" : limits.actionLimit;
    const specLimit = isMethodLimit ? "" : (isPhyschem ? spec : limits.specLimit);
    const unit = isMethodLimit ? "" : limits.unit;

    try {
      if (currentConfig) {
        await AfterCleaningConfigService.updatePartConfiguration(
          currentConfig.id, testType, testCode, alertLimit, actionLimit, specLimit, false, unit, currentConfig.version, extra
        );
        noteOwnSave("machinePartConfiguration", currentConfig.id);
      } else {
        await AfterCleaningConfigService.createPartConfiguration(
          part.id, testType, testCode, alertLimit, actionLimit, specLimit, false, unit, extra
        );
      }
      setTouched(false);
      onSaved(currentConfig ? t("afterCleaning.count.updated", { part: part.name }) : t("afterCleaning.count.added", { part: part.name }), part.id);
    } catch (e: unknown) {
      if (isConflictError(e) && currentConfig) setSaveConflict(true);
      setError(getErrorMessage(e, t("afterCleaning.count.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const unitHint = AC_COUNT_TYPES.find((ct) => ct.value === testType)?.unitHint;

  return (
    <PlaceSidePanel
      open={open}
      overline={part?.name}
      title={currentConfig ? (isPhyschem ? t("afterCleaning.count.editTest") : t("afterCleaning.count.editCount")) : (isPhyschem ? t("afterCleaning.count.addTest") : t("afterCleaning.count.addSwabRinse"))}
      dirty={touched}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther || ownershipUnknown || methodCheckUnknown}
      saveLabel={currentConfig ? t("afterCleaning.count.saveChanges") : t("afterCleaning.count.addTest")}
      error={error}
      errorAction={
        saveConflict && currentConfig ? (
          <Button color="inherit" size="small" onClick={() => void handleReload()}>
            {t("places.reloadLatestVersion")}
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onSave={save}
      onDirtyChange={onDirtyChange}
    >
      {open && currentConfig && !deletedByOther && (
        <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
      )}
      {ownershipUnknown && (
        <Alert
          severity="warning"
          action={
            onRetryEditableCodes ? (
              <Button color="inherit" size="small" onClick={onRetryEditableCodes}>
                {t("afterCleaning.page.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("places.editableCodesUnknown")}
        </Alert>
      )}
      {testDefsError && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={() => void reloadTestDefs().catch(() => {})}>
              {t("afterCleaning.page.retry")}
            </Button>
          }
        >
          {t("afterCleaning.prep.testDefsLoadError")}
        </Alert>
      )}
      <PanelSection title={t("afterCleaning.count.section1")}>
        <div>
          <TextField
            fullWidth select size="small" label={t("afterCleaning.count.sampleType")} value={testType}
            onChange={(e) => { setTouched(true); setTestType(e.target.value); setConflicts((prev) => ({ ...prev, testType: undefined })); }}
          >
            {AC_COUNT_TYPES.map((ct) => (
              <MenuItem key={ct.value} value={ct.value}>
                {t(`afterCleaning.sampleTypes.${ct.value}`, { defaultValue: ct.label })}
              </MenuItem>
            ))}
          </TextField>
          {conflicts.testType && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.testType} />}
        </div>
        <div>
          <TestCodePicker
            value={testCode}
            onChange={handleTestCodeChange}
            label={t("afterCleaning.count.test")}
            editableCodes={ownershipUnknown ? new Set<string>() : editableCodes}
            testDefs={testDefs}
            stored={{
              frozen: t("places.frozen", { defaultValue: "Frozen" }),
              loadFailed: t("afterCleaning.prep.testDefsLoadError"),
              retry: t("afterCleaning.page.retry")
            }}
          />
          {conflicts.testCode && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.testCode} />}
        </div>
        {isPhyschem && technique && (
          <Stack direction="row" useFlexGap spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("afterCleaning.group.label")}</Typography>
            <Chip size="small" variant="outlined" label={t(`afterCleaning.group.${technique}`)} />
            {(technique === "UV" || technique === "Other") && (
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("afterCleaning.group.setInTestMaster")}</Typography>
            )}
          </Stack>
        )}
      </PanelSection>
      <PanelSection
        title={t("afterCleaning.count.section2")}
        hint={
          isMethodLimit || methodCheckUnknown
            ? undefined
            : isPhyschem
              ? (isUv
                ? t("afterCleaning.count.hintUv")
                : technique === "Other" ? t("afterCleaning.count.hintOther") : t("afterCleaning.count.hintChem"))
              : t("afterCleaning.count.hintCount", { type: t(`afterCleaning.sampleTypes.${testType}`, { defaultValue: testType }).toLowerCase(), unit: unitHint })
        }
      >
        {methodCheckUnknown ? (
          <Typography variant="body2" sx={{ color: "text.secondary", py: 1 }}>
            {t("afterCleaning.count.methodCheckLocked")}
          </Typography>
        ) : isMethodLimit ? (
          <Typography variant="body2" sx={{ color: "text.secondary", py: 1 }}>
            {isHplc ? t("afterCleaning.count.limitFromMethod") : t("afterCleaning.count.limitFromIcp")}
          </Typography>
        ) : isPhyschem ? (
          <ChemistryLimitFields
            idPrefix="ac-limit"
            value={limits}
            resetKey={`${currentConfig?.id ?? "new"}:${testCode}`}
            showErrors={showLimitErrors}
            onChange={(v) => {
              setTouched(true);
              userTouchedLimitRef.current = true;
              setLimits(v);
              setConflicts((prev) => ({ ...prev, limits: undefined }));
            }}
            unitPlaceholder={t("afterCleaning.count.unitChem")}
          />
        ) : (
          <LimitFields
            idPrefix="ac-limit"
            value={limits}
            onChange={(v) => {
              setTouched(true);
              userTouchedLimitRef.current = true;
              setLimits(v);
              setConflicts((prev) => ({ ...prev, limits: undefined }));
            }}
            unitPlaceholder={unitHint}
          />
        )}
        {conflicts.limits && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.limits} />}
      </PanelSection>
    </PlaceSidePanel>
  );
}

function AcCountTestPanelWithHooks(props: CountProps) {
  const testDefs = useTestDefinitions();
  const editable = useEditableTestCodes();
  return (
    <AcCountTestPanelInner
      {...props}
      testDefs={props.testDefs ?? testDefs}
      editableCodes={props.editableCodesStatus !== undefined ? props.editableCodes : editable.editableCodes}
      editableCodesStatus={props.editableCodesStatus ?? editable.status}
      onRetryEditableCodes={props.onRetryEditableCodes ?? editable.reload}
    />
  );
}

export function AcCountTestPanel(props: CountProps) {
  if (props.testDefs && props.editableCodesStatus !== undefined) {
    return (
      <AcCountTestPanelInner
        {...props}
        testDefs={props.testDefs}
        editableCodes={props.editableCodes}
        editableCodesStatus={props.editableCodesStatus}
      />
    );
  }
  return <AcCountTestPanelWithHooks {...props} />;
}
