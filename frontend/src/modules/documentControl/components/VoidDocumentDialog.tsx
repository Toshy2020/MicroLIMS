import { useEffect, useState } from "react";
import { Alert, Box, TextField, Typography } from "@mui/material";
import { documentControlService } from "../services/documentControlService";
import { monospaceFontFamily } from "../../../theme/palette";
import { useTranslation } from "../../../i18n";
import { StatusBadge } from "../../../components/StatusBadge";
import { toActionError, type DocumentActionError } from "../documentActionError";
import type { DocumentMasterDto } from "../types/documentControlTypes";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { FactList } from "./FactList";

interface VoidDocumentDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onReload?: () => void | Promise<void>;
  // The record as loaded: its facts are shown and its version is sent.
  document: DocumentMasterDto | null;
}

export function VoidDocumentDialog({ open, onClose, onSuccess, onReload, document }: VoidDocumentDialogProps) {
  const { t } = useTranslation("documentControl");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setFailure(null);
  }, [open]);

  if (!document) return null;

  const isValid = reason.trim().length >= 10;
  const current = [...document.revisions].sort((a, b) => b.revisionSequence - a.revisionSequence)[0];

  const handleVoid = async () => {
    setLoading(true);
    setFailure(null);
    try {
      await documentControlService.voidMaster(document.id, reason.trim(), document.version);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("voidDocument.voidError")));
    } finally {
      setLoading(false);
    }
  };

  // A reload that fails is said here; the window keeps the reason and offers Reload again.
  const reload = onReload && (async () => {
    try {
      await onReload();
    } catch (err: unknown) {
      setFailure({ message: t("window.reloadFailed", { error: toActionError(err, t("common.unknownError")).message }), conflict: true });
    }
  });

  return (
    <DocumentFormDialog
      open={open}
      title={t("voidDocument.title")}
      onClose={onClose}
      onSubmit={handleVoid}
      submitLabel={loading ? t("voidDocument.voiding") : t("voidDocument.submit")}
      submitting={loading}
      submitDisabled={!isValid}
      destructive
      dirty={reason.trim().length > 0}
      failure={failure}
      onReload={reload}
    >
      <FactList
        facts={[
          { label: t("voidDocument.facts.code"), value: <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{document.companyDocumentCode}</Box> },
          { label: t("voidDocument.facts.title"), value: document.title },
          { label: t("voidDocument.facts.microLimsId"), value: <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{document.microLimsDocumentId}</Box> },
          {
            label: t("voidDocument.facts.revision"),
            value: current ? (
              <Box component="span" sx={{ display: "inline-flex", gap: 1, alignItems: "center" }}>
                <Typography component="span" variant="body2">{current.revisionNumber}</Typography>
                <StatusBadge status={current.revisionStatus} />
              </Box>
            ) : t("common.none")
          },
          { label: t("voidDocument.facts.owner"), value: document.documentOwnerName }
        ]}
      />
      <Alert severity="error" icon={false}>
        {t("voidDocument.warning", { code: document.companyDocumentCode })}
      </Alert>
      <TextField
        multiline
        minRows={3}
        fullWidth
        required
        label={t("voidDocument.reasonLabel")}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={loading}
        helperText={t("voidDocument.charsHelper", { count: reason.trim().length })}
        error={reason.length > 0 && !isValid}
      />
    </DocumentFormDialog>
  );
}
