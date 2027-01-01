import { useState } from "react";
import { Alert, Box, Checkbox, FormControlLabel, TextField, Typography } from "@mui/material";
import type { AcknowledgementPresentationDto } from "../types/acknowledgementTypes";
import { StatusBadge } from "../../../components/StatusBadge";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatLabCalendarDate, formatLabDate } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { FactList } from "./FactList";

interface DocumentAcknowledgementDialogProps {
  open: boolean;
  context: AcknowledgementPresentationDto | null;
  onClose: () => void;
  onConfirmAcknowledgement: (confirmed: boolean, comments?: string) => Promise<void>;
}

// Read-and-understood (FS-1c-005). The statement and whether it may be given both come from the server.
export function DocumentAcknowledgementDialog({ open, context, onClose, onConfirmAcknowledgement }: DocumentAcknowledgementDialogProps) {
  const { t } = useTranslation("documentControl");
  const [confirmed, setConfirmed] = useState(false);
  const [comments, setComments] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  if (!context) return null;

  const close = () => {
    setConfirmed(false);
    setComments("");
    setFailure(null);
    onClose();
  };

  const submit = async () => {
    setSubmitting(true);
    setFailure(null);
    try {
      await onConfirmAcknowledgement(confirmed, comments.trim() || undefined);
      close();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("acknowledgement.submitError")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DocumentFormDialog
      open={open}
      title={t("acknowledgement.title")}
      subtitle={t("acknowledgement.subtitle", { code: context.companyDocumentCode, rev: context.revisionNumber, title: context.documentTitle })}
      dirty={confirmed || comments.trim() !== ""}
      failure={failure}
      onClose={close}
      onSubmit={submit}
      submitLabel={submitting ? t("acknowledgement.submitting") : t("acknowledgement.submit")}
      submitting={submitting}
      submitDisabled={!context.canAcknowledge || !confirmed}
      initialFocus="none"
    >
      {!context.canAcknowledge && (
        <Alert severity="warning">{context.validationMessage || t("acknowledgement.cannotAcknowledgeDefault")}</Alert>
      )}

      <Box sx={{ p: 2, borderRadius: 1, bgcolor: "background.default", border: 1, borderColor: "divider" }}>
        <FactList
          facts={[
            { label: t("acknowledgement.status"), value: <StatusBadge status={context.assignmentStatus} /> },
            { label: t("acknowledgement.assignedUser"), value: context.assignedUserName },
            {
              label: t("acknowledgement.dueDate"),
              value: context.dueDateUtc ? formatLabCalendarDate(context.dueDateUtc) : t("acknowledgement.noDueDate")
            },
            ...(context.controlledFileName
              ? [{ label: t("acknowledgement.controlledFile"), value: <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{context.controlledFileName}</Box> }]
              : []),
            {
              label: t("acknowledgement.reading"),
              value: context.openedAtUtc ? t("readingList.opened", { date: formatLabDate(context.openedAtUtc) }) : t("readingList.notOpened")
            }
          ]}
        />
      </Box>

      <Box sx={{ p: 2, borderRadius: 1, border: 1, borderColor: "divider", borderInlineStartWidth: 4, borderInlineStartColor: "primary.main" }}>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("acknowledgement.legalTitle")}</Typography>
        <Typography variant="body2" sx={{ fontStyle: "italic", my: 1 }}>"{context.legalStatementText}"</Typography>
        <FormControlLabel
          sx={{ minHeight: 44 }}
          control={<Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={!context.canAcknowledge || submitting} />}
          label={<Typography variant="body2" sx={{ fontWeight: 700 }}>{t("acknowledgement.confirmCheckbox")}</Typography>}
        />
      </Box>

      <TextField
        label={t("acknowledgement.remarksLabel")}
        placeholder={t("acknowledgement.remarksPlaceholder")}
        multiline
        rows={2}
        fullWidth
        size="small"
        value={comments}
        onChange={(e) => setComments(e.target.value)}
        disabled={!context.canAcknowledge || submitting}
      />
    </DocumentFormDialog>
  );
}
