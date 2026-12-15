import { useState } from "react";
import { toast } from "sonner";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useTranslation } from "../../i18n";
import {
  competencyService,
  type AnalystQualificationDto
} from "../../services/competencyService";

export interface WithdrawDialogProps {
  open: boolean;
  qualificationId: number;
  version?: number | null;
  analystName: string;
  testLabel: string;
  onClose: () => void;
  onWithdrawn: (qualification: AnalystQualificationDto) => void;
}

export function WithdrawDialog({
  open,
  qualificationId,
  version,
  analystName,
  testLabel,
  onClose,
  onWithdrawn
}: WithdrawDialogProps) {
  const { t } = useTranslation("competency");
  const meaning = useSignatureMeaning(open ? "AnalystQualificationWithdrawn" : null);
  const [reason, setReason] = useState("");

  const handleCancel = () => {
    setReason("");
    onClose();
  };

  const handleConfirm = async (password: string) => {
    const payload = { reason: reason.trim(), password };
    const updated =
      version != null
        ? await competencyService.withdraw(qualificationId, payload, version)
        : await competencyService.withdraw(qualificationId, payload);
    toast.success(t("withdraw.success"));
    setReason("");
    onWithdrawn(updated);
    onClose();
  };

  return (
    <SignatureDialog
      open={open}
      showComment
      commentRequired
      commentLabel={t("withdraw.reasonLabel")}
      comment={reason}
      onCommentChange={setReason}
      meaningStatement={meaning.text ?? ""}
      context={t("withdraw.meaningStatement", {
        analyst: analystName,
        test: testLabel
      })}
      onCancel={handleCancel}
      onConfirm={handleConfirm}
    />
  );
}
