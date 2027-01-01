import { useEffect, useRef, useState } from "react";
import { Button, MenuItem, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  LimitFields,
  type LimitValues,
  PanelSection,
  emptyLimits
} from "../../../../components/configHierarchy";
import { TestCodePicker, type ExternalTestDefs } from "../../../../components/TestCodePicker";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { isConflictError, mergeLimitGroup, PlaceConflictNote, PlaceSidePanel, toLimitGroup } from "../../places";
import { EMConfigService } from "../services/EMConfigService";
import { EM_TEST_TYPES, type EmRoom, type RoomTestConfig, emTestType } from "../emConfigTypes";

interface ConfigProps {
  open: boolean;
  room: EmRoom | null;
  config: RoomTestConfig | null;
  onClose: () => void;
  onSaved: (message: string, roomId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  testDefs?: ExternalTestDefs;
}

export function EmTestConfigPanel({ open, room, config: openedConfig, onClose, onSaved, onDirtyChange, testDefs }: ConfigProps) {
  const { t } = useTranslation("labConfig");
  const typeLabel = (value: string) => t(`environmentalMonitoring.testTypes.${value}`, { defaultValue: emTestType(value)?.label ?? value });
  const snapshotRef = useRef<RoomTestConfig | null>(null);
  const userTouchedLimitRef = useRef(false);
  const [currentConfig, setCurrentConfig] = useState<RoomTestConfig | null>(null);
  const [touched, setTouched] = useState(false);
  const [testType, setTestType] = useState(EM_TEST_TYPES[0].value);
  const [testCode, setTestCode] = useState("");
  const [limits, setLimits] = useState<LimitValues>(emptyLimits);
  const [conflicts, setConflicts] = useState<Partial<Record<"testType" | "testCode" | "limits", string>>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("roomTestConfiguration", open && currentConfig ? currentConfig.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedConfig;
    setCurrentConfig(openedConfig);
    setTestType(openedConfig?.testType ?? EM_TEST_TYPES[0].value);
    setTestCode(openedConfig?.testCode ?? "");
    setLimits(
      openedConfig
        ? {
            alertLimit: openedConfig.alertLimit ?? "",
            actionLimit: openedConfig.actionLimit ?? "",
            specLimit: openedConfig.specLimit ?? "",
            unit: openedConfig.unit ?? ""
          }
        : emptyLimits
    );
    setConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setTouched(false);
    userTouchedLimitRef.current = false;
    setReloading(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedConfig?.id, room?.id]);

  const handleReload = async () => {
    if (!currentConfig || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await EMConfigService.getRoomTestConfigurations(currentConfig.roomId)) as RoomTestConfig[];
      const fresh = list.find((x) => x.id === currentConfig.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("environmentalMonitoring.testPanel.deletedByOther", { defaultValue: "This test configuration was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentConfig;
      const { merged, conflicts: found } = mergeReloadedFields(
        { testType, testCode },
        { testType: before.testType ?? "", testCode: before.testCode ?? "" },
        { testType: fresh.testType ?? "", testCode: fresh.testCode ?? "" },
        ["testType", "testCode"]
      );
      const { merged: mergedLimits, conflict: limitConflict } = mergeLimitGroup({
        current: toLimitGroup(limits),
        before: toLimitGroup(before),
        fresh: toLimitGroup(fresh),
        isCount: true,
        userTouched: userTouchedLimitRef.current,
        t
      });
      snapshotRef.current = fresh;
      setCurrentConfig(fresh);
      setDeletedByOther(false);
      setTestType(merged.testType);
      setTestCode(merged.testCode);
      setLimits((prev) => ({
        ...prev,
        alertLimit: mergedLimits.alertLimit,
        actionLimit: mergedLimits.actionLimit,
        specLimit: mergedLimits.specLimit,
        unit: mergedLimits.unit
      }));

      const nextConflicts: Partial<Record<"testType" | "testCode" | "limits", string>> = {};
      for (const c of found) {
        if (c.field === "testType") nextConflicts.testType = typeLabel(String(c.savedValue));
        else if (c.field === "testCode") nextConflicts.testCode = String(c.savedValue);
      }
      if (limitConflict) nextConflicts.limits = limitConflict;
      setConflicts(nextConflicts);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const type = emTestType(testType);

  const save = async () => {
    if (deletedByOther || !room) return;
    if (!testCode) return setError(t("environmentalMonitoring.testPanel.chooseTest"));
    if (type?.needsUnit && !limits.unit.trim()) return setError(t("environmentalMonitoring.testPanel.unitRequired", { type: typeLabel(testType) }));
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    try {
      if (currentConfig) {
        await EMConfigService.updateRoomTestConfiguration(
          currentConfig.id,
          testType,
          testCode,
          limits.alertLimit,
          limits.actionLimit,
          limits.specLimit,
          limits.unit,
          currentConfig.version
        );
        noteOwnSave("roomTestConfiguration", currentConfig.id);
      } else {
        await EMConfigService.createRoomTestConfiguration(
          room.id,
          testType,
          testCode,
          limits.alertLimit,
          limits.actionLimit,
          limits.specLimit,
          limits.unit
        );
      }
      setTouched(false);
      onSaved(
        currentConfig
          ? t("environmentalMonitoring.testPanel.updated", { room: room.name })
          : t("environmentalMonitoring.testPanel.added", { room: room.name }),
        room.id
      );
    } catch (e: unknown) {
      if (isConflictError(e) && currentConfig) setSaveConflict(true);
      setError(getErrorMessage(e, t("environmentalMonitoring.testPanel.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={room?.name}
      title={currentConfig ? t("environmentalMonitoring.testPanel.editTitle") : t("environmentalMonitoring.testPanel.addTitle")}
      dirty={touched}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentConfig ? t("environmentalMonitoring.testPanel.saveChanges") : t("environmentalMonitoring.testPanel.addTitle")}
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
      <PanelSection title={t("environmentalMonitoring.testPanel.section1")}>
        <div>
          <TextField
            fullWidth
            select
            size="small"
            label={t("environmentalMonitoring.testPanel.testType")}
            value={testType}
            onChange={(e) => {
              setTouched(true);
              setTestType(e.target.value);
              setConflicts((prev) => ({ ...prev, testType: undefined }));
            }}
          >
            {EM_TEST_TYPES.map((tt) => (
              <MenuItem key={tt.value} value={tt.value}>
                {typeLabel(tt.value)}
              </MenuItem>
            ))}
          </TextField>
          {conflicts.testType && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.testType} />
          )}
        </div>
        <div>
          <TestCodePicker
            value={testCode}
            onChange={(code) => {
              setTouched(true);
              setTestCode(code);
              setConflicts((prev) => ({ ...prev, testCode: undefined }));
            }}
            label={t("environmentalMonitoring.testPanel.test")}
            testDefs={testDefs}
            stored={{
              frozen: t("places.frozen", { defaultValue: "Frozen" }),
              loadFailed: t("environmentalMonitoring.testPanel.testDefsLoadError", { defaultValue: "Could not load the test list." }),
              retry: t("environmentalMonitoring.page.retry")
            }}
          />
          {conflicts.testCode && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.testCode} />
          )}
        </div>
      </PanelSection>
      <PanelSection
        title={t("environmentalMonitoring.testPanel.section2")}
        hint={type?.needsUnit ? t("environmentalMonitoring.testPanel.hintUnit", { type: typeLabel(testType) }) : t("environmentalMonitoring.testPanel.hintBlank")}
      >
        <LimitFields
          idPrefix="em-limit"
          value={limits}
          onChange={(v) => {
            setTouched(true);
            userTouchedLimitRef.current = true;
            setLimits(v);
            setConflicts((prev) => ({ ...prev, limits: undefined }));
          }}
          unitRequired={type?.needsUnit}
          unitPlaceholder={t(`environmentalMonitoring.unitHints.${testType}`, { defaultValue: type?.unitHint })}
        />
        {conflicts.limits && (
          <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.limits} />
        )}
      </PanelSection>
    </PlaceSidePanel>
  );
}
