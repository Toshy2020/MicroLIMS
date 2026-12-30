import { useState, useEffect } from "react";
import { Button, TextField, Stack } from "@mui/material";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../i18n";
import { MaterialMasterService, MaterialMasterEntry, MATERIAL_MASTER_CODE_PREFIX } from "./services/MaterialMasterService";

interface ChangeMaterialMasterCodeDialogProps {
  open: boolean;
  entry: MaterialMasterEntry | null;
  // Other materials: the code prefix of the entry's material category (without the dash).
  categoryPrefix?: string;
  onClose: () => void;
  onSuccess: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ChangeMaterialMasterCodeDialog({ open, entry, categoryPrefix, onClose, onSuccess, onDirtyChange }: ChangeMaterialMasterCodeDialogProps) {
  const { t } = useTranslation("masterData");
  const [newCode, setNewCode] = useState("");
  const [reason, setReason] = useState("");
  const [signatureOpen, setSignatureOpen] = useState(false);
  const meaning = useSignatureMeaning(open && signatureOpen && entry ? "MasterDataChanged" : null);

  useEffect(() => {
    if (open) {
      setNewCode("");
      setReason("");
      setSignatureOpen(false);
    }
  }, [open, entry]);

  const dirty = open && Boolean(newCode || reason);
  const guard = useDiscardGuard(dirty, onClose);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  if (!entry) return null;

  const prefix = entry.category === "Other" ? `${categoryPrefix ?? ""}-` : MATERIAL_MASTER_CODE_PREFIX[entry.category];
  const trimmedNewCode = newCode.trim().toUpperCase();
  const trimmedReason = reason.trim();

  const handleConfirmSignature = async (password: string) => {
    await MaterialMasterService.changeCode(entry.id, trimmedNewCode, trimmedReason, password);
    setSignatureOpen(false);
    onSuccess();
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open && !signatureOpen}
        title={t("changeMaterialCode.title", { name: entry.name })}
        onClose={guard.requestClose}
        maxWidth="xs"
        actions={
          <>
            <Button onClick={guard.requestClose}>{t("common.cancel")}</Button>
            <Button
              variant="contained"
              disabled={!trimmedNewCode || !trimmedReason}
              onClick={() => setSignatureOpen(true)}
            >
              {t("changeMaterialCode.continueToSign")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t("changeMaterialCode.currentCodeLabel")} value={entry.code} slotProps={{ input: { readOnly: true } }} size="small" />
          <TextField
            label={t("changeMaterialCode.newCodeLabel")}
            required
            value={newCode}
            onChange={(e) => setNewCode(e.target.value.toUpperCase())}
            placeholder={t("changeMaterialCode.newCodePlaceholder", { prefix })}
            helperText={t("changeMaterialCode.newCodeHelper", { prefix })}
            size="small"
            autoFocus
          />
          <TextField
            label={t("changeMaterialCode.reasonLabel")}
            required
            multiline
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("changeMaterialCode.reasonPlaceholder")}
            size="small"
          />
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={open && signatureOpen}
        stepName={t("changeMaterialCode.stepName")}
        confirmLabel={t("changeMaterialCode.confirmLabel")}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: [
            { label: t("changeMaterialCode.materialLabel"), value: entry.name },
            { label: t("changeMaterialCode.codeLabel"), value: `${entry.code} → ${trimmedNewCode}` }
          ],
          ...(trimmedReason ? { reason: { label: t("changeMaterialCode.reasonLabel"), value: trimmedReason } } : {}),
          warning: t("changeMaterialCode.stockWarning")
        }}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={handleConfirmSignature}
      />
      {guard.confirmation}
    </>
  );
}
