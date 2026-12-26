import { useCallback, useState } from "react";
import { Button, Stack, TextField } from "@mui/material";
import axios from "axios";
import { toast } from "sonner";
import { StatusBadge } from "../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { LabPage } from "../../components/lab/LabPage";
import { useRows } from "../../hooks/useRows";
import { useTranslation } from "../../i18n";
import { publicApiService, type Customer } from "../../services/publicApiService";
import { ActionDialog, CursorPager, Overflow, useCursor } from "../publicApi/AdminControls";

function ReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation("publicApi");
  return <TextField required multiline label={t("reason")} value={value} onChange={e => onChange(e.target.value)}
    slotProps={{ htmlInput: { maxLength: 1000 } }} />;
}

// A save refused because someone else saved first keeps the dialog as typed and
// reloads the list behind it, so that opening the customer again takes the current version.
async function reloadOnConflict(save: () => Promise<unknown>, reload: () => void) {
  try {
    await save();
  } catch (failure) {
    if (axios.isAxiosError(failure) && failure.response?.status === 409) reload();
    throw failure;
  }
}

function CustomerForm({ customer, onClose, onSaved, onConflict }: {
  customer?: Customer; onClose: () => void; onSaved: () => void; onConflict: () => void;
}) {
  const { t } = useTranslation("publicApi");
  const [code, setCode] = useState(customer?.code ?? "");
  const [name, setName] = useState(customer?.name ?? "");
  const [reason, setReason] = useState("");
  const dirty = code !== (customer?.code ?? "") || name !== (customer?.name ?? "") || reason !== "";
  return <ActionDialog title={customer ? t("editCustomer", { code: customer.code }) : t("createCustomer")} onClose={onClose} dirty={dirty}
    disabled={!code.trim() || !name.trim() || (!!customer && !reason.trim())} onSave={async () => {
      const settings = { code: code.trim().toUpperCase(), name: name.trim(), isActive: customer?.isActive ?? true };
      if (customer) await reloadOnConflict(() => publicApiService.updateCustomer(customer, settings, reason.trim()), onConflict);
      else await publicApiService.createCustomer(settings);
      onSaved();
    }}>
    <TextField required label={t("code")} value={code} onChange={e => setCode(e.target.value.toUpperCase())}
      slotProps={{ htmlInput: { maxLength: 50, pattern: "[A-Z0-9_\\-]+" } }} />
    <TextField required label={t("name")} value={name} onChange={e => setName(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 200 } }} />
    {customer && <ReasonField value={reason} onChange={setReason} />}
  </ActionDialog>;
}

// Deactivation and reactivation: the customer as listed, with only the active flag turned over.
function CustomerStatusDialog({ customer, onClose, onSaved, onConflict }: {
  customer: Customer; onClose: () => void; onSaved: () => void; onConflict: () => void;
}) {
  const { t } = useTranslation("publicApi");
  const [reason, setReason] = useState("");
  const deactivating = customer.isActive;
  return <ActionDialog title={t(deactivating ? "deactivateCustomer" : "reactivateCustomer", { code: customer.code })}
    action={t(deactivating ? "deactivate" : "reactivate")} destructive={deactivating} dirty={reason !== ""}
    disabled={!reason.trim()} onClose={onClose} onSave={async () => {
      const settings = { code: customer.code, name: customer.name, isActive: !customer.isActive };
      await reloadOnConflict(() => publicApiService.updateCustomer(customer, settings, reason.trim()), onConflict);
      onSaved();
    }}>
    {t(deactivating ? "deactivatePrompt" : "reactivatePrompt", { name: customer.name })}
    <ReasonField value={reason} onChange={setReason} />
  </ActionDialog>;
}

export function CustomersPage() {
  const { t } = useTranslation("publicApi");
  const page = useCursor();
  const { cursor } = page;
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<Customer | "new">();
  const [statusChange, setStatusChange] = useState<Customer>();
  const load = useCallback((signal: AbortSignal) => publicApiService.customers(cursor, signal), [cursor]);
  const data = useRows(load, revision);
  const refresh = () => setRevision(i => i + 1);
  const saved = () => {
    setForm(undefined);
    setStatusChange(undefined);
    refresh();
    toast.success(t("saved"));
  };

  const rowLabel = (action: string, record: string) => t("rowAction", { action, record });
  const columns: DetailColumn<Customer>[] = [
    { key: "code", label: t("code"), render: customer => <Overflow mono value={customer.code} /> },
    { key: "name", label: t("name"), render: customer => <Overflow value={customer.name} /> },
    { key: "status", label: t("status"), render: customer =>
      <StatusBadge status={customer.isActive ? "Active" : "Inactive"} /> },
    { key: "actions", label: t("actions"), render: customer => <Stack direction="row">
      <Button aria-label={rowLabel(t("edit"), customer.code)} onClick={() => setForm(customer)}>{t("edit")}</Button>
      <Button aria-label={rowLabel(t(customer.isActive ? "deactivate" : "reactivate"), customer.code)}
        onClick={() => setStatusChange(customer)}>{t(customer.isActive ? "deactivate" : "reactivate")}</Button>
    </Stack> },
  ];

  return <LabPage title={t("customers")} actions={<Button variant="contained" onClick={() => setForm("new")}>{t("createCustomer")}</Button>}>
    <Stack spacing={1}>
      <DetailTable label={t("customers")} columns={columns} rows={data.rows} getRowId={row => row.id} loading={data.loading}
        error={data.error} onRetry={refresh} emptyTitle={t("empty")} sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />
      <CursorPager {...page} data={data} />
    </Stack>
    {form && <CustomerForm customer={form === "new" ? undefined : form} onClose={() => setForm(undefined)}
      onSaved={saved} onConflict={refresh} />}
    {statusChange && <CustomerStatusDialog customer={statusChange} onClose={() => setStatusChange(undefined)}
      onSaved={saved} onConflict={refresh} />}
  </LabPage>;
}
