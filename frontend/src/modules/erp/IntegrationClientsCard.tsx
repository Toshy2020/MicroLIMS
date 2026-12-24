import { useEffect, useState, type FormEvent } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type IntegrationClient } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

type Action =
  | { kind: "create" }
  | { kind: "rotate" | "revoke"; client: IntegrationClient; keyId?: number; keyPrefix?: string };

export function IntegrationClientsCard() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [clients, setClients] = useState<IntegrationClient[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [action, setAction] = useState<Action>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = () => setRevision(value => value + 1);
  const open = (next: Action) => { setError(""); setAction(next); };

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    erpService.clients(abort.signal).then(rows => {
      if (!abort.signal.aborted) setClients(rows.filter(row => row.kind === "Erp"));
    }).catch(failure => {
      if (abort.signal.aborted) return;
      const message = getErrorMessage(failure, t("erp.loadFailed"));
      setLoadError(message);
      toast.error(message);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [revision, t]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    const form = new FormData(event.currentTarget);
    const value = (field: string) => String(form.get(field) ?? "").trim();
    setBusy(true);
    setError("");
    try {
      if (action.kind === "create") setKey((await erpService.createClient(value("code"), value("name"))).plainKey);
      else if (action.kind === "rotate") setKey((await erpService.rotateKey(action.client.id)).plainKey);
      else if (action.keyId !== undefined) await erpService.revokeKey(action.client.id, action.keyId, value("reason"));
      else await erpService.revokeClient(action.client.id, value("reason"));
      setAction(undefined);
      refresh();
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(key);
      setKey("");
    } catch (failure) {
      toast.error(getErrorMessage(failure, t("erp.copyFailed")));
    }
  }

  const actionTitle = action
    ? action.kind === "revoke" && action.keyPrefix
      ? t("erp.revokeKey", { prefix: action.keyPrefix })
      : t(`erp.${action.kind}`)
    : "";

  return <Stack component="section" aria-labelledby="erp-clients" spacing={2}>
    <Stack direction="row" sx={{ justifyContent: "space-between" }}>
      <Typography variant="h6" component="h2" id="erp-clients">{t("erp.clients")}</Typography>
      <Button onClick={() => open({ kind: "create" })}>{t("erp.create")}</Button>
    </Stack>
    {loadError && <Alert severity="error" action={<Button onClick={refresh}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    <RegisterTable rows={clients} loading={loading} getRowId={row => row.id} empty={{ title: t("erp.noClients") }}
      columns={[
        { key: "code", label: t("erp.code"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.code}</Box> },
        { key: "name", label: t("erp.name") },
        { key: "isActive", label: t("erp.status"), render: row =>
          <StatusBadge status={row.isActive ? "Active" : "Inactive"} label={t(row.isActive ? "erp.active" : "erp.inactive")} /> },
        { key: "keys", label: t("erp.keyPrefixes"), render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>
            {row.keys.filter(item => !item.revokedAtUtc).map(item => item.keyPrefix).join(", ")}
          </Box> },
      ]}
      rowActions={row => row.isActive ? [
        { label: t("erp.rotate"), onClick: () => open({ kind: "rotate", client: row }) },
        { label: t("erp.revoke"), onClick: () => open({ kind: "revoke", client: row }), danger: true },
        ...row.keys.filter(item => !item.revokedAtUtc).map(item => ({
          label: t("erp.revokeKey", { prefix: item.keyPrefix }),
          onClick: () => open({ kind: "revoke", client: row, keyId: item.id, keyPrefix: item.keyPrefix }),
          danger: true,
        })),
      ] : []} />
    {action && <FloatingDialog open busy={busy} title={actionTitle} onClose={() => { if (!busy) setAction(undefined); }} actions={<>
      <Button autoFocus disabled={busy} onClick={() => setAction(undefined)}>{common("actions.cancel")}</Button>
      <Button loading={busy} form="erp-client-action" type="submit" variant="contained" color={action.kind === "revoke" ? "error" : "primary"}>
        {actionTitle}
      </Button>
    </>}>
      <Stack spacing={2} component="form" id="erp-client-action" onSubmit={submit}>
        {error && <Alert severity="error">{error}</Alert>}
        {action.kind === "create" ? <>
          <TextField required name="code" label={t("erp.code")} />
          <TextField required name="name" label={t("erp.name")} />
        </> : <>
          <Typography>{action.client.name}</Typography>
          {action.kind === "rotate" ? <Alert severity="warning">{t("erp.rotateWarning")}</Alert> :
            <TextField required name="reason" label={t("erp.reason")} multiline />}
        </>}
      </Stack>
    </FloatingDialog>}
    {key && <FloatingDialog open title={t("erp.keyTitle")} onClose={() => setKey("")} actions={<>
      <Button onClick={() => setKey("")}>{common("actions.close")}</Button>
      <Button variant="contained" onClick={() => void copy()}>{t("erp.copyKey")}</Button>
    </>}>
      <Alert severity="warning">{t("erp.keyOnce")}</Alert>
      <Typography component="code" dir="ltr" sx={{ fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>{key}</Typography>
    </FloatingDialog>}
  </Stack>;
}
