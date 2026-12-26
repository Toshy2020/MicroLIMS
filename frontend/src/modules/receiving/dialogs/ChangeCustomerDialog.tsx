import { useState } from "react";
import { Alert, Button, TextField } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { publicApiService } from "../../../services/publicApiService";
import { CustomerPicker } from "../../../components/CustomerPicker";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useRows } from "../../../hooks/useRows";
import { ActionDialog } from "../../publicApi/AdminControls";
import { SentForSignatureAlert } from "../../signatureRequests/SignatureRequestNotice";
import type { RequiredSigner } from "../../../services/signatureRequestService";
import type { SampleRecord } from "../types/receivingTypes";

export function ChangeCustomerDialog({ sample, onClose, onSaved, onWaiting }: {
  sample: SampleRecord;
  onClose: () => void;
  onSaved: () => void;
  onWaiting?: () => void;
}) {
  const { t } = useTranslation(["publicApi", "common"]);
  const original = sample.customerId ?? null;
  const [customerId, setCustomerId] = useState(original);
  const [reason, setReason] = useState("");
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const customers = useRows(publicApiService.activeCustomers);

  async function save() {
    const outcome = await publicApiService.changeSampleCustomer(sample.sampleId, sample.version, customerId, reason.trim());
    if (outcome.kind === "waiting") {
      setWaitingRequest({
        requestId: outcome.requestId,
        requiredSigner: outcome.request.requiredSigner,
        deliveryWarning: outcome.deliveryWarning
      });
      onWaiting?.();
      return;
    }
    toast.success(t("saved"));
    onSaved();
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
      disabled={customerId === original || !reason.trim()}
      onSave={save}
    >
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
