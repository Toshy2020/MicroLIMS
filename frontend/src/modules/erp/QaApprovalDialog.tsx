import { useState } from "react";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import type { QaApproval } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

export interface ApprovalFact { label: string; value: string | null }

// Own-signature confirmation for releasing a held ERP outbox message, in the common signing window.
export function QaApprovalDialog({ title, meaning, meaningLoading, onRetryMeaning, facts = [], waiting, onCancel, onConfirm }: {
  title: string;
  meaning: string;
  meaningLoading?: boolean;
  onRetryMeaning?: () => void;
  facts?: ApprovalFact[];
  waiting?: { message: string; onRetry?: () => void };
  // Kept optional for compatibility with existing callers; this dialog always signs for the logged-in user.
  ownSignature?: boolean;
  onCancel: () => void;
  onConfirm: (approval: QaApproval) => Promise<void>;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const username = useOptionalAuth()?.username?.trim() ?? "";
  const [reason, setReason] = useState("");

  return (
    <SignatureDialog
      open
      focusCancel
      stepName={title}
      confirmLabel={t("erp.signAndRelease")}
      details={{ facts: facts.flatMap((fact) => fact.value ? [{ label: fact.label, value: fact.value }] : []) }}
      meaningStatement={meaning}
      meaningStatus={onRetryMeaning ? { loading: !!meaningLoading, onRetry: onRetryMeaning }
        : meaningLoading ? { loading: true, onRetry: () => {} } : undefined}
      blockedReason={waiting?.message ?? (username ? undefined : t("erp.signerUnavailable"))}
      blockedAction={waiting?.onRetry ? { label: t("common:actions.retry"), onClick: waiting.onRetry } : undefined}
      showComment
      commentRequired
      commentFieldRequired
      commentLabel={t("erp.reason")}
      commentMaxLength={1000}
      comment={reason}
      onCommentChange={setReason}
      askBeforeDiscard
      askBeforeDiscardPassword
      clearPasswordOnSubmit
      errorMessage={(failure) => getErrorMessage(failure, t("erp.actionFailed"))}
      onCancel={onCancel}
      onConfirm={(password) => onConfirm({ qaUsername: username, qaPassword: password, reason: reason.trim() })}
    />
  );
}
