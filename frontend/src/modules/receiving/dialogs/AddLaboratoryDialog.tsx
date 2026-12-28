import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Typography,
  Box,
  Alert,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  CircularProgress,
  Stack,
  useTheme
} from "@mui/material";
import LibraryAddOutlinedIcon from "@mui/icons-material/LibraryAddOutlined";
import { SampleRecord, ReceiptLabOption } from "../types/receivingTypes";
import { CategoryBadge, categoryLabel } from "../../../components/StatusBadge";
import { ReceiveService } from "../services/ReceiveService";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { SignatureDialog, type SignatureDetails } from "../../../components/SignatureDialog";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, hasServerCode, serverMessage } from "../../../utils/errorMessage";
import { SentForSignatureAlert } from "../../signatureRequests/SignatureRequestNotice";
import { useSampleChangeApproval } from "../../signatureRequests/useSampleChangeApproval";
import type { RequiredSigner } from "../../../services/signatureRequestService";

interface Props {
  open: boolean;
  sample: SampleRecord | null;
  onClose: () => void;
  onSuccess: () => void;
  onWaiting: () => void;
}

// Signed action: adds a second laboratory's tests to a sample already
// received, without re-entering the sample's details (design 3.3). The
// choices offered are every lab the item has tests for, minus whichever
// labs already have a TestOrder on this sample.
export function AddLaboratoryDialog({ open, sample, onClose, onSuccess, onWaiting }: Props) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "common", "signatureRequests"]);
  const [options, setOptions] = useState<ReceiptLabOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<number | "">("");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [signing, setSigning] = useState(false);
  // What the signing window shows and sends, taken when it opens. Kept after it closes, so it does not
  // change while it fades.
  const [signature, setSignature] = useState<{ sampleId: number; sectionId: number; reason: string; details: SignatureDetails } | null>(null);
  const [loadedVersion, setLoadedVersion] = useState<number | undefined>(sample?.version);
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  // Why the last Reload failed. Signing stays blocked until a retry reads the record again.
  const [reloadError, setReloadError] = useState<string | null>(null);
  const approval = useSampleChangeApproval(open, sample?.sampleId, "Reopen");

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

  useEffect(() => {
    if (!open || !sample) {
      setWaitingRequest(null);
      return;
    }
    setWaitingRequest(null);
    setReason("");
    setReasonError(false);
    setSectionId("");
    setLoadError(null);

    if (!sample.itemId) {
      setOptions([]);
      return;
    }

    const abort = new AbortController();
    setLoading(true);
    const existingSectionIds = new Set(sample.assignedTests.map((assigned) => assigned.sectionId));
    ReceiveService.receiptLabs(sample.itemId, abort.signal)
      .then((labs) => {
        if (!abort.signal.aborted) setOptions(labs.filter((lab) => lab.testCount > 0 && !existingSectionIds.has(lab.sectionId)));
      })
      .catch((err) => {
        if (!abort.signal.aborted) setLoadError(getErrorMessage(err, t("addLab.loadFailed")));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [open, sample, t]);

  if (!sample) return null;

  const handleConfirm = () => {
    if (!sectionId) return;
    if (!reason.trim()) {
      setReasonError(true);
      return;
    }
    const lab = options.find((o) => o.sectionId === sectionId);
    setSignature({
      sampleId: sample.sampleId,
      sectionId: Number(sectionId),
      reason: reason.trim(),
      details: {
        facts: [
          { label: t("addLab.factReference"), value: sample.referenceNumber },
          { label: t("addLab.factSampleId"), value: `#${sample.sampleId}` },
          ...(sample.displayName ? [{ label: t("addLab.factItem"), value: sample.displayName }] : []),
          { label: t("addLab.factItemType"), value: categoryLabel(sample.category, t) },
          ...(lab ? [
            { label: t("addLab.laboratory"), value: lab.sectionName },
            { label: t("addLab.factTests"), value: String(lab.testCount) }
          ] : [])
        ],
        reason: { label: t("addLab.factReason"), value: reason.trim() },
        note: t("addLab.createsOrders")
      }
    });
    setSigning(true);
  };

  const handleSign = async (password: string) => {
    if (!signature) return;
    try {
      const outcome = await ReceiveService.addLaboratory(
        signature.sampleId,
        signature.sectionId,
        signature.reason,
        password,
        loadedVersion,
        approval.preview?.meaning
      );
      setSigning(false);
      setReason("");
      setSectionId("");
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
    setSectionId("");
    setSigning(false);
    onClose();
  };

  if (waitingRequest) {
    return (
      <FloatingDialog
        open={open}
        onClose={handleCancel}
        maxWidth="sm"
        title={t("addLab.title")}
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
                bgcolor: theme.custom.status.purple.bg,
                color: theme.custom.status.purple.text
              }}
            >
              <LibraryAddOutlinedIcon sx={{ fontSize: 22 }} />
            </Box>
            <Box component="span" sx={{ display: "block" }}>
              <Typography component="span" sx={{ display: "block", fontSize: 16, fontWeight: 700, color: "text.primary" }}>
                {t("addLab.title")}
              </Typography>
              <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
                {t("addLab.subtitle")}
              </Typography>
            </Box>
          </Box>
        }
        actions={
          <>
            <Button onClick={handleCancel} color="inherit">
              {t("addLab.cancel")}
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={!sectionId || !reason.trim() || approval.loading || approval.error || !approval.preview?.meaningText?.trim()}
              variant="contained"
              color="primary"
              startIcon={<LibraryAddOutlinedIcon />}
              sx={{ fontWeight: 700, textTransform: "none", px: 2.5 }}
            >
              {approval.preview?.qaRequired ? t("signatureRequests:signAndSendToQa") : t("addLab.confirm")}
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

        {loadError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {loadError}
          </Alert>
        )}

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
                {t("addLab.sampleReference")}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: theme.palette.primary.main }}>
                <Ltr>{sample.referenceNumber}</Ltr> (<Ltr>#{sample.sampleId}</Ltr>)
              </Typography>
            </Box>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("addLab.itemType")}
              </Typography>
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.primary" }}>
                  {sample.displayName}
                </Typography>
                <CategoryBadge category={sample.category} />
              </Box>
            </Box>
          </Stack>
        </Box>

        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
            <CircularProgress size={28} />
          </Box>
        ) : options.length === 0 ? (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t("addLab.noneAvailable")}
          </Alert>
        ) : (
          <FormControl fullWidth size="small" sx={{ mb: 2.5 }}>
            <InputLabel id="add-lab-select-label">{t("addLab.laboratory")}</InputLabel>
            <Select
              labelId="add-lab-select-label"
              label={t("addLab.laboratory")}
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value as number)}
            >
              {options.map((o) => (
                <MenuItem key={o.sectionId} value={o.sectionId}>
                  {t("addLab.testCount", { name: o.sectionName, count: o.testCount })}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        <TextField
          label={t("addLab.reasonLabel")}
          placeholder={t("addLab.reasonPlaceholder")}
          multiline
          rows={2}
          fullWidth
          size="small"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(false);
          }}
          error={reasonError}
          helperText={reasonError ? t("addLab.reasonRequired") : t("addLab.reasonHelper")}
        />
      </FloatingDialog>

      <SignatureDialog
        open={signing}
        meaningStatement={approval.preview?.meaningText ?? ""}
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
        stepName={t("addLab.title")}
        confirmLabel={approval.preview?.qaRequired ? t("signatureRequests:signAndSendToQa") : t("addLab.signConfirm")}
        onCancel={() => { setSigning(false); setReloadError(null); }}
        onConfirm={handleSign}
      />
    </>
  );
}
