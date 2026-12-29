import { useEffect, useRef, useState } from "react";
import { Button, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  StructuredFrequencyField,
  type FrequencyValue,
  emptyFrequency,
  frequencyFrom,
  frequencyLabel,
  frequencyRule
} from "../../../../components/configHierarchy";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { EMConfigService } from "../services/EMConfigService";
import type { EmDepartment } from "../emConfigTypes";

interface DeptProps {
  open: boolean;
  dept: EmDepartment | null;
  onClose: () => void;
  onSaved: (message: string, id?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const freqKey = (f: FrequencyValue) => JSON.stringify(f);

export function EmDepartmentPanel({ open, dept: openedDept, onClose, onSaved, onDirtyChange }: DeptProps) {
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<EmDepartment | null>(null);
  const [currentDept, setCurrentDept] = useState<EmDepartment | null>(null);
  const [touched, setTouched] = useState(false);
  const [name, setName] = useState("");
  const [cls, setCls] = useState("");
  const [frequency, setFrequency] = useState<FrequencyValue>(emptyFrequency);
  const [conflicts, setConflicts] = useState<Partial<Record<"name" | "class" | "frequency", string>>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("department", open && currentDept ? currentDept.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedDept;
    setCurrentDept(openedDept);
    setName(openedDept?.name ?? "");
    setCls(openedDept?.class ?? "");
    setFrequency(openedDept ? frequencyFrom(openedDept) : emptyFrequency);
    setConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setTouched(false);
    setReloading(false);
    setError(null);
    // Reset only when opening or switching to a different department.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedDept?.id]);

  const handleReload = async () => {
    if (!currentDept || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await EMConfigService.getDepartments()) as EmDepartment[];
      const fresh = list.find((x) => x.id === currentDept.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("environmentalMonitoring.dept.deletedByOther", { defaultValue: "This department was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentDept;
      const beforeFreq = frequencyFrom(before);
      const freshFreq = frequencyFrom(fresh);
      const { merged, conflicts: found } = mergeReloadedFields(
        { name, cls, frequencyKey: freqKey(frequency) },
        { name: before.name ?? "", cls: before.class ?? "", frequencyKey: freqKey(beforeFreq) },
        { name: fresh.name ?? "", cls: fresh.class ?? "", frequencyKey: freqKey(freshFreq) },
        ["name", "cls", "frequencyKey"]
      );
      snapshotRef.current = fresh;
      setCurrentDept(fresh);
      setDeletedByOther(false);
      setName(merged.name);
      setCls(merged.cls);
      if (merged.frequencyKey === freqKey(freshFreq)) setFrequency(freshFreq);

      const nextConflicts: Partial<Record<"name" | "class" | "frequency", string>> = {};
      for (const c of found) {
        if (c.field === "name") nextConflicts.name = String(c.savedValue);
        else if (c.field === "cls") nextConflicts.class = String(c.savedValue);
        else if (c.field === "frequencyKey") nextConflicts.frequency = frequencyLabel(fresh) || "—";
      }
      setConflicts(nextConflicts);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const save = async () => {
    if (deletedByOther) return;
    if (!name.trim()) return setError(t("environmentalMonitoring.dept.nameRequired"));
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    try {
      if (currentDept) {
        await EMConfigService.updateDepartment(currentDept.id, name.trim(), cls, frequencyLabel(frequency), currentDept.version, frequencyRule(frequency));
        noteOwnSave("department", currentDept.id);
        setTouched(false);
        onSaved(t("environmentalMonitoring.dept.updated", { name: name.trim() }), currentDept.id);
      } else {
        const created = await EMConfigService.createDepartment(name.trim(), cls, frequencyLabel(frequency), frequencyRule(frequency));
        setTouched(false);
        onSaved(t("environmentalMonitoring.dept.added", { name: name.trim() }), created?.id);
      }
    } catch (e: unknown) {
      if (isConflictError(e) && currentDept) setSaveConflict(true);
      setError(getErrorMessage(e, t("environmentalMonitoring.dept.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={t("environmentalMonitoring.dept.overline")}
      title={currentDept ? t("environmentalMonitoring.dept.editTitle", { name: currentDept.name }) : t("environmentalMonitoring.dept.addTitle")}
      dirty={touched}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentDept ? t("environmentalMonitoring.dept.saveChanges") : t("environmentalMonitoring.dept.addTitle")}
      error={error}
      errorAction={
        saveConflict && currentDept ? (
          <Button color="inherit" size="small" onClick={() => void handleReload()}>
            {t("places.reloadLatestVersion")}
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onSave={save}
      onDirtyChange={onDirtyChange}
    >
      <Stack spacing={1.5}>
        {open && currentDept && !deletedByOther && (
          <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
        )}
        <div>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label={t("environmentalMonitoring.dept.name")}
            required
            value={name}
            onChange={(e) => {
              setTouched(true);
              setName(e.target.value);
              setConflicts((prev) => ({ ...prev, name: undefined }));
            }}
          />
          {conflicts.name && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.name} />
          )}
        </div>
        <div>
          <TextField
            fullWidth
            size="small"
            label={t("environmentalMonitoring.dept.class")}
            placeholder={t("environmentalMonitoring.dept.classPlaceholder")}
            value={cls}
            onChange={(e) => {
              setTouched(true);
              setCls(e.target.value);
              setConflicts((prev) => ({ ...prev, class: undefined }));
            }}
          />
          {conflicts.class && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.class} />
          )}
        </div>
        <div>
          <StructuredFrequencyField
            idPrefix="em-dept-frequency"
            value={frequency}
            onChange={(v) => {
              setTouched(true);
              setFrequency(v);
              setConflicts((prev) => ({ ...prev, frequency: undefined }));
            }}
          />
          {conflicts.frequency && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.frequency} />
          )}
        </div>
      </Stack>
    </PlaceSidePanel>
  );
}
