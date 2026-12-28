import { useEffect, useState } from "react";
import { Alert, AlertTitle, Box, Button, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, TextField, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { useTranslation } from "../../../../i18n";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { RecordFacts } from "../../../../components/RecordFacts";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../../utils/formatDate";
import { serverMessage } from "../../../../utils/errorMessage";
import { awaitsDecision, certificateState } from "../materialStatus";
import { MaterialService } from "../services/MaterialService";
import { CertificateLink } from "./CertificateLink";
import type { MaterialItem } from "../types/materialTypes";

interface MaterialReleaseDialogProps {
  open: boolean;
  material: MaterialItem | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  // The lot was read again after a refused signature: the screen behind reads it too.
  onReread?: () => void;
}

// Release gate for a lot in a category that needs approval before use. The server refuses the
// person who received the lot and shows its message in the signature dialog.

function buildLabel(tf: TFunction, material: MaterialItem): string {
  return tf("materials.release.lotLabel", { name: material.materialName, lot: material.batchNumber });
}

export function MaterialReleaseDialog({ open, material: opened, onClose, onSuccess, onDirtyChange, onReread }: MaterialReleaseDialogProps) {
  const { t } = useTranslation("inventory");
  const [decision, setDecision] = useState<"" | "approve" | "reject">("");
  const [comment, setComment] = useState("");
  const [signatureOpen, setSignatureOpen] = useState(false);
  // The server's refusal of a changed record, and the lot as read again (decision and comment are kept).
  const [conflict, setConflict] = useState<string | null>(null);
  const [reread, setReread] = useState<MaterialItem | null>(null);
  const [rereading, setRereading] = useState(false);
  const [rereadFailed, setRereadFailed] = useState(false);
  const material = reread && reread.id === opened?.id ? reread : opened;
  const approved = decision === "approve";
  const rejecting = decision === "reject";
  const meaning = useSignatureMeaning(open && signatureOpen && material ? (approved ? "Approved" : "Rejected:Material") : null);

  const isDirty = open && (decision !== "" || comment.length > 0 || signatureOpen);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  useEffect(() => {
    if (open) {
      setDecision("");
      setComment("");
      setSignatureOpen(false);
      setConflict(null);
      setReread(null);
      setRereadFailed(false);
    }
  }, [open, opened]);

  if (!material) return null;

  const trimmedComment = comment.trim();
  const decided = !awaitsDecision(material) && reread !== null;
  const label = buildLabel(t, material);
  const certificate = certificateState(material);
  const certificateMissing = certificate === "missing";
  const certificateText = certificate ? t(`materials.certificate.${certificate}`) : "—";
  // What the signer decides on, shown before and inside the signature step.
  const receivedBy = [material.createdByName ?? "—", material.createdAt ? formatUtcDateTime(material.createdAt) : null].filter(Boolean).join(" · ");
  const lotFacts = [
    { label: t("materials.release.stockAndLot"), value: `${material.stockId ?? "—"} · ${material.batchNumber}` },
    { label: t("materials.record.facts.manufacturer"), value: material.manufacturerName || "—" },
    { label: t("materials.record.facts.receivedBy"), value: receivedBy },
    { label: t("materials.record.facts.quantityReceived"), value: material.quantityReceived == null ? "—" : `${material.quantityReceived} ${material.unit}` },
    { label: t("materials.record.facts.expiry"), value: material.expiryDate ? formatLabCalendarDate(material.expiryDate) : "—" },
    { label: t("materials.release.storage"), value: [material.location, material.storageCondition].filter(Boolean).join(" · ") || "—" },
    { label: t("materials.record.facts.certificate"), value: certificateText }
  ];
  const shownFacts = lotFacts.map((fact, index) =>
    index === lotFacts.length - 1
      ? {
          label: fact.label,
          value: (
            <Box component="span" sx={{ display: "flex", flexWrap: "wrap", columnGap: 1 }}>
              <span>{certificateText}</span>
              <CertificateLink lot={material} />
            </Box>
          )
        }
      : fact
  );

  const handleConfirmSignature = async (password: string) => {
    try {
      await MaterialService.release(material.id, { password, approved, comment: trimmedComment || null }, material.version);
    } catch (err: unknown) {
      if ((err as { response?: { status?: number } }).response?.status !== 409) throw err;
      setSignatureOpen(false);
      setConflict(serverMessage(err) || t("materials.release.rereadFailed"));
      return;
    }
    setSignatureOpen(false);
    onSuccess(approved ? t("materials.release.released", { label }) : t("materials.release.rejectedMessage", { label }));
    onClose();
  };

  const readAgain = async () => {
    setRereading(true);
    setRereadFailed(false);
    try {
      setReread(await MaterialService.getById(material.id));
      setConflict(null);
      onReread?.();
    } catch {
      setRereadFailed(true);
    } finally {
      setRereading(false);
    }
  };

  return (
    <>
      <FloatingDialog
        open={open && !signatureOpen}
        title={t("materials.release.title", { name: material.materialName })}
        onClose={onClose}
        maxWidth="sm"
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button
              variant="contained"
              disabled={decision === "" || (rejecting && !trimmedComment) || conflict !== null || decided}
              onClick={() => setSignatureOpen(true)}
            >
              {t(decision === "" ? "materials.release.choose" : approved ? "materials.release.continueApprove" : "materials.release.continueReject")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          {conflict && (
            <Alert
              severity="warning"
              action={<Button color="inherit" size="small" disabled={rereading} onClick={readAgain}>{t("materials.release.reread")}</Button>}
            >
              {conflict}
            </Alert>
          )}
          {rereadFailed && <Alert severity="error">{t("materials.release.rereadFailed")}</Alert>}
          {decided && <Alert severity="info">{t("materials.release.decided")}</Alert>}
          <Typography variant="body2" color="text.secondary">
            {material.categoryName
              ? t("materials.release.introCategory", { lot: material.batchNumber, category: material.categoryName })
              : t("materials.release.intro", { lot: material.batchNumber })}
          </Typography>
          <RecordFacts facts={shownFacts} />
          {certificateMissing && (
            <Alert severity="warning">
              <AlertTitle>{t("materials.release.certificateMissingTitle")}</AlertTitle>
              {t("materials.release.certificateMissing")}
            </Alert>
          )}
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
            required={rejecting}
            multiline
            rows={3}
            size="small"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={rejecting ? t("materials.release.rejectPlaceholder") : t("materials.release.optional")}
            helperText={rejecting ? t("materials.release.requiredToReject") : t("materials.release.commentHint")}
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
            ...(material.categoryName ? [{ label: t("signature.category"), value: material.categoryName }] : []),
            ...lotFacts,
            { label: t("signature.decision"), value: approved ? t("materials.release.approve") : t("materials.release.reject") }
          ],
          ...(certificateMissing ? { warningTitle: t("materials.release.certificateMissingTitle"), warning: t("materials.release.certificateMissing") } : {}),
          ...(trimmedComment ? { reason: { label: t("materials.release.comment"), value: trimmedComment } } : {})
        }}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => setSignatureOpen(false)}
        onConfirm={handleConfirmSignature}
      />
    </>
  );
}
