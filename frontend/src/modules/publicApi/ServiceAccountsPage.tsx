import { useCallback, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField } from "@mui/material";
import { toast } from "sonner";
import { CustomerSelect } from "../../components/CustomerPicker";
import { StatusBadge } from "../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { LabPage } from "../../components/lab/LabPage";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { useRows } from "../../hooks/useRows";
import { useTranslation } from "../../i18n";
import { getSections } from "../../services/laboratorySectionService";
import { publicApiService, type Account, type AccountSettings, type AccountType } from "../../services/publicApiService";
import { ActionDialog, CursorPager, expiryZoneHelp, OneTimeSecret, Overflow, ReasonDialog, useCursor } from "./AdminControls";
import { KeysDialog } from "./KeysDialog";
import { allowedResources, ScopesEditor } from "./ScopesEditor";

const accountFields = ["name", "owner", "purpose", "contact"] as const;

function AccountForm({ account, onClose, onSaved }: {
  account?: Account; onClose: () => void; onSaved: (secret?: string) => void;
}) {
  const { t } = useTranslation("publicApi");
  const [code, setCode] = useState(account?.code ?? "");
  const [expires, setExpires] = useState("");
  const [initial] = useState<AccountSettings>(() => ({
    name: account?.name ?? "", owner: account?.owner ?? "", purpose: account?.purpose ?? "",
    contact: account?.contact ?? "", accountType: account?.accountType ?? "Internal",
    customerId: account?.customerId ?? null, requestsPerMinute: account?.requestsPerMinute ?? null, scopes: account?.scopes ?? [],
  }));
  const [settings, setSettings] = useState(initial);
  const [revision, setRevision] = useState(0);
  const sections = useRows(getSections, revision);
  const rpm = settings.requestsPerMinute;
  const disabled = sections.loading || !!sections.error || !code.trim() ||
    !settings.name.trim() || !settings.owner.trim() || !settings.purpose.trim() || !settings.contact.trim() ||
    (settings.accountType === "Customer" && !settings.customerId) ||
    (rpm !== null && (!Number.isInteger(rpm) || rpm < 1 || rpm > 6000));
  const dirty = code !== (account?.code ?? "") || expires !== "" || JSON.stringify(settings) !== JSON.stringify(initial);
  return <ActionDialog title={account ? t("editAccount", { code: account.code }) : t("createAccount")} onClose={onClose} disabled={disabled} dirty={dirty}
    onSave={async () => {
      if (account) {
        await publicApiService.updateAccount(account, settings);
        onSaved();
      } else {
        const issued = await publicApiService.createAccount(code.trim(), settings, expires ? new Date(expires).toISOString() : null);
        onSaved(issued.plainKey);
      }
    }}>
    <PartialOutageBanner sources={sections.error ? [t("section")] : []} onRetry={() => setRevision(i => i + 1)} />
    <TextField label={t("code")} required disabled={!!account} value={code} onChange={e => setCode(e.target.value.toUpperCase())}
      slotProps={{ htmlInput: { maxLength: 50, pattern: "[A-Z0-9_\\-]+" } }} />
    {accountFields.map(field => <TextField key={field}
      label={t(field)} required value={settings[field]} onChange={e => setSettings({ ...settings, [field]: e.target.value })}
      slotProps={{ htmlInput: { maxLength: field === "purpose" ? 500 : 200 } }} />)}
    <TextField select label={t("accountType")} value={settings.accountType} onChange={e => {
      const accountType = e.target.value as AccountType;
      setSettings({ ...settings, accountType, customerId: null,
        scopes: settings.scopes.filter(scope => allowedResources(accountType).includes(scope.resource)) });
    }}>
      <MenuItem value="Internal">{t("internal")}</MenuItem>
      <MenuItem value="Customer">{t("customer")}</MenuItem>
    </TextField>
    {settings.accountType === "Customer" && <CustomerSelect required value={settings.customerId} existing={account?.customerId}
      onChange={customerId => setSettings({ ...settings, customerId })} />}
    <TextField label={t("rate")} type="number" value={rpm ?? ""} onChange={e =>
      setSettings({ ...settings, requestsPerMinute: e.target.value === "" ? null : Number(e.target.value) })}
      slotProps={{ htmlInput: { min: 1, max: 6000, step: 1 } }} />
    {!account && <TextField label={t("expires")} type="datetime-local" value={expires}
      onChange={e => setExpires(e.target.value)} helperText={expiryZoneHelp(t)} slotProps={{ inputLabel: { shrink: true } }} />}
    <ScopesEditor accountType={settings.accountType} value={settings.scopes}
      onChange={scopes => setSettings({ ...settings, scopes })} sections={sections.rows}
      sectionsUnavailable={sections.loading || !!sections.error} />
  </ActionDialog>;
}

