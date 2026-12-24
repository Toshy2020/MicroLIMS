import { useState } from "react";
import { Alert, TextField } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { publicApiService } from "../../../services/publicApiService";
import type { QaApproval } from "../../../services/erpService";
import { QaApprovalDialog, isQaApprovalRequired } from "../../erp/QaApprovalDialog";
import { CustomerSelect } from "../../../components/CustomerPicker";
import { ActionDialog } from "../../publicApi/AdminControls";
import type { SampleRecord } from "../types/receivingTypes";

export function ChangeCustomerDialog({ sample, onClose, onSaved }: {
  sample: SampleRecord; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation(["publicApi", "admin"]);
  const original = sample.customerId ?? null;
  const [customerId, setCustomerId] = useState(original);
  const [reason, setReason] = useState("");
  const [needsQa, setNeedsQa] = useState(false);

  async function save(qa?: QaApproval) {
    await publicApiService.changeSampleCustomer(sample.sampleId, sample.version, customerId, reason.trim(), qa);
    toast.success(t("saved"));
    onSaved();
  }

  if (needsQa) return <QaApprovalDialog title={t("admin:erp.approvalTitle")} meaning={t("admin:erp.correctionMeaning")}
    onCancel={() => setNeedsQa(false)} onConfirm={save} />;
  return <ActionDialog title={t("changeCustomer")} onClose={onClose}
    disabled={customerId === original || !reason.trim()} onSave={async () => {
      try {
        await save();
      } catch (failure) {
        if (!isQaApprovalRequired(failure)) throw failure;
        setNeedsQa(true);
      }
    }}>
    <Alert severity="info">{t("customerDecisionRule")}</Alert>
    <CustomerSelect value={customerId} existing={original} onChange={setCustomerId} />
    <TextField label={t("reason")} required multiline value={reason} onChange={e => setReason(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 1000 } }} />
  </ActionDialog>;
}
