import { useEffect, useState } from "react";
import { Alert, TextField } from "@mui/material";
import { documentControlService } from "../services/documentControlService";
import { useTranslation } from "../../../i18n";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface CancelDraftDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onReload?: () => void;
  revisionId: number;
  // The revision's row version as loaded.
  version?: number;
  revisionNumber: string;
  companyDocumentCode: string;
}

export function CancelDraftDialog({
  open,
  onClose,
  onSuccess,
  onReload,
  revisionId,
  version,
  revisionNumber,
  companyDocumentCode
}: CancelDraftDialogProps) {
  const { t } = useTranslation("documentControl");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setFailure(null);
  }, [open]);

  const isValid = reason.trim().length >= 10;

  const handleCancel = async () => {
    setLoading(true);
    setFailure(null);
    try {
      await documentControlService.cancelDraftRevision(revisionId, reason.trim(), version);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("cancelDraft.cancelError")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <DocumentFormDialog
      open={open}
      title={t("cancelDraft.title")}
      onClose={onClose}
      onSubmit={handleCancel}
      submitLabel={loading ? t("cancelDraft.cancelling") : t("cancelDraft.submit")}
      cancelLabel={t("cancelDraft.close")}
      submitting={loading}
      submitDisabled={!isValid}
      destructive
      dirty={reason.trim().length > 0}
      failure={failure}
      onReload={onReload}
    >
      <Alert severity="error" icon={false}>
        {t("cancelDraft.warning", { rev: revisionNumber, code: companyDocumentCode })}
      </Alert>
      <TextField
        multiline
        minRows={3}
        fullWidth
        required
        label={t("cancelDraft.reasonLabel")}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={loading}
        helperText={t("cancelDraft.charsHelper", { count: reason.trim().length })}
        error={reason.length > 0 && !isValid}
      />
    </DocumentFormDialog>
  );
}
