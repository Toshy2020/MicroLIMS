import { useEffect, useRef, useState } from "react";
import { Alert, Button, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { PanelSection } from "../../../../components/configHierarchy";
import type { ExternalTestDefs } from "../../../../components/TestCodePicker";
import { useEditableTestCodes, type EditableCodesStatus } from "../../../../hooks/useEditableTestCodes";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { isConflictError, PlaceSidePanel } from "../../places";
import { AfterCleaningConfigService } from "../services/AfterCleaningConfigService";
import { isPathogenConfig, PATHOGEN_TEST_TYPE, type MachinePart, type PartConfig } from "../acConfigTypes";
import { PathogenPicker } from "./PathogenPicker";

interface PathogenProps {
  open: boolean;
  part: MachinePart | null;
  configs: PartConfig[];
  onClose: (partialSavedPartId?: number | null) => void;
  onSaved: (message: string, partId?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
  editableCodes?: Set<string>;
  editableCodesStatus?: EditableCodesStatus;
  onRetryEditableCodes?: () => void;
  testDefs?: ExternalTestDefs;
}

function AcPathogenPanelInner(
  props: Omit<PathogenProps, "editableCodesStatus"> & { editableCodesStatus: EditableCodesStatus }
) {
  const {
    open, part, configs: openedConfigs, onClose, onSaved, onDirtyChange,
    editableCodes, editableCodesStatus, onRetryEditableCodes, testDefs
  } = props;
  const { t } = useTranslation("labConfig");
  const ownershipUnknown = editableCodesStatus !== "loaded";

  // Server-confirmed `savedConfigs` is the only memory of what is saved.
  const allSavedNamesRef = useRef<Set<string>>(new Set());
  const didPartialSaveRef = useRef(false);
  const [savedConfigs, setSavedConfigs] = useState<PartConfig[]>([]);
  const [codes, setCodes] = useState<string[]>([]);
  const [saveConflict, setSaveConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    allSavedNamesRef.current = new Set();
    didPartialSaveRef.current = false;
    setSavedConfigs(openedConfigs);
    setCodes(openedConfigs.map((c) => c.testCode));
    setSaveConflict(false);
    setReloading(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, part?.id]);

  const added = codes.filter((code) => !savedConfigs.some((c) => c.testCode === code));
  const removed = savedConfigs.filter((c) => !codes.includes(c.testCode));
  const dirty = added.length > 0 || removed.length > 0;

  const handleReload = async () => {
    if (!part || reloading) return;
    setReloading(true);
    setError(null);
    setSaveConflict(false);
    try {
      const list = (await AfterCleaningConfigService.getPartConfigurations(part.id)) as PartConfig[];
      const freshPathogens = list.filter(isPathogenConfig);
      allSavedNamesRef.current = new Set();
      setSavedConfigs(freshPathogens);
      // Keep user's current selection so Save applies only what differs from fresh server state.
      setCodes((prev) => {
        const lockedFromServer = freshPathogens
          .map((c) => c.testCode)
          .filter((c) => editableCodes !== undefined && !editableCodes.has(c));
        return Array.from(new Set([...prev, ...lockedFromServer]));
      });
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("components.configWizard.reloadLatestFailed", { ns: "common" })));
    } finally {
      setReloading(false);
    }
  };

  const save = async () => {
    if (!part || ownershipUnknown) return;
    setSaving(true);
    setError(null);
    setSaveConflict(false);

    const failed: string[] = [];
    const nextSavedConfigs = [...savedConfigs];
    let hadConflictOrMissing = false;

    for (const code of added) {
      if (editableCodes !== undefined && !editableCodes.has(code)) continue;
      try {
        const created = (await AfterCleaningConfigService.createPartConfiguration(
          part.id,
          PATHOGEN_TEST_TYPE,
          code,
          "",
          "",
          "",
          true,
          ""
        )) as PartConfig | undefined;
        nextSavedConfigs.push({
          id: created?.id ?? -Date.now(),
          version: created?.version,
          machinePartId: part.id,
          testType: PATHOGEN_TEST_TYPE,
          testCode: code,
          alertLimit: "",
          actionLimit: "",
          specLimit: "",
          isPathogenTest: true,
          unit: ""
        });
        allSavedNamesRef.current.add(code);
        didPartialSaveRef.current = true;
      } catch (e: unknown) {
        if (isConflictError(e) || (e as { response?: { status?: number } })?.response?.status === 404) {
          hadConflictOrMissing = true;
        }
        failed.push(`${code}: ${getErrorMessage(e, t("afterCleaning.pathogenPanel.couldNotAdd"))}`);
      }
    }

    const safeRemoved = removed.filter((c) => editableCodes === undefined || editableCodes.has(c.testCode));
    for (const c of safeRemoved) {
      try {
        await AfterCleaningConfigService.deletePartConfiguration(c.id);
        const idx = nextSavedConfigs.findIndex((x) => x.id === c.id);
        if (idx >= 0) nextSavedConfigs.splice(idx, 1);
        allSavedNamesRef.current.add(c.testCode);
        didPartialSaveRef.current = true;
      } catch (e: unknown) {
        if (isConflictError(e) || (e as { response?: { status?: number } })?.response?.status === 404) {
          hadConflictOrMissing = true;
        }
        failed.push(`${c.testCode}: ${getErrorMessage(e, t("afterCleaning.pathogenPanel.couldNotRemove"))}`);
      }
    }

    setSavedConfigs(nextSavedConfigs);
    setSaving(false);

    if (failed.length > 0) {
      if (hadConflictOrMissing) setSaveConflict(true);
      const savedList = Array.from(allSavedNamesRef.current);
      const savedSummary =
        savedList.length > 0
          ? t("afterCleaning.pathogenPanel.partialSaved", {
              items: savedList.join(", "),
              defaultValue: `Saved: ${savedList.join(", ")}.`
            })
          : "";
      const conflictHint = hadConflictOrMissing ? t("afterCleaning.pathogenPanel.deletedByOther") : "";
      setError(
        [savedSummary, conflictHint, t("afterCleaning.pathogenPanel.someNotSaved", { failures: failed.join(" ") })]
          .filter(Boolean)
          .join(" ")
      );
      return;
    }

    allSavedNamesRef.current = new Set();
    didPartialSaveRef.current = false;
    onSaved(t("afterCleaning.pathogenPanel.updated", { part: part.name }), part.id);
  };

  return (
    <PlaceSidePanel
      open={open}
      overline={part?.name}
      title={t("afterCleaning.pathogenPanel.title")}
      dirty={dirty}
      saving={saving}
      busy={reloading}
      saveDisabled={ownershipUnknown}
      saveLabel={t("afterCleaning.pathogenPanel.save")}
      error={error}
      errorAction={
        saveConflict && part ? (
          <Button color="inherit" size="small" onClick={() => void handleReload()}>
            {t("places.reloadLatestVersion")}
          </Button>
        ) : undefined
      }
      onClose={() => onClose(didPartialSaveRef.current ? (part?.id ?? null) : null)}
      onSave={save}
      onDirtyChange={onDirtyChange}
    >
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
      <PanelSection
        title={t("afterCleaning.pathogenPanel.sectionTitle")}
        hint={t("afterCleaning.pathogenPanel.sectionHint")}
      >
        <PathogenPicker
          value={codes}
          onChange={setCodes}
          editableCodes={editableCodes}
          ownershipUnknown={ownershipUnknown}
          testDefs={testDefs}
        />
        {(added.length > 0 || removed.length > 0) && (
          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
            {[
              added.length > 0 && t("afterCleaning.pathogenPanel.toAdd", { count: added.length }),
              removed.length > 0 && t("afterCleaning.pathogenPanel.toRemove", { count: removed.length })
            ]
              .filter(Boolean)
              .join(", ")}.
          </Typography>
        )}
      </PanelSection>
    </PlaceSidePanel>
  );
}

function AcPathogenPanelWithHook(props: PathogenProps) {
  const editable = useEditableTestCodes();
  return (
    <AcPathogenPanelInner
      {...props}
      editableCodes={props.editableCodesStatus !== undefined ? props.editableCodes : editable.editableCodes}
      editableCodesStatus={props.editableCodesStatus ?? editable.status}
      onRetryEditableCodes={props.onRetryEditableCodes ?? editable.reload}
    />
  );
}

export function AcPathogenPanel(props: PathogenProps) {
  if (props.editableCodesStatus !== undefined) {
    return <AcPathogenPanelInner {...props} editableCodesStatus={props.editableCodesStatus} />;
  }
  return <AcPathogenPanelWithHook {...props} />;
}
