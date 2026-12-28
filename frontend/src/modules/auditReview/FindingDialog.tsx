import { useState } from "react";
import { Box, TextField, Typography } from "@mui/material";
import { FormDialog } from "../../components/lab";
import type { AuditLogItem } from "../auditSearch/types/auditTypes";
import { monospaceFontFamily } from "../../theme/palette";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { formatUtcDateTime } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";

interface FindingDialogProps {
  open: boolean;
  entry: AuditLogItem | null;
  onClose: () => void;
  onSubmit: (note: string) => Promise<void>;
}

const MAX_NOTE_LENGTH = 2000;

export function FindingDialog({ open, entry, onClose, onSubmit }: FindingDialogProps) {
  const { t } = useTranslation("auditReview");
  const [note, setNote] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setNote("");
    setFieldError(null);
    setSubmitError(null);
  };

  const guard = useDiscardGuard(note.trim() !== "", () => {
    reset();
    onClose();
  });
  const handleClose = () => {
    if (submitting) return;
    guard.requestClose();
  };

  const handleSubmit = async () => {
    setSubmitError(null);
    const trimmed = note.trim();
    if (!trimmed) {
      setFieldError(t("finding.noteRequired"));
      return;
    }
    if (trimmed.length > MAX_NOTE_LENGTH) {
      setFieldError(t("finding.noteTooLong", { max: MAX_NOTE_LENGTH }));
      return;
    }
    setFieldError(null);

    setSubmitting(true);
    try {
      await onSubmit(trimmed);
      reset();
    } catch (err: unknown) {
      setSubmitError(serverMessage(err) ?? getErrorMessage(err, t("common.recordFindingError")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    <FormDialog
      open={open}
      title={t("finding.title")}
      onClose={handleClose}
      onSubmit={handleSubmit}
      submitLabel={t("common.recordFinding")}
      submitting={submitting}
      error={submitError}
    >
      {entry && (
        <Box sx={{ p: 1.5, borderRadius: 1, bgcolor: "action.hover" }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t("finding.auditEntry")}{" "}
            <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" }}>
              #{entry.id}
            </Box>{" "}
            · {entry.entityName}{" "}
            <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
              {entry.entityId}
            </Box>
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
            {t("finding.actionBy", { action: entry.action, user: entry.userName, time: formatUtcDateTime(entry.timestamp) })}
          </Typography>
        </Box>
      )}

      <TextField
        label={t("finding.noteLabel")}
        size="small"
        required
        multiline
        minRows={3}
        fullWidth
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          if (fieldError) setFieldError(null);
        }}
        error={Boolean(fieldError)}
        helperText={fieldError ?? `${note.trim().length}/${MAX_NOTE_LENGTH}`}
        slotProps={{ htmlInput: { maxLength: MAX_NOTE_LENGTH } }}
      />
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
