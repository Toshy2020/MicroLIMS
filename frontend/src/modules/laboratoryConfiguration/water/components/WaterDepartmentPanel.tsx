import { useEffect, useRef, useState } from "react";
import { Button, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { WaterConfigService } from "../services/WaterConfigService";
import type { WaterDept } from "../waterConfigTypes";

interface Props {
  open: boolean;
  dept: WaterDept | null;
  onClose: () => void;
  onSaved: (message: string, id: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function WaterDepartmentPanel({ open, dept: openedDept, onClose, onSaved, onDirtyChange }: Props) {
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<WaterDept | null>(null);
  const [currentDept, setCurrentDept] = useState<WaterDept | null>(null);
  const [name, setName] = useState("");
  const [conflictSavedName, setConflictSavedName] = useState<string | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("waterDepartment", open && currentDept ? currentDept.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedDept;
    setCurrentDept(openedDept);
    setName(openedDept?.name ?? "");
    setConflictSavedName(null);
    setSaveConflict(false);
    setDeletedByOther(false);
    setReloading(false);
    setError(null);
    // Reset only when opening or switching to a different department record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedDept?.id]);

  const dirty = currentDept ? name !== currentDept.name : name.trim() !== "";

  const handleReload = async () => {
    if (!currentDept || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await WaterConfigService.getWaterDepartments()) as WaterDept[];
      const fresh = list.find((x) => x.id === currentDept.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("water.deptPanel.deletedByOther", { defaultValue: "This water system was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentDept;
      const { merged, conflicts } = mergeReloadedFields(
        { name },
        { name: before.name },
        { name: fresh.name },
        ["name"]
      );
      snapshotRef.current = fresh;
      setCurrentDept(fresh);
      setDeletedByOther(false);
      setName(merged.name);
      const nameConflict = conflicts.find((c) => c.field === "name");
      setConflictSavedName(nameConflict ? String(nameConflict.savedValue) : null);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const save = async () => {
    if (deletedByOther) return;
    if (!name.trim()) {
      setError(t("water.deptPanel.nameRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    try {
      if (currentDept) {
        await WaterConfigService.updateWaterDepartment(currentDept.id, name.trim(), currentDept.version);
        noteOwnSave("waterDepartment", currentDept.id);
        onSaved(t("water.deptPanel.updated", { name: name.trim() }), currentDept.id);
      } else {
        const created = await WaterConfigService.createWaterDepartment(name.trim());
        onSaved(t("water.deptPanel.added", { name: name.trim() }), created?.id);
      }
    } catch (e: unknown) {
      if (isConflictError(e) && currentDept) setSaveConflict(true);
      setError(getErrorMessage(e, t("water.deptPanel.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={t("water.deptPanel.overline")}
      title={currentDept ? t("water.deptPanel.rename", { name: currentDept.name }) : t("water.deptPanel.add")}
      dirty={dirty}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentDept ? t("water.deptPanel.saveChanges") : t("water.deptPanel.add")}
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
      {open && currentDept && !deletedByOther && (
        <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
      )}
      <div>
        <TextField
          autoFocus
          fullWidth
          size="small"
          label={t("water.deptPanel.nameLabel")}
          required
          placeholder={t("water.deptPanel.namePlaceholder")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setConflictSavedName(null);
          }}
        />
        {conflictSavedName !== null && (
          <PlaceConflictNote
            label={t("water.panel.savedValue", { defaultValue: "Saved value" })}
            value={conflictSavedName}
          />
        )}
      </div>
    </PlaceSidePanel>
  );
}
