import React, { useState, useEffect, useRef } from "react";
import {
  Box,
  Button,
  Stack,
  TextField,
  Typography,
  Alert
} from "@mui/material";
import { toast } from "sonner";
import { AppDialog } from "../../../components/AppDialog";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useAuth } from "../../../contexts/AuthContext";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import type { SignatureMeaningKey } from "../../../services/signatureMeaningService";
import { formatRoleName } from "../../../utils/userDisplay";
import { useTranslation } from "../../../i18n";
import { serverMessage } from "../../../utils/errorMessage";
import { WorkingStandardService } from "../services/WorkingStandardService";
import type { WorkingStandardQualificationDto } from "../types";

export type SignOffActionType = "review" | "return" | "rejectReview" | "approve" | "rejectApproval";

interface SignOffDialogProps {
  open: boolean;
  actionType: SignOffActionType | null;
  qualificationId: number;
  qualificationCode: string;
  // What is being signed, shown beside the code when the caller has it.
  qualification?: Pick<WorkingStandardQualificationDto, "materialMasterName" | "sourceBatchNumber" | "potencyPercent">;
  onClose: () => void;
  onSuccess: (updated: WorkingStandardQualificationDto) => void;
}

export const SignOffDialog: React.FC<SignOffDialogProps> = ({
  open,
  actionType,
  qualificationId,
  qualificationCode,
  qualification,
  onClose,
  onSuccess
}) => {
  const { t } = useTranslation("workingStandards");
  const { t: tCommon } = useTranslation();
  const { fullName, username, role, roleName } = useAuth();
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // Return to draft is not a signature: no sentence is asked for.
  const meaningCode: SignatureMeaningKey | null =
    actionType === "review" ? "Reviewed"
      : actionType === "approve" ? "Approved:WorkingStandardQualification"
        : actionType === "rejectReview" || actionType === "rejectApproval" ? "Rejected:WorkingStandardQualification"
          : null;
  // Turned on for one render to ask for the signature meaning again after a failure.
  const [retrying, setRetrying] = useState(false);
  const meaning = useSignatureMeaning(open && !retrying ? meaningCode : null);
  useEffect(() => {
    if (retrying) setRetrying(false);
  }, [retrying]);

  useEffect(() => {
    if (open) {
      setComment("");
      setReason("");
      setError(null);
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }, [open, actionType]);

  if (!actionType) return null;

  const isReturn = actionType === "return";
  const isReject = actionType === "rejectReview" || actionType === "rejectApproval";
  const isApprove = actionType === "approve";
  const isReview = actionType === "review";

  const title = isReview ? t("signOffDialog.reviewTitle", { code: qualificationCode })
    : isApprove ? t("signOffDialog.approveTitle", { code: qualificationCode })
      : isReject ? t("signOffDialog.rejectTitle", { code: qualificationCode })
        : t("signOffDialog.returnTitle", { code: qualificationCode });
  const confirmLabel = isReview ? t("signOffDialog.reviewConfirm")
    : isApprove ? t("signOffDialog.approveConfirm")
      : isReject ? t("signOffDialog.rejectConfirm")
        : t("signOffDialog.returnConfirm");

  // Sends the action and closes; a refusal is thrown to whichever window is open.
  const send = async (password: string) => {
    let result: WorkingStandardQualificationDto;
    if (isReview) {
      result = await WorkingStandardService.review(qualificationId, { password, comment: comment.trim() || undefined });
      toast.success(t("signOffDialog.toastReviewed", { code: qualificationCode }));
    } else if (isApprove) {
      result = await WorkingStandardService.approve(qualificationId, { password, comment: comment.trim() || undefined });
      toast.success(t("signOffDialog.toastApproved", { code: qualificationCode }));
    } else if (actionType === "rejectReview") {
      result = await WorkingStandardService.rejectAtReview(qualificationId, { password, reason: reason.trim() });
      toast.success(t("signOffDialog.toastRejected", { code: qualificationCode }));
    } else if (actionType === "rejectApproval") {
      result = await WorkingStandardService.rejectAtApproval(qualificationId, { password, reason: reason.trim() });
      toast.success(t("signOffDialog.toastRejected", { code: qualificationCode }));
    } else {
      result = await WorkingStandardService.returnQualification(qualificationId, { reason: reason.trim() });
      toast.success(t("signOffDialog.toastReturned", { code: qualificationCode }));
    }
    onSuccess(result);
    onClose();
  };

  if (!isReturn) {
    const potency = qualification?.potencyPercent;
    return (
      <SignatureDialog
        key={`${actionType}-${qualificationId}`}
        open={open}
        stepName={title}
        confirmLabel={confirmLabel}
        confirmColor={isReject ? "error" : "primary"}
        focusCancel={isReject}
        meaningStatement={meaning.text ?? ""}
        meaningStatus={{ loading: meaning.loading || retrying, onRetry: () => setRetrying(true) }}
        // The Arabic approval text matches the approval sentence; the review and rejection texts do not.
        meaningStatementTranslation={isApprove ? t("signOffDialog.approveMeaning") : undefined}
        details={{
          facts: [
            { label: t("signOffDialog.codeFact"), value: qualificationCode },
            ...(qualification
              ? [
                  { label: t("signOffDialog.materialFact"), value: qualification.materialMasterName },
                  { label: t("signOffDialog.batchFact"), value: qualification.sourceBatchNumber },
                  ...(potency != null ? [{ label: t("signOffDialog.potencyFact"), value: `${potency}%` }] : [])
                ]
              : [])
          ]
        }}
        showComment
        commentLabel={isReject ? t("signOffDialog.reasonLabel") : t("signOffDialog.commentLabel")}
        commentPlaceholder={isReject ? t("signOffDialog.reasonPlaceholder") : undefined}
        commentRequired={isReject}
        comment={isReject ? reason : comment}
        onCommentChange={isReject ? setReason : setComment}
        errorMessage={(err) => serverMessage(err) ?? t("signOffDialog.actionFailed")}
        onCancel={onClose}
        onConfirm={send}
      />
    );
  }

  const isValid = reason.trim().length > 0;

  const handleReturn = async () => {
    if (!isValid || submitting || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await send("");
    } catch (err: unknown) {
      setError(serverMessage(err) ?? t("signOffDialog.actionFailed"));
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AppDialog
      open={open}
      title={title}
      titleSx={{ fontWeight: 700 }}
      onClose={onClose}
      maxWidth="xs"
      dividers
      busy={submitting}
      actions={
        <>
          <Button onClick={onClose} disabled={submitting}>{t("actions.cancel")}</Button>
          <Button variant="contained" color="warning" onClick={handleReturn} disabled={!isValid || submitting}>
            {submitting ? t("actions.processing") : confirmLabel}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}

        <Box>
          <Typography sx={{ fontWeight: 700 }}>{fullName ?? username}</Typography>
          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{formatRoleName(role, roleName, tCommon)}</Typography>
        </Box>

        {/* An instruction, not a signature statement: nothing is signed. */}
        <Alert severity="warning">{t("signOffDialog.returnMeaning")}</Alert>

        <TextField
          label={t("signOffDialog.reasonLabel")}
          multiline
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          autoFocus
          placeholder={t("signOffDialog.reasonPlaceholder")}
        />
      </Stack>
    </AppDialog>
  );
};
