import { useEffect, useRef, useState } from "react";
import { Alert, Button, Typography, useTheme } from "@mui/material";
import axios from "axios";
import { toast } from "sonner";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import { getErrorMessage } from "../../../../utils/errorMessage";
import {
  EquipmentConfigurationService,
  type AutoclaveProgram
} from "../services/EquipmentConfigurationService";
import { ReasonDialog } from "../solutionMaster/ReasonDialog";

interface AutoclaveProgramStatusDialogProps {
  equipmentId: number;
  program: AutoclaveProgram | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onReloaded: (freshList: AutoclaveProgram[]) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onExited?: () => void;
}

export function AutoclaveProgramStatusDialog({
  equipmentId,
  program,
  onClose,
  onSaved,
  onReloaded,
  onDirtyChange,
  onExited
}: AutoclaveProgramStatusDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const [current, setCurrent] = useState<AutoclaveProgram | null>(null);
  const [targetActive, setTargetActive] = useState<boolean>(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [alreadyInState, setAlreadyInState] = useState(false);
  const [reloadedNote, setReloadedNote] = useState<string | null>(null);

  const lastIdRef = useRef<number | null>(null);
  useEffect(() => {
    const nextId = program?.id ?? null;
    if (nextId === lastIdRef.current) return;
    lastIdRef.current = nextId;
    if (!program) {
      setCurrent(null);
      setReason("");
      setError(null);
      setConflict(false);
      setAlreadyInState(false);
      setReloadedNote(null);
      return;
    }
    setCurrent(program);
    setTargetActive(!program.isActive);
    setReason("");
    setError(null);
    setConflict(false);
    setAlreadyInState(false);
    setReloadedNote(null);
  }, [program]);

  const isDirty = Boolean(program) && reason.trim().length > 0 && !alreadyInState;
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      if (isDirty) onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const guard = useDiscardGuard(isDirty && !saving && !reloading, onClose);

  const handleReload = async () => {
    if (!current || reloading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setReloading(true);
    try {
      const freshList = await EquipmentConfigurationService.getAutoclavePrograms(equipmentId, undefined, controller.signal);
      if (controller.signal.aborted) return;
      const list = Array.isArray(freshList) ? freshList : [];
      await onReloaded(list);
      const fresh = list.find((p) => p.id === current.id);
      if (!fresh) {
        setError(t("equipmentSettings.reloadFailed"));
        return;
      }
      setCurrent(fresh);
      setConflict(false);
      setError(null);
      if (fresh.isActive === targetActive) {
        setAlreadyInState(true);
        setReloadedNote(
          targetActive
            ? t("equipmentSettings.record.autoclave.alreadyInStateActive")
            : t("equipmentSettings.record.autoclave.alreadyInStateInactive")
        );
      } else {
        setReloadedNote(
          t("equipmentSettings.savedByOther", {
            value: fresh.isActive ? t("common.active") : t("common.inactive")
          })
        );
      }
    } catch (err: unknown) {
      if (!controller.signal.aborted && !axios.isCancel(err)) {
        setError(getErrorMessage(err, t("equipmentSettings.reloadFailed")));
      }
    } finally {
      if (!controller.signal.aborted) setReloading(false);
    }
  };

  const handleConfirm = async () => {
    if (!current || saving || reloading || conflict || alreadyInState) return;
    if (!reason.trim()) {
      setError(t("equipmentPage.autoclave.statusReasonRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    setConflict(false);
    setReloadedNote(null);
    try {
      await EquipmentConfigurationService.setAutoclaveProgramStatus(current.id, targetActive, reason.trim(), current.version);
      onClose();
      await onSaved();
      toast.success(targetActive ? t("equipmentPage.autoclave.activatedToast") : t("equipmentPage.autoclave.deactivatedToast"));
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
        setError(null);
      } else {
        setError(getErrorMessage(err, t("equipmentPage.autoclave.statusUpdateFailed")));
      }
    } finally {
      setSaving(false);
    }
  };

  const title = current
    ? targetActive
      ? t("equipmentPage.autoclave.activateDialogTitle", { code: current.programCode })
      : t("equipmentPage.autoclave.deactivateDialogTitle", { code: current.programCode })
    : "";

  return (
    <>
      <ReasonDialog
        open={Boolean(program && current)}
        title={title}
        onClose={() => {
          if (saving || reloading) return;
          if (alreadyInState) onClose();
          else guard.requestClose();
        }}
        onExited={onExited}
        onConfirm={() => void handleConfirm()}
        confirmText={targetActive ? t("equipmentPage.autoclave.activateConfirm") : t("equipmentPage.autoclave.deactivateConfirm")}
        confirmColor={targetActive ? "success" : "warning"}
        loading={saving || reloading}
        disabled={conflict || alreadyInState || saving || reloading || !reason.trim()}
        hideConfirm={alreadyInState}
        closeLabel={alreadyInState ? t("common.close") : undefined}
        error={error}
        reason={reason}
        onReasonChange={setReason}
        label={t("equipmentPage.autoclave.statusReasonLabel")}
        placeholder={t("equipmentPage.autoclave.statusReasonPlaceholder")}
        maxLength={500}
      >
        {conflict && (
          <Alert
            severity="warning"
            role="alert"
            sx={{
              bgcolor: theme.custom.status.inconclusive.bg,
              color: theme.custom.status.inconclusive.text,
              border: `1px solid ${theme.custom.status.inconclusive.border}`
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("equipmentSettings.record.autoclave.conflictTitle")}</Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>{t("equipmentSettings.record.autoclave.conflictDesc")}</Typography>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={reloading}
              onClick={() => void handleReload()}
              sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border }}
            >
              {t("equipmentSettings.reloadLatest")}
            </Button>
          </Alert>
        )}
        {reloadedNote && <Alert severity="info" role="status">{reloadedNote}</Alert>}
      </ReasonDialog>
      {guard.confirmation}
    </>
  );
}
