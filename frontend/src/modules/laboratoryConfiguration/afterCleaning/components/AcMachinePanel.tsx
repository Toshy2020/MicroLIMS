import { useEffect, useRef, useState } from "react";
import { Button, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { AfterCleaningConfigService } from "../services/AfterCleaningConfigService";
import type { Machine } from "../acConfigTypes";

interface MachineProps {
  open: boolean;
  machine: Machine | null;
  onClose: () => void;
  onSaved: (message: string, id?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function AcMachinePanel({ open, machine: openedMachine, onClose, onSaved, onDirtyChange }: MachineProps) {
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<Machine | null>(null);
  const [currentMachine, setCurrentMachine] = useState<Machine | null>(null);
  const [name, setName] = useState("");
  const [conflictSavedName, setConflictSavedName] = useState<string | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("machine", open && currentMachine ? currentMachine.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedMachine;
    setCurrentMachine(openedMachine);
    setName(openedMachine?.name ?? "");
    setConflictSavedName(null);
    setSaveConflict(false);
    setDeletedByOther(false);
    setReloading(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedMachine?.id]);

  const dirty = currentMachine ? name !== currentMachine.name : name.trim() !== "";

  const handleReload = async () => {
    if (!currentMachine || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await AfterCleaningConfigService.getMachines()) as Machine[];
      const fresh = list.find((x) => x.id === currentMachine.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("afterCleaning.machine.deletedByOther", { defaultValue: "This machine was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentMachine;
      const { merged, conflicts } = mergeReloadedFields({ name }, { name: before.name }, { name: fresh.name }, ["name"]);
      snapshotRef.current = fresh;
      setCurrentMachine(fresh);
      setDeletedByOther(false);
      setName(merged.name);
      const nc = conflicts.find((c) => c.field === "name");
      setConflictSavedName(nc ? String(nc.savedValue) : null);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const save = async () => {
    if (deletedByOther) return;
    if (!name.trim()) return setError(t("afterCleaning.machine.nameRequired"));
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    try {
      if (currentMachine) {
        await AfterCleaningConfigService.updateMachine(currentMachine.id, name.trim(), currentMachine.version);
        noteOwnSave("machine", currentMachine.id);
        onSaved(t("afterCleaning.machine.updated", { name: name.trim() }), currentMachine.id);
      } else {
        const created = await AfterCleaningConfigService.createMachine(name.trim());
        onSaved(t("afterCleaning.machine.added", { name: name.trim() }), created?.id);
      }
    } catch (e: unknown) {
      if (isConflictError(e) && currentMachine) setSaveConflict(true);
      setError(getErrorMessage(e, t("afterCleaning.machine.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={t("afterCleaning.machine.overline")}
      title={currentMachine ? t("afterCleaning.machine.renameTitle", { name: currentMachine.name }) : t("afterCleaning.machine.addTitle")}
      dirty={dirty}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentMachine ? t("afterCleaning.machine.saveChanges") : t("afterCleaning.machine.addTitle")}
      error={error}
      errorAction={
        saveConflict && currentMachine ? (
          <Button color="inherit" size="small" onClick={() => void handleReload()}>
            {t("places.reloadLatestVersion")}
          </Button>
        ) : undefined
      }
      onClose={onClose}
      onSave={save}
      onDirtyChange={onDirtyChange}
    >
      {open && currentMachine && !deletedByOther && (
        <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
      )}
      <div>
        <TextField
          autoFocus
          fullWidth
          size="small"
          label={t("afterCleaning.machine.nameLabel")}
          required
          placeholder={t("afterCleaning.machine.namePlaceholder")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setConflictSavedName(null);
          }}
        />
        {conflictSavedName !== null && (
          <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflictSavedName} />
        )}
      </div>
    </PlaceSidePanel>
  );
}