export function ServiceAccountsPage() {
  const { t } = useTranslation("publicApi");
  const page = useCursor();
  const { cursor } = page;
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<Account | "new">();
  const [keys, setKeys] = useState<Account>();
  const [revoking, setRevoking] = useState<Account>();
  const [secret, setSecret] = useState<string>();
  const refresh = () => setRevision(i => i + 1);
  const load = useCallback((signal: AbortSignal) => publicApiService.accounts(cursor, signal), [cursor]);
  const data = useRows(load, revision);

  const rowLabel = (action: string, record: string) => t("rowAction", { action, record });
  const columns: DetailColumn<Account>[] = [
    { key: "code", label: t("code"), render: account => <Overflow mono value={account.code} /> },
    { key: "name", label: t("name"), render: account => <Overflow value={account.name} /> },
    { key: "accountType", label: t("accountType"), render: account => t(account.accountType === "Customer" ? "customer" : "internal") },
    { key: "status", label: t("status"), render: account =>
      <StatusBadge status={account.isActive ? "Active" : "Revoked"} /> },
    { key: "actions", label: t("actions"), render: account => <Stack direction="row">
      <Button aria-label={rowLabel(t("keys"), account.code)} onClick={() => setKeys(account)}>{t("keys")}</Button>
      {account.isActive && <>
        <Button aria-label={rowLabel(t("edit"), account.code)} onClick={() => setForm(account)}>{t("edit")}</Button>
        <Button aria-label={rowLabel(t("revoke"), account.code)} onClick={() => setRevoking(account)}>{t("revoke")}</Button>
      </>}
    </Stack> },
  ];

  return <LabPage title={t("accounts")} actions={<Button variant="contained" onClick={() => setForm("new")}>{t("createAccount")}</Button>}>
    <Stack spacing={1}>
      <DetailTable label={t("accounts")} columns={columns} rows={data.rows} getRowId={row => row.id} loading={data.loading}
        error={data.error} onRetry={refresh} emptyTitle={t("empty")} sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />
      <CursorPager {...page} data={data} />
    </Stack>
    {form && <AccountForm account={form === "new" ? undefined : form} onClose={() => setForm(undefined)}
      onSaved={value => { setForm(undefined); setSecret(value); refresh(); toast.success(t("saved")); }} />}
    {keys && <KeysDialog account={keys} onClose={() => setKeys(undefined)} onChange={value => { if (value) setKeys(value); refresh(); }} />}
    {revoking && <ReasonDialog title={t("revokeAccount", { code: revoking.code })} onClose={() => setRevoking(undefined)} onSave={async reason => {
      await publicApiService.revokeAccount(revoking.id, reason);
      setRevoking(undefined);
      refresh();
      toast.success(t("saved"));
    }} />}
    {secret !== undefined && <OneTimeSecret label={t("key")} secret={secret} onMask={() => setSecret("")} onClose={() => setSecret(undefined)} />}
    {data.rows.length > 0 && data.rows.every(account => !account.isActive) && <Alert severity="info">{t("accountInactive")}</Alert>}
  </LabPage>;
}
