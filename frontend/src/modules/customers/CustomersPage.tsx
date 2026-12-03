import { useCallback, useState } from "react";
import { Button, Stack, TableCell, TextField } from "@mui/material";
import { toast } from "sonner";
import { LabPage } from "../../components/lab/LabPage";
import { useTranslation } from "../../i18n";
import { publicApiService, type Customer } from "../../services/publicApiService";
import { ActionDialog, Overflow, Register, Status, useCursor, useRows } from "../publicApi/AdminControls";

function CustomerForm({ customer, onClose, onSaved }: { customer?: Customer; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("publicApi");
  const [code, setCode] = useState(customer?.code ?? "");
  const [name, setName] = useState(customer?.name ?? "");
  return <ActionDialog title={t(customer ? "editCustomer" : "createCustomer")} onClose={onClose}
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

  return <LabPage title={t("customers")} actions={<Button variant="contained" onClick={() => setForm("new")}>{t("createCustomer")}</Button>}>
    <Register {...page} data={data} onRetry={refresh} columns={["code", "name", "status", "actions"].map(key => t(key))}
      cells={customer => <>
        <TableCell><Overflow mono value={customer.code} /></TableCell>
        <TableCell><Overflow value={customer.name} /></TableCell>
        <TableCell><Status label={t(customer.isActive ? "active" : "inactive")} tone={customer.isActive ? "notDetected" : "info"} /></TableCell>
        <TableCell><Stack direction="row">
          <Button onClick={() => setForm(customer)}>{t("edit")}</Button>
          {customer.isActive && <Button onClick={() => setDeactivate(customer)}>{t("deactivate")}</Button>}
        </Stack></TableCell>
      </>} />
    {form && <CustomerForm customer={form === "new" ? undefined : form} onClose={() => setForm(undefined)} onSaved={saved} />}
    {deactivate && <ActionDialog title={t("deactivateCustomer")} action={t("deactivate")} destructive onClose={() => setDeactivate(undefined)}
      onSave={async () => {
        await publicApiService.updateCustomer(deactivate.id, { code: deactivate.code, name: deactivate.name, isActive: false });
        saved();
      }}>{t("deactivatePrompt", { name: deactivate.name })}</ActionDialog>}
  </LabPage>;
}
