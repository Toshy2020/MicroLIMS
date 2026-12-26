import { useEffect, useState } from "react";
import { Alert, TextField } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { publicApiService } from "../../../services/publicApiService";
import type { QaApproval } from "../../../services/erpService";
import { QaApprovalDialog, isQaApprovalRequired } from "../../erp/QaApprovalDialog";
import { useQaMeaning } from "../../erp/useQaMeaning";
import { CustomerPicker } from "../../../components/CustomerPicker";
import { Ltr } from "../../../components/Ltr";
import { useRows } from "../../../hooks/useRows";
import { ActionDialog } from "../../publicApi/AdminControls";
import { ReceiveService } from "../services/ReceiveService";
import type { SampleRecord } from "../types/receivingTypes";

export function ChangeCustomerDialog({ sample, onClose, onSaved }: {
  sample: SampleRecord; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation(["publicApi", "admin"]);
  const original = sample.customerId ?? null;
  const [customerId, setCustomerId] = useState(original);
  const [reason, setReason] = useState("");
  const [needsQa, setNeedsQa] = useState(false);
  const customers = useRows(publicApiService.activeCustomers);
  const qaMeaning = useQaMeaning("ErpCorrectionApproved", needsQa);
  // The picker list holds active customers only: a retired current one is named by the sample itself.
  const [recorded, setRecorded] = useState<{ attempt: number; name?: string }>();
  const [attempt, setAttempt] = useState(0);
  const unlisted = needsQa && original !== null && !customers.loading && !customers.rows.some(row => row.id === original);
  useEffect(() => {
    if (!unlisted) return;
    let current = true;
    ReceiveService.getSample(sample.sampleId).then(record => {
      if (current) setRecorded({ attempt, name: record?.customerName ? `${record.customerCode} · ${record.customerName}` : undefined });
    }).catch(() => {
      if (current) setRecorded({ attempt });
    });
    return () => { current = false; };
  }, [unlisted, sample.sampleId, attempt]);
  const answer = recorded?.attempt === attempt ? recorded : undefined;
  // QA does not sign until the customer being replaced is named.
  const waiting = !unlisted || answer?.name ? undefined : answer
    ? { message: t("admin:erp.customerFailed"), onRetry: () => setAttempt(value => value + 1) }
    : { message: t("admin:erp.customerLoading") };
  const customerName = (id: number | null) => {
    if (id === null) return t("admin:erp.noCustomer");
    const found = customers.rows.find(row => row.id === id);
    if (found) return `${found.code} · ${found.name}`;
    return (id === original ? answer?.name : undefined) ?? "—";
  };

  async function save(qa?: QaApproval) {
    await publicApiService.changeSampleCustomer(sample.sampleId, sample.version, customerId, reason.trim(), qa);
    toast.success(t("saved"));
    onSaved();
  }

  if (needsQa) return <QaApprovalDialog title={t("admin:erp.approvalTitle")} {...qaMeaning} waiting={waiting}
    facts={[
      { label: t("admin:erp.sampleReference"), value: <Ltr>{sample.referenceNumber}</Ltr> },
      { label: t("admin:erp.changeRequested"), value: t("admin:erp.customerChange", { from: customerName(original), to: customerName(customerId) }) },
      { label: t("admin:erp.requestedReason"), value: reason.trim() },
    ]}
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
    <CustomerPicker value={customerId} existing={original} onChange={setCustomerId} options={customers} />
    <TextField label={t("reason")} required multiline value={reason} onChange={e => setReason(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 1000 } }} />
  </ActionDialog>;
}
