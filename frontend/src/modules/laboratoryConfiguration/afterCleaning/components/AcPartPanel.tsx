import { useEffect, useRef, useState } from "react";
import { Button, MenuItem, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { RecordChangedNotice } from "../../../../components/RecordChangedBanner";
import { noteOwnSave, useRecordChanged } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { mergeReloadedFields } from "../../conflictMerge";
import { isConflictError, PlaceConflictNote, PlaceSidePanel } from "../../places";
import { AfterCleaningConfigService } from "../services/AfterCleaningConfigService";
import type { Machine, MachinePart } from "../acConfigTypes";

interface PartProps {
  open: boolean;
  part: MachinePart | null;
  defaultMachineId: number | null;
  machines: Machine[];
  onClose: () => void;
  onSaved: (message: string, machineId?: number, partId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function AcPartPanel({ open, part: openedPart, defaultMachineId, machines, onClose, onSaved, onDirtyChange }: PartProps) {
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<MachinePart | null>(null);
  const [currentPart, setCurrentPart] = useState<MachinePart | null>(null);
  const [name, setName] = useState("");
  const [machineId, setMachineId] = useState<number | "">("");
  const [conflicts, setConflicts] = useState<Partial<Record<"name" | "machineId", string>>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("machinePart", open && currentPart ? currentPart.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedPart;
    setCurrentPart(openedPart);
    setName(openedPart?.name ?? "");
    setMachineId(openedPart?.machineId ?? defaultMachineId ?? "");
    setConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setReloading(false);
    setError(null);
    // Reset only when opening or switching to a different part (not when defaultMachineId changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedPart?.id]);

  const dirty = currentPart
    ? name !== currentPart.name || machineId !== currentPart.machineId
    : name.trim() !== "" || (machineId !== "" && machineId !== defaultMachineId);

  const handleReload = async () => {
    if (!currentPart || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const freshMachines = (await AfterCleaningConfigService.getMachines()) as Machine[];
      const fresh = freshMachines.flatMap((m) => m.parts ?? []).find((x) => x.id === currentPart.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("afterCleaning.part.deletedByOther", { defaultValue: "This machine part was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentPart;
      const { merged, conflicts: found } = mergeReloadedFields(
        { name, machineId },
        { name: before.name, machineId: before.machineId },
        { name: fresh.name, machineId: fresh.machineId },
        ["name", "machineId"]
      );
      snapshotRef.current = fresh;
      setCurrentPart(fresh);
      setDeletedByOther(false);
      setName(merged.name);
      setMachineId(merged.machineId);

      const nextConflicts: Partial<Record<"name" | "machineId", string>> = {};
      for (const c of found) {
        if (c.field === "name") nextConflicts.name = String(c.savedValue);
        else if (c.field === "machineId") {
          nextConflicts.machineId =
            freshMachines.find((m) => m.id === c.savedValue)?.name ??
            machines.find((m) => m.id === c.savedValue)?.name ??
            String(c.savedValue);
        }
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
    if (!name.trim() || machineId === "") return setError(t("afterCleaning.part.required"));
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    try {
      let savedPartId: number | undefined;
      if (currentPart) {
        await AfterCleaningConfigService.updateMachinePart(currentPart.id, name.trim(), Number(machineId), currentPart.version);
        noteOwnSave("machinePart", currentPart.id);
        savedPartId = currentPart.id;
      } else {
        const created = (await AfterCleaningConfigService.createMachinePart(name.trim(), Number(machineId))) as MachinePart | undefined;
        savedPartId = created?.id;
      }
      onSaved(
        currentPart ? t("afterCleaning.part.updated", { name: name.trim() }) : t("afterCleaning.part.added", { name: name.trim() }),
        Number(machineId),
        savedPartId
      );
    } catch (e: unknown) {
      if (isConflictError(e) && currentPart) setSaveConflict(true);
      setError(getErrorMessage(e, t("afterCleaning.part.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={machines.find((m) => m.id === machineId)?.name ?? t("afterCleaning.part.overline")}
      title={currentPart ? t("afterCleaning.part.editTitle", { name: currentPart.name }) : t("afterCleaning.part.addTitle")}
      dirty={dirty}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentPart ? t("afterCleaning.part.saveChanges") : t("afterCleaning.part.addPart")}
      error={error}
      errorAction={
        saveConflict && currentPart ? (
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
        {open && currentPart && !deletedByOther && (
          <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
        )}
        <div>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label={t("afterCleaning.part.partName")}
            required
            placeholder={t("afterCleaning.part.partPlaceholder")}
            value={name}
            onChange={(e) => {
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
            select
            size="small"
            label={t("afterCleaning.part.machine")}
            required
            value={machineId}
            onChange={(e) => {
              setMachineId(Number(e.target.value));
              setConflicts((prev) => ({ ...prev, machineId: undefined }));
            }}
          >
            {machines.map((m) => (
              <MenuItem key={m.id} value={m.id}>
                {m.name}
              </MenuItem>
            ))}
          </TextField>
          {conflicts.machineId && (
            <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.machineId} />
          )}
        </div>
      </Stack>
    </PlaceSidePanel>
  );
}
