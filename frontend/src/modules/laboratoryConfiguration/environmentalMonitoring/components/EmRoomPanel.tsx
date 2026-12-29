import { useEffect, useRef, useState } from "react";
import { Button, MenuItem, Stack, TextField } from "@mui/material";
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
import { EM_GRADES, type EmDepartment, type EmGradeOptionsResponse, type EmRoom } from "../emConfigTypes";

interface RoomProps {
  open: boolean;
  room: EmRoom | null;
  defaultDepartmentId: number | null;
  departments: EmDepartment[];
  onClose: () => void;
  onSaved: (message: string, departmentId?: number, roomId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const freqKey = (f: FrequencyValue) => JSON.stringify(f);

function normalizeGrade(
  room: Pick<EmRoom, "gradeId" | "gradeClassification">,
  options: EmGradeOptionsResponse | null
): { gradeId: number | ""; grade: string } {
  const active = options?.grades ?? [];
  const shouldUseControlled = (options?.isMappingComplete === true || room.gradeId != null) && active.length > 0;
  if (!shouldUseControlled) {
    return { gradeId: room.gradeId ?? "", grade: room.gradeClassification || "A" };
  }
  const matched =
    (room.gradeId != null ? active.find((g) => g.id === room.gradeId) : undefined) ??
    active.find((g) => g.name === room.gradeClassification) ??
    active[0];
  return matched ? { gradeId: matched.id, grade: matched.name } : { gradeId: "", grade: room.gradeClassification || "" };
}

export function EmRoomPanel({ open, room: openedRoom, defaultDepartmentId, departments, onClose, onSaved, onDirtyChange }: RoomProps) {
  const { t } = useTranslation("labConfig");
  const snapshotRef = useRef<EmRoom | null>(null);
  const [currentRoom, setCurrentRoom] = useState<EmRoom | null>(null);
  const [touched, setTouched] = useState(false);
  const [name, setName] = useState("");
  const [departmentId, setDepartmentId] = useState<number | "">("");
  const [grade, setGrade] = useState("A");
  const [gradeId, setGradeId] = useState<number | "">("");
  const [gradeOptions, setGradeOptions] = useState<EmGradeOptionsResponse | null>(null);
  const [gradeOptionsError, setGradeOptionsError] = useState<string | null>(null);
  const [kind, setKind] = useState<"Room" | "LAF">("Room");
  const [parentRoomId, setParentRoomId] = useState<number | "">("");
  const [frequency, setFrequency] = useState<FrequencyValue>(emptyFrequency);
  const [conflicts, setConflicts] = useState<Partial<Record<"name" | "departmentId" | "grade" | "kind" | "parentRoomId" | "frequency", string>>>({});
  const [saveConflict, setSaveConflict] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useRecordChanged("room", open && currentRoom ? currentRoom.id : null);

  useEffect(() => {
    if (!open) return;
    snapshotRef.current = openedRoom;
    setCurrentRoom(openedRoom);
    setName(openedRoom?.name ?? "");
    setDepartmentId(openedRoom?.departmentId ?? defaultDepartmentId ?? "");
    setGrade(openedRoom?.gradeClassification || "A");
    setGradeId(openedRoom?.gradeId ?? "");
    setKind(openedRoom?.kind ?? "Room");
    setParentRoomId(openedRoom?.parentRoomId ?? "");
    setFrequency(openedRoom ? frequencyFrom(openedRoom) : emptyFrequency);
    setConflicts({});
    setSaveConflict(false);
    setDeletedByOther(false);
    setTouched(false);
    setReloading(false);
    setError(null);
    setGradeOptions(null);
    setGradeOptionsError(null);

    const controller = new AbortController();
    EMConfigService.getEmGradeOptions(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setGradeOptions(res);
        if (openedRoom) {
          const norm = normalizeGrade(openedRoom, res);
          // Normalised grade is NOT a user change: update state AND snapshot baseline silently.
          setGradeId(norm.gradeId);
          setGrade(norm.grade);
          if (snapshotRef.current) {
            snapshotRef.current = {
              ...snapshotRef.current,
              gradeId: norm.gradeId === "" ? null : norm.gradeId,
              gradeClassification: norm.grade
            };
          }
        } else if (res.isMappingComplete && res.grades.length > 0) {
          setGradeId(res.grades[0].id);
          setGrade(res.grades[0].name);
        }
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const msg = getErrorMessage(e, t("environmentalMonitoring.roomPanel.gradeOptionsLoadError"));
        setGradeOptions(null);
        setGradeOptionsError(msg);
        setError(msg);
      });
    return () => controller.abort();
    // Reset only when opening or switching to a different room (not on defaultDepartmentId or language change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openedRoom?.id]);

  const handleReload = async () => {
    if (!currentRoom || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await EMConfigService.getRooms()) as EmRoom[];
      const fresh = list.find((x) => x.id === currentRoom.id);
      if (!fresh) {
        setDeletedByOther(true);
        setError(t("environmentalMonitoring.roomPanel.deletedByOther", { defaultValue: "This room was deleted by someone else." }));
        return;
      }
      const before = snapshotRef.current ?? currentRoom;
      const normFresh = normalizeGrade(fresh, gradeOptions);
      const beforeFreq = frequencyFrom(before);
      const freshFreq = frequencyFrom(fresh);
      const { merged, conflicts: found } = mergeReloadedFields<{
        name: string;
        departmentId: number | "";
        grade: string;
        gradeId: number | "";
        kind: "Room" | "LAF";
        parentRoomId: number | "";
        frequencyKey: string;
      }>(
        { name, departmentId, grade, gradeId, kind, parentRoomId, frequencyKey: freqKey(frequency) },
        {
          name: before.name ?? "",
          departmentId: before.departmentId ?? "",
          grade: before.gradeClassification ?? "",
          gradeId: before.gradeId ?? "",
          kind: before.kind ?? "Room",
          parentRoomId: before.parentRoomId ?? "",
          frequencyKey: freqKey(beforeFreq)
        },
        {
          name: fresh.name ?? "",
          departmentId: fresh.departmentId ?? "",
          grade: normFresh.grade,
          gradeId: normFresh.gradeId,
          kind: fresh.kind ?? "Room",
          parentRoomId: fresh.parentRoomId ?? "",
          frequencyKey: freqKey(freshFreq)
        },
        ["name", "departmentId", "grade", "gradeId", "kind", "parentRoomId", "frequencyKey"]
      );
      snapshotRef.current = {
        ...fresh,
        gradeId: normFresh.gradeId === "" ? null : normFresh.gradeId,
        gradeClassification: normFresh.grade
      };
      setCurrentRoom(fresh);
      setDeletedByOther(false);
      setName(merged.name);
      setDepartmentId(merged.departmentId);
      setGrade(merged.grade);
      setGradeId(merged.gradeId);
      setKind(merged.kind);
      setParentRoomId(merged.parentRoomId);
      if (merged.frequencyKey === freqKey(freshFreq)) setFrequency(freshFreq);

      const allKnownRooms = [
        ...departments.flatMap((d) => d.rooms ?? []),
        ...list
      ];
      const roomNameOf = (id: unknown) =>
        allKnownRooms.find((r) => r.id === id)?.name ?? String(id ?? "—");

      const nextConflicts: Partial<Record<"name" | "departmentId" | "grade" | "kind" | "parentRoomId" | "frequency", string>> = {};
      for (const c of found) {
        if (c.field === "name") nextConflicts.name = String(c.savedValue);
        else if (c.field === "departmentId") nextConflicts.departmentId = departments.find((d) => d.id === c.savedValue)?.name ?? String(c.savedValue);
        else if (c.field === "grade" || c.field === "gradeId") nextConflicts.grade = fresh.gradeClassification || "—";
        else if (c.field === "kind") nextConflicts.kind = String(c.savedValue);
        else if (c.field === "parentRoomId") nextConflicts.parentRoomId = c.savedValue ? roomNameOf(c.savedValue) : "—";
        else if (c.field === "frequencyKey") nextConflicts.frequency = frequencyLabel(fresh) || "—";
      }
      setConflicts(nextConflicts);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const department = departments.find((d) => d.id === departmentId);
  const parentRooms = (department?.rooms ?? []).filter((r) => r.kind !== "LAF" && r.id !== currentRoom?.id);
  const controlledGrades = gradeOptions?.grades ?? [];
  const usingControlledGrades =
    (gradeOptions?.isMappingComplete === true || currentRoom?.gradeId != null) && controlledGrades.length > 0;
  const legacyGradeOptions = [...new Set([...EM_GRADES, ...(grade ? [grade] : [])])];

  const save = async () => {
    if (deletedByOther) return;
    if (gradeOptionsError) return setError(gradeOptionsError);
    if (!gradeOptions) return setError(t("environmentalMonitoring.roomPanel.gradeOptionsLoadError"));
    if (!name.trim() || departmentId === "") return setError(t("environmentalMonitoring.roomPanel.required"));
    if (kind === "LAF" && parentRoomId === "") return setError(t("environmentalMonitoring.roomPanel.lafParent"));
    setSaving(true);
    setError(null);
    setSaveConflict(false);
    const selectedControlled = usingControlledGrades
      ? controlledGrades.find((g) => g.id === gradeId)
      : undefined;
    if (usingControlledGrades && !selectedControlled) {
      setSaving(false);
      return setError(t("environmentalMonitoring.roomPanel.gradeOptionsLoadError"));
    }
    const gradeText = selectedControlled ? selectedControlled.name : grade;
    const extra = {
      kind,
      parentRoomId: kind === "LAF" ? Number(parentRoomId) : null,
      frequency: frequencyRule(frequency),
      ...(usingControlledGrades ? { gradeId: gradeId === "" ? null : Number(gradeId) } : {})
    };
    try {
      let savedRoomId: number | undefined;
      if (currentRoom) {
        await EMConfigService.updateRoom(currentRoom.id, name.trim(), Number(departmentId), gradeText, currentRoom.version, extra);
        noteOwnSave("room", currentRoom.id);
        savedRoomId = currentRoom.id;
      } else {
        const created = (await EMConfigService.createRoom(name.trim(), Number(departmentId), gradeText, extra)) as EmRoom | undefined;
        savedRoomId = created?.id;
      }
      setTouched(false);
      onSaved(
        currentRoom ? t("environmentalMonitoring.roomPanel.updated", { name: name.trim() }) : t("environmentalMonitoring.roomPanel.added", { name: name.trim() }),
        Number(departmentId),
        savedRoomId
      );
    } catch (e: unknown) {
      if (isConflictError(e) && currentRoom) setSaveConflict(true);
      setError(getErrorMessage(e, t("environmentalMonitoring.roomPanel.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={departments.find((d) => d.id === departmentId)?.name ?? t("environmentalMonitoring.roomPanel.overline")}
      title={currentRoom ? t("environmentalMonitoring.roomPanel.editTitle", { name: currentRoom.name }) : t("environmentalMonitoring.roomPanel.addTitle")}
      dirty={touched}
      saving={saving}
      busy={reloading}
      saveDisabled={deletedByOther}
      saveLabel={currentRoom ? t("environmentalMonitoring.roomPanel.saveChanges") : t("environmentalMonitoring.roomPanel.addTitle")}
      error={error}
      errorAction={
        saveConflict && currentRoom ? (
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
        {open && currentRoom && !deletedByOther && (
          <RecordChangedNotice change={change} dirty={false} onReload={() => void handleReload()} />
        )}
        <div>
          <TextField autoFocus fullWidth size="small" label={t("environmentalMonitoring.roomPanel.roomName")} required value={name} onChange={(e) => { setTouched(true); setName(e.target.value); setConflicts((prev) => ({ ...prev, name: undefined })); }} />
          {conflicts.name && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.name} />}
        </div>
        <div>
          <TextField fullWidth select size="small" label={t("environmentalMonitoring.roomPanel.department")} required value={departmentId} onChange={(e) => { setTouched(true); setDepartmentId(Number(e.target.value)); setConflicts((prev) => ({ ...prev, departmentId: undefined })); }}>
            {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
          </TextField>
          {conflicts.departmentId && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.departmentId} />}
        </div>
        <div>
          {usingControlledGrades ? (
            <TextField
              fullWidth select size="small" label={t("environmentalMonitoring.roomPanel.grade")} value={gradeId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setTouched(true);
                setGradeId(nextId);
                const found = controlledGrades.find((g) => g.id === nextId);
                if (found) setGrade(found.name);
                setConflicts((prev) => ({ ...prev, grade: undefined }));
              }}
            >
              {controlledGrades.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
            </TextField>
          ) : (
            <TextField
              fullWidth select size="small" label={t("environmentalMonitoring.roomPanel.grade")} value={grade}
              onChange={(e) => { setTouched(true); setGrade(e.target.value); setConflicts((prev) => ({ ...prev, grade: undefined })); }}
            >
              {legacyGradeOptions.map((g) => <MenuItem key={g} value={g}>{EM_GRADES.includes(g) ? t("environmentalMonitoring.grade", { grade: g }) : g}</MenuItem>)}
            </TextField>
          )}
          {conflicts.grade && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.grade} />}
        </div>
        <div>
          <TextField fullWidth select size="small" label={t("environmentalMonitoring.roomPanel.type")} value={kind} onChange={(e) => { setTouched(true); setKind(e.target.value as "Room" | "LAF"); setConflicts((prev) => ({ ...prev, kind: undefined })); }}>
            <MenuItem value="Room">{t("environmentalMonitoring.roomPanel.typeRoom")}</MenuItem>
            <MenuItem value="LAF">{t("environmentalMonitoring.roomPanel.typeLaf")}</MenuItem>
          </TextField>
          {conflicts.kind && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.kind} />}
        </div>
        {kind === "LAF" && (
          <div>
            <TextField fullWidth select size="small" label={t("environmentalMonitoring.roomPanel.sitsIn")} required value={parentRoomId} onChange={(e) => { setTouched(true); setParentRoomId(Number(e.target.value)); setConflicts((prev) => ({ ...prev, parentRoomId: undefined })); }}>
              {parentRooms.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
            </TextField>
            {conflicts.parentRoomId && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.parentRoomId} />}
          </div>
        )}
        <div>
          <StructuredFrequencyField
            idPrefix="em-room-frequency" value={frequency}
            onChange={(v) => { setTouched(true); setFrequency(v); setConflicts((prev) => ({ ...prev, frequency: undefined })); }}
            noneLabel={t("environmentalMonitoring.roomPanel.sameAsDept")}
            inheritedHint={department && frequencyLabel(department) ? t("environmentalMonitoring.roomPanel.usesDept", { frequency: frequencyLabel(department) }) : t("environmentalMonitoring.roomPanel.noDeptFrequency")}
          />
          {conflicts.frequency && <PlaceConflictNote label={t("water.panel.savedValue", { defaultValue: "Saved value" })} value={conflicts.frequency} />}
        </div>
      </Stack>
    </PlaceSidePanel>
  );
}
