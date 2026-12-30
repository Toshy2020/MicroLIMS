import { useEffect, useState } from "react";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { useTranslation } from "../../../../i18n";
import { serverMessage } from "../../../../utils/errorMessage";
import { isBlocked, isConflictError, type CryovialConflict } from "../useCryovialWindows";
import { CryovialItem } from "../types/cryovialTypes";

interface DestroyCryovialDialogProps {
  open: boolean;
  cryovial: CryovialItem | null;
  onCancel: () => void;
  onConfirm: (reason: string, password: string) => Promise<void>;
  conflict?: CryovialConflict;
  onRetry?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

// The server takes a reason of 5 to 500 characters.
const REASON_MIN = 5;
const REASON_MAX = 500;

const noRetry = () => undefined;
const noDirtyChange = () => undefined;

// Destroying a batch is signed: the reason typed here is the signature's comment.
export function DestroyCryovialDialog({
  open,
  cryovial,
  onCancel,
  onConfirm,
  conflict = "none",
  onRetry = noRetry,
  onDirtyChange = noDirtyChange
}: DestroyCryovialDialogProps) {
  const { t } = useTranslation("labConfig");
  const meaning = useSignatureMeaning(open ? "CryovialBatchWithdrawn" : null);
  const [reason, setReason] = useState("");
  const dirty = open && reason.trim().length > 0;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  if (!cryovial) return null;
  const reasonShort = dirty && reason.trim().length < REASON_MIN;
  const organismName = cryovial.organism?.scientificName ?? cryovial.organismNameSnapshot;

  return (
    <SignatureDialog
      open={open}
      stepName={t("cryovials.destroy.title")}
      confirmLabel={t("cryovials.destroy.confirm")}
      confirmColor="error"
      focusCancel
      details={{
        facts: [
          { label: t("cryovials.destroy.code"), value: cryovial.code },
          ...(organismName ? [{ label: t("cryovials.destroy.organism"), value: organismName }] : []),
          {
            label: t("cryovials.destroy.vialsRemaining"),
            value: t("cryovials.destroy.ofPrepared", { remaining: cryovial.vialsRemaining, prepared: cryovial.numberOfVialsPrepared })
          }
        ],
        warning: t("cryovials.destroy.warning")
      }}
      meaningStatement={meaning.text ?? ""}
      showComment
      commentLabel={t("cryovials.destroy.reasonLabel")}
      commentRequired
      commentFieldRequired
      commentMaxLength={REASON_MAX}
      comment={reason}
      onCommentChange={setReason}
      askBeforeDiscard
      warning={conflict === "reloaded" ? t("cryovials.conflict.reloaded") : undefined}
      blockedReason={
        isBlocked(conflict) ? t(`cryovials.conflict.${conflict}`) : reasonShort ? t("cryovials.destroy.reasonShort") : undefined
      }
      blockedAction={conflict === "reloadFailed" ? { label: t("common:actions.retry"), onClick: onRetry } : undefined}
      errorMessage={(err) =>
        isConflictError(err) ? t("cryovials.conflict.nothingSaved") : serverMessage(err) ?? t("common:signature.failed")
      }
      onCancel={onCancel}
      onConfirm={(password) => onConfirm(reason.trim(), password)}
    />
  );
}
