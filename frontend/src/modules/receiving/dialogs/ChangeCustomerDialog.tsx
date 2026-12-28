import { useCallback, useEffect, useState } from "react";
import { Alert, Button, TextField } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { publicApiService } from "../../../services/publicApiService";
import { CustomerPicker } from "../../../components/CustomerPicker";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useRows } from "../../../hooks/useRows";
import { ActionDialog } from "../../publicApi/AdminControls";
import { SentForSignatureAlert } from "../../signatureRequests/SignatureRequestNotice";
import { useSampleChangeApproval } from "../../signatureRequests/useSampleChangeApproval";
import { hasServerCode } from "../../../utils/errorMessage";
import type { RequiredSigner } from "../../../services/signatureRequestService";
import { ReceiveService } from "../services/ReceiveService";
import type { SampleRecord } from "../types/receivingTypes";

export function ChangeCustomerDialog({ sample, onClose, onSaved, onWaiting }: {
  sample: SampleRecord;
  onClose: () => void;
  onSaved: () => void;
  onWaiting: () => void;
}) {
  const { t } = useTranslation(["publicApi", "common", "signatureRequests"]);
  const original = sample.customerId ?? null;
  const [customerId, setCustomerId] = useState(original);
  const [reason, setReason] = useState("");
  const [loadedVersion, setLoadedVersion] = useState<number | undefined>(sample.version);
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const customers = useRows(publicApiService.activeCustomers);
  const approval = useSampleChangeApproval(true, sample.sampleId, "CustomerChange");

  useEffect(() => {
    setLoadedVersion(sample.version);
  }, [sample.sampleId, sample.version]);

  const handleReload = useCallback(async () => {
    approval.reload();
    const latest = await ReceiveService.getSample(sample.sampleId);
    if (!latest) throw new Error("Sample not returned");
    setLoadedVersion(latest.version);
  }, [approval, sample.sampleId]);

  async function save() {
    try {
      const outcome = await publicApiService.changeSampleCustomer(
        sample.sampleId,
        loadedVersion,
        customerId,
        reason.trim(),
        approval.preview?.qaRequired ?? null
      );
      if (outcome.kind === "waiting") {
        setWaitingRequest({
          requestId: outcome.requestId,
          requiredSigner: outcome.request.requiredSigner,
          deliveryWarning: outcome.deliveryWarning
        });
        onWaiting();
        return;
      }
      toast.success(t("saved"));
      onSaved();
    } catch (err) {
      if (hasServerCode(err, "SignatureRequest.MeaningChanged")) {
        approval.reload();
      }
      throw err;
    }
  }

  if (waitingRequest) {
    return (
      <FloatingDialog
        open
        title={t("changeCustomer")}
        onClose={onClose}
        maxWidth="sm"
        actions={
          <Button variant="contained" onClick={onClose}>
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
    <ActionDialog
      title={t("changeCustomer")}
      onClose={onClose}
      onReload={handleReload}
      reloadCodes={["SignatureRequest.AlreadyWaiting"]}
      reloadFailedMessage={t("signatureRequests:reloadFailed")}
      disabled={customerId === original || !reason.trim() || approval.loading || approval.error || !approval.preview}
      onSave={save}
    >
      {approval.error && (
        <Alert
          severity="error"
          action={<Button color="inherit" size="small" onClick={approval.reload}>{t("signatureRequests:retry")}</Button>}
        >
          {t("signatureRequests:approvalPreviewFailed")}
        </Alert>
      )}
      {approval.preview?.qaRequired && (
        <Alert severity="info">{t("signatureRequests:qaRequiredNotice")}</Alert>
      )}
      <Alert severity="info">{t("customerDecisionRule")}</Alert>
      <CustomerPicker value={customerId} existing={original} onChange={setCustomerId} options={customers} />
      <TextField
        label={t("reason")}
        required
        multiline
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
    </ActionDialog>
  );
}
