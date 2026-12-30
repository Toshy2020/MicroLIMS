import { useState } from "react";
import axios from "axios";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { useTranslation } from "../../../../i18n";
import { serverMessage } from "../../../../utils/errorMessage";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import { checkAfterConflict, type DecisionConflictState, type FreshDecision } from "../mediaDecisionConflict";

interface MediaDecisionSignatureDialogProps {
  lot: MediaLot;
  approved: boolean;
  meaningText: string;
  comment: string;
  onCommentChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: (password: string) => Promise<void>;
  // Reads the lot again after a 409: one reload of the page. null when it failed.
  onReload: () => Promise<FreshDecision | null>;
  // The version the next signature is made against; only given when the lot can still be signed.
  onVersion: (version: number | undefined) => void;
}

/**
 * Shared release/reject electronic signature dialog for both the media lots
 * register and the media lot record page.
 * Comment is optional on release and required (max 500 chars) on reject.
 * After a 409 nothing is signed; signing is offered again only when the lot was read again, still waits for a
 * decision and the server still allows it.
 */
export function MediaDecisionSignatureDialog({
  lot,
  approved,
  meaningText,
  comment,
  onCommentChange,
  onCancel,
  onConfirm,
  onReload,
  onVersion
}: MediaDecisionSignatureDialogProps) {
  const { t } = useTranslation("labConfig");
  const [conflict, setConflict] = useState<DecisionConflictState>({ kind: "none" });

  const recover = async () => {
    setConflict({ kind: "checking" });
    const next = await checkAfterConflict(lot.id, onReload);
    if (next.kind === "reloaded") onVersion(next.version);
    setConflict(next);
  };

  const confirm = async (password: string) => {
    try {
      await onConfirm(password);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) await recover();
      throw err;
    }
  };

  const blockedReason =
    conflict.kind === "checking" ? t("media.lotRecord.conflict.checking")
    : conflict.kind === "reloadFailed" ? t("media.lotRecord.conflict.reloadFailed")
    : conflict.kind === "decided" ? t("media.lotRecord.conflict.decided")
    : conflict.kind === "refused" ? conflict.reason ?? t("media.lotRecord.conflict.refused")
    : undefined;

  return (
    <SignatureDialog
      open
      stepName={approved ? t("signature.approveMediaStep") : t("signature.rejectMediaStep")}
      confirmLabel={approved ? t("signature.signAndApprove") : t("signature.signAndReject")}
      confirmColor={approved ? "primary" : "error"}
      details={{
        facts: [
          { label: t("signature.lotNumber"), value: lot.lotNumber },
          ...(lot.material?.materialName ? [{ label: t("signature.medium"), value: lot.material.materialName }] : []),
          ...(lot.material?.batchNumber ? [{ label: t("signature.sourceBatch"), value: lot.material.batchNumber }] : []),
          ...(lot.expiryDate ? [{ label: t("signature.expiryDate"), value: formatLabCalendarDate(lot.expiryDate) }] : []),
          { label: t("signature.decision"), value: approved ? t("signature.approve") : t("signature.reject") }
        ]
      }}
      meaningStatement={meaningText}
      showComment
      comment={comment}
      onCommentChange={onCommentChange}
      commentRequired={!approved}
      commentLabel={approved ? undefined : t("common:signature.commentRequired")}
      commentMaxLength={500}
      askBeforeDiscard
      warning={conflict.kind === "reloaded" ? t("media.lotRecord.conflict.reloaded") : undefined}
      blockedReason={blockedReason}
      blockedAction={
        conflict.kind === "reloadFailed"
          ? { label: t("common:actions.retry"), onClick: () => void recover() }
          : undefined
      }
      errorMessage={(err) =>
        axios.isAxiosError(err) && err.response?.status === 409
          ? t("media.lotRecord.conflict.nothingSigned")
          : serverMessage(err) ?? t("common:signature.failed")
      }
      onCancel={onCancel}
      onConfirm={confirm}
    />
  );
}
