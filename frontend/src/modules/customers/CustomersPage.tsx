import { useCallback, useState } from "react";
import { Button, Stack, TextField } from "@mui/material";
import { toast } from "sonner";
import { ToneBadge } from "../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { LabPage } from "../../components/lab/LabPage";
import { useRows } from "../../hooks/useRows";
import { useTranslation } from "../../i18n";
import { publicApiService, type Customer } from "../../services/publicApiService";
import { ActionDialog, CursorPager, Overflow, useCursor } from "../publicApi/AdminControls";

function CustomerForm({ customer, onClose, onSaved }: { customer?: Customer; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("publicApi");
  const [code, setCode] = useState(customer?.code ?? "");
  const [name, setName] = useState(customer?.name ?? "");
  const dirty = code !== (customer?.code ?? "") || name !== (customer?.name ?? "");
  return <ActionDialog title={t(customer ? "editCustomer" : "createCustomer")} onClose={onClose} dirty={dirty}
    disabled={!code.trim() || !name.trim()} onSave={async () => {
      const settings = { code: code.trim().toUpperCase(), name: name.trim(), isActive: customer?.isActive ?? true };
      if (customer) await publicApiService.updateCustomer(customer.id, settings);
      else await publicApiService.createCustomer(settings);
      onSaved();
    }}>
    <TextField required label={t("code")} value={code} onChange={e => setCode(e.target.value.toUpperCase())}
      slotProps={{ htmlInput: { maxLength: 50, pattern: "[A-Z0-9_\\-]+" } }} />
    <TextField required label={t("name")} value={name} onChange={e => setName(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 200 } }} />
  </ActionDialog>;
}

export function CustomersPage() {
  const { t } = useTranslation("publicApi");
  const page = useCursor();
  const { cursor } = page;
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<Customer | "new">();
  const [deactivate, setDeactivate] = useState<Customer>();
  const load = useCallback((signal: AbortSignal) => publicApiService.customers(cursor, signal), [cursor]);
  const data = useRows(load, revision);
  const refresh = () => setRevision(i => i + 1);
  const saved = () => {
    setForm(undefined);
    setDeactivate(undefined);
    refresh();
    toast.success(t("saved"));
  };

  const rowLabel = (action: string, record: string) => t("rowAction", { action, record });
  const columns: DetailColumn<Customer>[] = [
    { key: "code", label: t("code"), render: customer => <Overflow mono value={customer.code} /> },
    { key: "name", label: t("name"), render: customer => <Overflow value={customer.name} /> },
    { key: "status", label: t("status"), render: customer =>
      <ToneBadge label={t(customer.isActive ? "active" : "inactive")} tone={customer.isActive ? "notDetected" : "info"} /> },
    { key: "actions", label: t("actions"), render: customer => <Stack direction="row">
      <Button aria-label={rowLabel(t("edit"), customer.code)} onClick={() => setForm(customer)}>{t("edit")}</Button>
      {customer.isActive && <Button aria-label={rowLabel(t("deactivate"), customer.code)}
        onClick={() => setDeactivate(customer)}>{t("deactivate")}</Button>}
    </Stack> },
  ];

  return <LabPage title={t("customers")} actions={<Button variant="contained" onClick={() => setForm("new")}>{t("createCustomer")}</Button>}>
    <Stack spacing={1}>
      <DetailTable label={t("customers")} columns={columns} rows={data.rows} getRowId={row => row.id} loading={data.loading}
        error={data.error} onRetry={refresh} emptyTitle={t("empty")} sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />
      <CursorPager {...page} data={data} />
    </Stack>
    {form && <CustomerForm customer={form === "new" ? undefined : form} onClose={() => setForm(undefined)} onSaved={saved} />}
    {deactivate && <ActionDialog title={t("deactivateCustomer")} action={t("deactivate")} destructive onClose={() => setDeactivate(undefined)}
      onSave={async () => {
        await publicApiService.updateCustomer(deactivate.id, { code: deactivate.code, name: deactivate.name, isActive: false });
        saved();
      }}>{t("deactivatePrompt", { name: deactivate.name })}</ActionDialog>}
  </LabPage>;
}
