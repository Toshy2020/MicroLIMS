import { useEffect, useState } from "react";
import { useTranslation } from "../../../../i18n";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import { serverMessage } from "../../../../utils/errorMessage";
import { CryovialService } from "../services/CryovialService";
import { organismName } from "../cryovialStatus";
import { isBlocked, isConflictError, type useCryovialWindows } from "../useCryovialWindows";
import { ThawVialReasonDialog } from "./ThawVialReasonDialog";
import { DestroyCryovialDialog } from "./DestroyCryovialDialog";
import { MoveCryovialStorageDialog } from "./MoveCryovialStorageDialog";

interface Props {
  windows: ReturnType<typeof useCryovialWindows>;
  // Called with the confirmation sentence after the server accepted the action.
  onDone: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}

// The approve / reject and destroy signatures, and the thaw and move windows. Each
// window keeps the batch and version it was opened with.
export function CryovialWindows({ windows, onDone, onDirtyChange }: Props) {
  const { t } = useTranslation("labConfig");
  const { open, close, submit, retry } = windows;
  const action = open?.action;
  const decision = action === "approve" || action === "reject" ? open : null;
  const approved = action === "approve";
  const meaning = useSignatureMeaning(decision ? (approved ? "Approved" : "Rejected:Cryovial") : null);
  const [comment, setComment] = useState("");

  useEffect(() => setComment(""), [open?.opening]);

  const commentDirty = decision !== null && comment.trim().length > 0;
  useEffect(() => {
    onDirtyChange(commentDirty);
    return () => onDirtyChange(false);
  }, [commentDirty, onDirtyChange]);

  const batch = open?.batch ?? null;
  const conflict = open?.conflict ?? "none";

  return (
    <>
      {action === "thaw" && batch && (
        <ThawVialReasonDialog
          key={open?.opening}
          open
          cryovial={batch}
          conflict={conflict}
          onRetry={retry}
          onDirtyChange={onDirtyChange}
          onCancel={close}
          onConfirm={(reason) =>
            submit(
              (c) => CryovialService.thawVial(c.id, reason, c.version),
              (c) => onDone(t("cryovials.page.thawed", { code: c.code }))
            )
          }
        />
      )}

      {action === "move" && batch && (
        <MoveCryovialStorageDialog
          key={open?.opening}
          cryovial={batch}
          conflict={conflict}
          onRetry={retry}
          onDirtyChange={onDirtyChange}
          onClose={close}
          onMove={(payload) =>
            submit(
              (c) => CryovialService.moveStorage(c.id, payload, c.version),
              (c) => onDone(t("cryovials.move.moved", { code: c.code }))
            )
          }
        />
      )}

      {action === "destroy" && batch && (
        <DestroyCryovialDialog
          key={open?.opening}
          open
          cryovial={batch}
          conflict={conflict}
          onRetry={retry}
          onDirtyChange={onDirtyChange}
          onCancel={close}
          onConfirm={(reason, password) =>
            submit(
              (c) => CryovialService.destroy(c.id, reason, password, c.version),
              (c) => onDone(t("cryovials.page.destroyed", { code: c.code }))
            )
          }
        />
      )}

      {decision && (
        <SignatureDialog
          key={decision.opening}
          open
          stepName={approved ? t("signature.approveCryovialStep") : t("signature.rejectCryovialStep")}
          confirmLabel={approved ? t("signature.signAndApprove") : t("signature.signAndReject")}
          confirmColor={approved ? "primary" : "error"}
          details={{
            facts: [
              { label: t("signature.batchCode"), value: decision.batch.code },
              ...(organismName(decision.batch) ? [{ label: t("signature.organism"), value: organismName(decision.batch)! }] : []),
              ...(decision.batch.material?.batchNumber ? [{ label: t("signature.sourceBatch"), value: decision.batch.material.batchNumber }] : []),
              { label: t("signature.vialsPrepared"), value: String(decision.batch.numberOfVialsPrepared) },
              ...(decision.batch.expiryDate ? [{ label: t("signature.expiryDate"), value: formatLabCalendarDate(decision.batch.expiryDate) }] : []),
              { label: t("signature.decision"), value: approved ? t("signature.approve") : t("signature.reject") }
            ],
            ...(approved ? {} : { warning: t("signature.cryovialRejectWarning") })
          }}
          meaningStatement={meaning.text ?? ""}
          showComment
          comment={comment}
          onCommentChange={setComment}
          askBeforeDiscard
          warning={conflict === "reloaded" ? t("cryovials.conflict.reloaded") : undefined}
          blockedReason={isBlocked(conflict) ? t(`cryovials.conflict.${conflict}`) : undefined}
          blockedAction={conflict === "reloadFailed" ? { label: t("common:actions.retry"), onClick: retry } : undefined}
          errorMessage={(err) =>
            isConflictError(err) ? t("cryovials.conflict.nothingSaved") : serverMessage(err) ?? t("common:signature.failed")
          }
          onCancel={close}
          onConfirm={(password) =>
            submit(
              (c) => CryovialService.approve(c.id, approved, password, comment, c.version),
              (c) => onDone(t(approved ? "cryovials.page.approved" : "cryovials.page.rejected", { code: c.code }))
            )
          }
        />
      )}
    </>
  );
}
