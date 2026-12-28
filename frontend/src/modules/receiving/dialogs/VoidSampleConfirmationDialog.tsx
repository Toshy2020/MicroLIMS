import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Typography,
  Box,
  Alert,
  TextField,
  Stack,
  useTheme
} from "@mui/material";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import { Trans } from "react-i18next";
import { SampleRecord } from "../types/receivingTypes";
import { CategoryBadge, categoryLabel } from "../../../components/StatusBadge";
import { ReceiveService } from "../services/ReceiveService";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { SignatureDialog, type SignatureDetails } from "../../../components/SignatureDialog";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { SentForSignatureAlert } from "../../signatureRequests/SignatureRequestNotice";
import { useSampleChangeApproval } from "../../signatureRequests/useSampleChangeApproval";
import type { RequiredSigner } from "../../../services/signatureRequestService";
import { hasServerCode, serverMessage } from "../../../utils/errorMessage";

interface Props {
  open: boolean;
  sample: SampleRecord | null;
  onClose: () => void;
  onSuccess: () => void;
  onWaiting: () => void;
}

export function VoidSampleConfirmationDialog({ open, sample, onClose, onSuccess, onWaiting }: Props) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "common", "signatureRequests"]);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [signing, setSigning] = useState(false);
  // What the signing window shows and sends, taken when it opens. Kept after it closes, so it does not
  // change while it fades.
  const [signature, setSignature] = useState<{ sampleId: number; reason: string; details: SignatureDetails } | null>(null);
  const [loadedVersion, setLoadedVersion] = useState<number | undefined>(sample?.version);
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Why the last Reload failed. Signing stays blocked until a retry reads the record again.
  const [reloadError, setReloadError] = useState<string | null>(null);
  const approval = useSampleChangeApproval(open, sample?.sampleId, "Void");

  useEffect(() => {
    setLoadedVersion(sample?.version);
  }, [open, sample?.sampleId, sample?.version]);

  const handleReload = useCallback(async () => {
    setReloadError(null);
    approval.reload();
    if (!sample) return;
    try {
      const latest = await ReceiveService.getSample(sample.sampleId);
      if (latest) {
        setLoadedVersion(latest.version);
      } else {
        setReloadError(t("signatureRequests:reloadFailed"));
      }
    } catch (err) {
      setReloadError(serverMessage(err) ?? t("signatureRequests:reloadFailed"));
    }
  }, [approval, sample, t]);

  if (!sample) return null;

  const handleConfirm = () => {
    if (!reason.trim()) {
      setReasonError(true);
      return;
    }
    setSignature({
      sampleId: sample.sampleId,
      reason: reason.trim(),
      details: {
        facts: [
          { label: t("voidSample.factReference"), value: sample.referenceNumber },
          { label: t("voidSample.factSampleId"), value: `#${sample.sampleId}` },
          ...(sample.displayName ? [{ label: t("voidSample.factItem"), value: sample.displayName }] : []),
          { label: t("voidSample.factItemType"), value: categoryLabel(sample.category, t) },
          ...(sample.batchNumber ? [{ label: t("voidSample.factBatch"), value: sample.batchNumber }] : []),
          ...(sample.controlNumber ? [{ label: t("voidSample.factControl"), value: sample.controlNumber }] : [])
        ],
        reason: { label: t("voidSample.factReason"), value: reason.trim() }
      }
    });
    setSigning(true);
  };

  // A failed signature or a refusal is thrown back to the signature dialog,
  // which shows the server's message and stays open.
  const handleSign = async (password: string) => {
    if (!signature) return;
    try {
      const outcome = await ReceiveService.voidSample(
        signature.sampleId,
        signature.reason,
        password,
        loadedVersion,
        approval.preview?.meaning
      );
      setSigning(false);
      setReason("");
      if (outcome.kind === "waiting") {
        setWaitingRequest({
          requestId: outcome.requestId,
          requiredSigner: outcome.request.requiredSigner,
          deliveryWarning: outcome.deliveryWarning
        });
        onWaiting();
        return;
      }
      onSuccess();
    } catch (err) {
      if (hasServerCode(err, "SignatureRequest.MeaningChanged")) {
        approval.reload();
      }
      throw err;
    }
  };

  const handleCancel = () => {
    setWaitingRequest(null);
    setReason("");
    setReasonError(false);
    setReloadError(null);
    setSigning(false);
    onClose();
  };

  if (waitingRequest) {
    return (
      <FloatingDialog
        open={open}
        onClose={handleCancel}
        maxWidth="sm"
        title={t("voidSample.title")}
        actions={
          <Button variant="contained" onClick={handleCancel}>
            {t("common:actions.close")}
          </Button>
        }
      >
        <SentForSignatureAlert
          requestId={waitingRequest.requestId}
          requiredSigner={waitingRequest.requiredSigner}
          deliveryWarning={waitingRequest.deliveryWarning}
        />
      </FloatingDialog>
    );
  }

  return (
    <>
      <FloatingDialog
        open={open}
        onClose={handleCancel}
        // Voiding is destructive: focus starts on Cancel, so an accidental Enter never opens the signature step.
        onEntered={() => {
          const cancel = cancelRef.current;
          const dialog = cancel?.closest('[role="dialog"]');
          if (document.activeElement === dialog || !dialog?.contains(document.activeElement)) cancel?.focus();
        }}
        maxWidth="sm"
        paperSx={{ borderRadius: 2.5, p: 1 }}
        titleSx={{ display: "flex", alignItems: "center", gap: 1.25, pb: 1 }}
        title={
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
            <Box
              component="span"
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 36,
                height: 36,
                borderRadius: 2,
                flexShrink: 0,
                bgcolor: theme.custom.status.detected.bg,
                color: theme.custom.status.detected.text
              }}
            >
              <BlockOutlinedIcon sx={{ fontSize: 22 }} />
            </Box>
            <Box component="span" sx={{ display: "block" }}>
              <Typography component="span" sx={{ display: "block", fontSize: 16, fontWeight: 700, color: "text.primary" }}>
                {t("voidSample.title")}
              </Typography>
              <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
                {t("voidSample.subtitle")}
              </Typography>
            </Box>
          </Box>
        }
        actions={
          <>
            {!reason.trim() && (
              <Typography role="status" sx={{ fontSize: 12, color: "text.secondary", mr: "auto", pl: 1 }}>
                {t("voidSample.enterReasonHint")}
              </Typography>
            )}
            <Button ref={cancelRef} autoFocus onClick={handleCancel} color="inherit">
              {t("voidSample.cancel")}
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={!reason.trim() || approval.loading || approval.error || !approval.preview?.meaningText?.trim()}
              variant="contained"
              color="error"
              startIcon={<BlockOutlinedIcon />}
              sx={{
                fontWeight: 700,
                textTransform: "none",
                px: 2.5
              }}
            >
              {approval.preview?.qaRequired ? t("signatureRequests:signAndSendToQa") : t("voidSample.signAndVoid")}
            </Button>
          </>
        }
      >
        {approval.error && (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            action={<Button color="inherit" size="small" onClick={approval.reload}>{t("signatureRequests:retry")}</Button>}
          >
            {t("signatureRequests:approvalPreviewFailed")}
          </Alert>
        )}

        {approval.preview?.qaRequired && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t("signatureRequests:qaRequiredNotice")}
          </Alert>
        )}

        <Alert
          severity="warning"
          icon={<WarningAmberOutlinedIcon />}
          sx={{
            mb: 2.5,
            fontSize: 12.5,
            border: "1px solid",
            borderColor: "warning.light"
          }}
        >
          <Trans
            i18nKey="voidSample.warning"
            ns="receiving"
            values={{ name: sample.displayName, sampleId: sample.sampleId }}
            components={{ strong: <strong />, ltr: <Ltr>{null}</Ltr> }}
          />
        </Alert>

        <Box
          sx={{
            p: 1.75,
            mb: 2.5,
            borderRadius: 2,
            bgcolor: "background.default",
            border: "1px solid",
            borderColor: "divider"
          }}
        >
          <Stack spacing={1}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("voidSample.sampleReference")}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: theme.palette.primary.main }}>
                <Ltr>{sample.referenceNumber}</Ltr> (<Ltr>#{sample.sampleId}</Ltr>)
              </Typography>
            </Box>

            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("voidSample.itemLocation")}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.primary" }}>
                {sample.displayName}
              </Typography>
            </Box>

            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("voidSample.itemType")}
              </Typography>
              <CategoryBadge category={sample.category} />
            </Box>

            {(sample.batchNumber || sample.controlNumber) && (
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                  {t("voidSample.batchControl")}
                </Typography>
                <Typography sx={{ fontSize: 12, color: "text.primary" }}>
                  {sample.batchNumber && (
                    <>
                      {t("register.batchPrefix")} <Ltr>{sample.batchNumber}</Ltr>
                    </>
                  )}
                  {sample.batchNumber && sample.controlNumber ? " · " : ""}
                  {sample.controlNumber && (
                    <>
                      {t("register.controlPrefix")} <Ltr>{sample.controlNumber}</Ltr>
                    </>
                  )}
                </Typography>
              </Box>
            )}
          </Stack>
        </Box>

        <TextField
          label={t("voidSample.reasonLabel")}
          placeholder={t("voidSample.reasonPlaceholder")}
          multiline
          rows={3}
          fullWidth
          size="small"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(false);
          }}
          error={reasonError}
          helperText={reasonError ? t("voidSample.reasonRequired") : t("voidSample.reasonHelper")}
        />
      </FloatingDialog>

      <SignatureDialog
        open={signing}
        meaningStatement={approval.preview?.meaningText ?? ""}
        meaningStatementTranslation={approval.preview?.qaRequired ? undefined : t("voidSample.signatureMeaning")}
        meaningStatus={
          approval.loading || approval.error
            ? { loading: approval.loading, onRetry: approval.reload }
            : undefined
        }
        warning={approval.preview?.qaRequired ? t("signatureRequests:qaRequiredNotice") : undefined}
        reloadCodes={["SignatureRequest.MeaningChanged", "SignatureRequest.AlreadyWaiting"]}
        onReload={() => void handleReload()}
        blockedReason={reloadError ?? undefined}
        blockedAction={reloadError ? { label: t("signatureRequests:retry"), onClick: () => void handleReload() } : undefined}
        details={signature?.details}
        stepName={t("voidSample.title")}
        confirmLabel={approval.preview?.qaRequired ? t("signatureRequests:signAndSendToQa") : t("voidSample.signConfirm")}
        confirmColor="error"
        onCancel={() => { setSigning(false); setReloadError(null); }}
        onConfirm={handleSign}
      />
    </>
  );
}
