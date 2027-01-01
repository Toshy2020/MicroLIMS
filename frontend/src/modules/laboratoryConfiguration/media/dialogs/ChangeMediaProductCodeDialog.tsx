import { useState, useEffect } from "react";
import { Button, TextField, Stack } from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { masterDataOptions, MediaProductOption } from "../../../../services/masterDataOptions";
import { DraftGuard } from "../../../../components/DraftGuard";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";

interface ChangeMediaProductCodeDialogProps {
  open: boolean;
  product: MediaProductOption | null;
  onClose: () => void;
  onSuccess: () => void;
}

export function ChangeMediaProductCodeDialog({ open, product, onClose, onSuccess }: ChangeMediaProductCodeDialogProps) {
  const { t } = useTranslation("labConfig");
  const [newCode, setNewCode] = useState("");
  const [reason, setReason] = useState("");
  const [signatureOpen, setSignatureOpen] = useState(false);
  const meaning = useSignatureMeaning(open && signatureOpen && product ? "MasterDataChanged" : null);

  useEffect(() => {
    if (open) {
      setNewCode("");
      setReason("");
      setSignatureOpen(false);
    }
  }, [open, product]);

  const dirty = open && Boolean(newCode || reason);
  const guard = useDiscardGuard(dirty, onClose);

  if (!product) return null;

  const trimmedNewCode = newCode.trim();
  const trimmedReason = reason.trim();

  const handleConfirmSignature = async (password: string) => {
    await masterDataOptions.changeMediaProductCode(
      product.id,
      trimmedNewCode,
      trimmedReason,
      password
    );
    setSignatureOpen(false);
    onSuccess();
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open && !signatureOpen}
        title={t("media.changeCodeDialog.title", { name: product.name })}
        onClose={guard.requestClose}
        maxWidth="xs"
        actions={
          <>
            <Button onClick={guard.requestClose}>{t("media.changeCodeDialog.cancel")}</Button>
            <Button
              variant="contained"
              disabled={!trimmedNewCode || !trimmedReason}
              onClick={() => setSignatureOpen(true)}
            >
              {t("media.changeCodeDialog.continueToSign")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label={t("media.changeCodeDialog.currentCodeLabel")}
            value={product.code}
            slotProps={{ input: { readOnly: true } }}
            size="small"
          />
          <TextField
            label={t("media.changeCodeDialog.newCodeLabel")}
            required
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            placeholder={t("media.changeCodeDialog.newCodePlaceholder")}
            helperText={t("media.changeCodeDialog.newCodeHelper")}
            size="small"
            autoFocus
          />
          <TextField
            label={t("media.changeCodeDialog.reasonLabel")}
            required
            multiline
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("media.changeCodeDialog.reasonPlaceholder")}
            size="small"
          />
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={open && signatureOpen}
        stepName={t("media.changeCodeDialog.stepName")}
        confirmLabel={t("media.changeCodeDialog.confirmLabel")}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: [
            { label: t("media.changeCodeDialog.productLabel"), value: product.name },
            { label: t("media.changeCodeDialog.codeLabel"), value: `${product.code} → ${trimmedNewCode}` }
          ],
          ...(trimmedReason ? { reason: { label: t("media.changeCodeDialog.reasonLabel"), value: trimmedReason } } : {}),
          warning: t("media.changeCodeDialog.stockWarning")
        }}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={handleConfirmSignature}
      />
      {dirty && <DraftGuard dirty />}
      {guard.confirmation}
    </>
  );
}
