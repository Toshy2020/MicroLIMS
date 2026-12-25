import { useState } from "react";
import { TextField, Typography } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import type { AuditTrailReviewDto, AuditTrailReviewFindingDto } from "../../services/auditTrailReviewService";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";

const MAX_COMMENT_LENGTH = 2000;

interface CloseFindingDialogProps {
  review: AuditTrailReviewDto;
  finding: AuditTrailReviewFindingDto;
  onClose: () => void;
  onSubmit: (comment: string) => Promise<void>;
}

// Mounted only while a finding is being closed, so every opening starts empty.
export function CloseFindingDialog({ review, finding, onClose, onSubmit }: CloseFindingDialogProps) {
  const { t } = useTranslation("auditReview");
  const [comment, setComment] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const guard = useDiscardGuard(comment.trim() !== "", onClose);

  const handleSubmit = async () => {
    setSubmitError(null);
    const trimmed = comment.trim();
    if (!trimmed) {
      setFieldError(t("detail.closeCommentRequired"));
      return;
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setFieldError(t("detail.closeCommentTooLong", { max: MAX_COMMENT_LENGTH }));
      return;
    }
    setFieldError(null);
    setSubmitting(true);
    try {
      await onSubmit(trimmed);
    } catch (err: unknown) {
      setSubmitError(serverMessage(err) ?? getErrorMessage(err, t("detail.closeError")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <FormDialog
        open
        title={t("detail.closeTitle", { id: finding.id })}
        onClose={() => {
          if (!submitting) guard.requestClose();
        }}
        onSubmit={handleSubmit}
        submitLabel={t("detail.closeFinding")}
        submitting={submitting}
        error={submitError}
      >
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          {t("detail.closeContext", { entry: finding.auditLogId, review: review.id, title: review.title })}
        </Typography>
        <TextField
          label={t("detail.closingComment")}
          size="small"
          required
          multiline
          minRows={3}
          fullWidth
          value={comment}
          onChange={(e) => {
            setComment(e.target.value);
            if (fieldError) setFieldError(null);
          }}
          error={Boolean(fieldError)}
          helperText={fieldError ?? `${comment.trim().length}/${MAX_COMMENT_LENGTH}`}
          slotProps={{ htmlInput: { maxLength: MAX_COMMENT_LENGTH } }}
        />
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
