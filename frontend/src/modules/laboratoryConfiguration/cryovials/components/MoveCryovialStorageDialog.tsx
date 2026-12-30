import { useEffect, useState } from "react";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../../i18n";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import {
  EMPTY_STORAGE_LOCATION,
  StorageLocationPicker,
  StorageLocationValue,
  isStorageLocationValid,
  storageLocationPayload
} from "../../../../components/StorageLocationPicker";
import { CryovialItem } from "../types/cryovialTypes";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { serverMessage } from "../../../../utils/errorMessage";
import { isBlocked, isConflictError, type CryovialConflict } from "../useCryovialWindows";
import { CryovialConflictAlert } from "./CryovialConflictAlert";

export function MoveCryovialStorageDialog({ cryovial, onClose, onMove, conflict, onRetry, onDirtyChange }: {
  cryovial: CryovialItem | null;
  onClose: () => void;
  onMove: (payload: { equipmentId: number | null; locationText: string | null; reason: string }) => Promise<void>;
  conflict: CryovialConflict;
  onRetry: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation("labConfig");
  const [location, setLocation] = useState<StorageLocationValue>(EMPTY_STORAGE_LOCATION);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLocation(EMPTY_STORAGE_LOCATION);
    setReason("");
    setError(null);
  }, [cryovial?.id]);

  const dirty = cryovial !== null && (reason.trim().length > 0 || location.equipmentId !== "" || location.locationText.trim().length > 0);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const guard = useDiscardGuard(dirty, onClose);

  if (!cryovial) return null;
  const valid = isStorageLocationValid(location) && reason.trim().length >= 5;

  const save = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onMove({ ...storageLocationPayload(location), reason: reason.trim() });
    } catch (e: unknown) {
      setError(isConflictError(e) ? t("cryovials.conflict.nothingSaved") : serverMessage(e) ?? t("cryovials.move.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    {guard.confirmation}
    <FloatingDialog
      open
      busy={submitting}
      maxWidth="sm"
      onClose={() => { if (!submitting) guard.requestClose(); }}
      title={t("cryovials.move.title")}
      actions={
        <>
          <Button onClick={guard.requestClose} disabled={submitting}>{t("cryovials.move.cancel")}</Button>
          <Button variant="contained" onClick={save} disabled={!valid || submitting || isBlocked(conflict)}>
            {submitting ? t("cryovials.move.saving") : t("cryovials.move.move")}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}
        <CryovialConflictAlert conflict={conflict} onRetry={onRetry} />
        <Typography sx={{ fontSize: 13 }}>
          <Trans
            i18nKey="cryovials.move.batchLine"
            ns="labConfig"
            values={{ code: cryovial.code, current: cryovial.storageCondition || t("cryovials.move.notRecorded") }}
            components={{ bold: <b /> }}
          />
        </Typography>
        <StorageLocationPicker value={location} onChange={setLocation} disabled={submitting} />
        <TextField
          size="small"
          fullWidth
          multiline
          rows={2}
          label={t("cryovials.move.reasonLabel")}
          value={reason}
          onChange={(e) => setReason(e.target.value.slice(0, 500))}
          error={reason.length > 0 && reason.trim().length < 5}
          helperText={reason.length > 0 && reason.trim().length < 5 ? t("cryovials.move.reasonShort") : t("cryovials.move.reasonHelper")}
        />
      </Stack>
    </FloatingDialog>
    </>
  );
}
