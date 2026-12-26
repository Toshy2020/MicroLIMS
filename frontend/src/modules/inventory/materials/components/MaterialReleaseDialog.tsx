import { useEffect, useState } from "react";
import { Button, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { useTranslation } from "../../../../i18n";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { MaterialService } from "../services/MaterialService";
import type { MaterialItem } from "../types/materialTypes";

interface MaterialReleaseDialogProps {
  open: boolean;
  material: MaterialItem | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

// Release gate for a lot in a category that needs approval before use. The server refuses the
// person who received the lot and shows its message in the signature dialog.

function buildLabel(tf: TFunction, material: MaterialItem): string {
  return tf("materials.release.lotLabel", { name: material.materialName, lot: material.batchNumber });
}

export function MaterialReleaseDialog({ open, material, onClose, onSuccess, onDirtyChange }: MaterialReleaseDialogProps) {
  const { t } = useTranslation("inventory");
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [comment, setComment] = useState("");
  const [signatureOpen, setSignatureOpen] = useState(false);
  const approved = decision === "approve";
  const meaning = useSignatureMeaning(open && signatureOpen && material ? (approved ? "Approved" : "Rejected:Material") : null);

  const isDirty = open && (decision !== "approve" || comment.length > 0 || signatureOpen);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  useEffect(() => {
    if (open) {
      setDecision("approve");
      setComment("");
      setSignatureOpen(false);
    }
  }, [open, material]);

  if (!material) return null;

  const trimmedComment = comment.trim();
  const label = buildLabel(t, material);

  const handleConfirmSignature = async (password: string) => {
    await MaterialService.release(material.id, { password, approved, comment: trimmedComment || null });
    setSignatureOpen(false);
    onSuccess(approved ? t("materials.release.released", { label }) : t("materials.release.rejectedMessage", { label }));
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open && !signatureOpen}
        title={t("materials.release.title", { name: material.materialName })}
        onClose={onClose}
        maxWidth="xs"
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button
              variant="contained"
              disabled={!approved && !trimmedComment}
              onClick={() => setSignatureOpen(true)}
            >
              {t("materials.release.continue")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {material.categoryName
              ? t("materials.release.introCategory", { lot: material.batchNumber, category: material.categoryName })
              : t("materials.release.intro", { lot: material.batchNumber })}
          </Typography>
          <FormControl>
            <FormLabel id="material-release-decision-label">{t("materials.release.decision")}</FormLabel>
            <RadioGroup
              row
              aria-labelledby="material-release-decision-label"
              value={decision}
              onChange={(e) => setDecision(e.target.value as "approve" | "reject")}
            >
              <FormControlLabel value="approve" control={<Radio />} label={t("materials.release.approve")} />
              <FormControlLabel value="reject" control={<Radio />} label={t("materials.release.reject")} />
            </RadioGroup>
          </FormControl>
          <TextField
            label={t("materials.release.comment")}
            required={!approved}
            multiline
            rows={3}
            size="small"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={approved ? t("materials.release.optional") : t("materials.release.rejectPlaceholder")}
            helperText={approved ? undefined : t("materials.release.requiredToReject")}
          />
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={open && signatureOpen}
        stepName={approved ? t("signature.approveMaterialStep") : t("signature.rejectMaterialStep")}
        confirmLabel={approved ? t("signature.signAndApprove") : t("signature.signAndReject")}
        confirmColor={approved ? "primary" : "error"}
        details={{
          facts: [
            { label: t("signature.material"), value: material.materialName },
            { label: t("signature.lot"), value: material.batchNumber },
            ...(material.categoryName ? [{ label: t("signature.category"), value: material.categoryName }] : []),
            { label: t("signature.decision"), value: approved ? t("materials.release.approve") : t("materials.release.reject") }
          ],
          ...(trimmedComment ? { reason: { label: t("materials.release.comment"), value: trimmedComment } } : {})
        }}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={handleConfirmSignature}
      />
    </>
  );
}
