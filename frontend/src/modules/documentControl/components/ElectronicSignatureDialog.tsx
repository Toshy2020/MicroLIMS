import React from "react";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useAuth } from "../../../contexts/AuthContext";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";

interface ElectronicSignatureDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
  documentCode: string;
  documentTitle: string;
  revisionNumber: string;
  // Set only when the task was assigned to someone other than the person signing.
  assignedApprover?: { fullName: string; username: string };
}

// Document approval on the common signature window: the legal notice, the assigned-approver
// note and the revision being signed are what this caller adds.
export const ElectronicSignatureDialog: React.FC<ElectronicSignatureDialogProps> = ({
  open,
  onClose,
  onConfirm,
  documentCode,
  documentTitle,
  revisionNumber,
  assignedApprover
}) => {
  const { t } = useTranslation("documentControl");
  const { fullName, username } = useAuth();
  // Turned on for one render to ask for the signature meaning again after a failure.
  const [retrying, setRetrying] = React.useState(false);
  const meaning = useSignatureMeaning(open && !retrying ? "Approved:DocumentRevision" : null);
  React.useEffect(() => {
    if (retrying) setRetrying(false);
  }, [retrying]);

  return (
    <SignatureDialog
      open={open}
      stepName={t("signatureDialog.stepName")}
      confirmLabel={t("signatureDialog.submit")}
      meaningStatement={meaning.text ?? ""}
      meaningStatus={{ loading: meaning.loading || retrying, onRetry: () => setRetrying(true) }}
      details={{
        facts: [
          { label: t("signatureDialog.documentCode"), value: documentCode },
          { label: t("signatureDialog.revisionNumber"), value: t("common.rev", { number: revisionNumber }) },
          { label: t("signatureDialog.documentTitle"), value: documentTitle }
        ],
        warningTitle: t("signatureDialog.statutoryTitle"),
        warning: t("signatureDialog.statutoryBody"),
        note: assignedApprover && t("signatureDialog.assignedNotice", {
          assignedName: assignedApprover.fullName,
          assignedUsername: assignedApprover.username,
          signerName: fullName ?? "",
          signerUsername: username ?? ""
        })
      }}
      errorMessage={(error) => serverMessage(error) ?? getErrorMessage(error, t("signatureDialog.authFailed"))}
      onCancel={onClose}
      onConfirm={async (password) => {
        await onConfirm(password);
        onClose();
      }}
    />
  );
};
