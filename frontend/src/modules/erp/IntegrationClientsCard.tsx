import { useEffect, useState, type FormEvent } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { DraftGuard } from "../../components/DraftGuard";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type IntegrationClient, type IntegrationClientKey } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";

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
  const [dirty, setDirty] = useState(false);
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const guard = useDiscardGuard(dirty, () => setAction(undefined));
  const refresh = () => setRevision(value => value + 1);
  const open = (next: Action) => { setError(""); setDirty(false); setAction(next); };
  const showKey = (plainKey: string) => { setCopied(false); setCopyError(false); setKey(plainKey); };
  const closeKey = () => { setAsking(false); setKey(""); };
  // The key cannot be shown again, so closing before it is copied asks first.
  const requestCloseKey = () => { if (copied) closeKey(); else setAsking(true); };

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    erpService.clients(abort.signal).then(rows => {
      if (!abort.signal.aborted) setClients(rows.filter(row => row.kind === "Erp"));
    }).catch(failure => {
      if (!abort.signal.aborted) setLoadError(getErrorMessage(failure, t("erp.loadFailed")));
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
      if (action.kind === "create") showKey((await erpService.createClient(value("code"), value("name"))).plainKey);
      else if (action.kind === "rotate") showKey((await erpService.rotateKey(action.client.id)).plainKey);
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
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }

  const keyTimes = (item: IntegrationClientKey) => [
    item.expiresAtUtc && t("erp.keyExpires", { time: formatUtcDateTime(item.expiresAtUtc) }),
    item.validUntilUtc && t("erp.keyValidUntil", { time: formatUtcDateTime(item.validUntilUtc) }),
  ].filter(Boolean).join(" · ");
  const actionTitle = action
    ? action.kind === "revoke" && action.keyPrefix
      ? t("erp.revokeKey", { prefix: action.keyPrefix })
      : t(`erp.${action.kind}`)
    : "";
  const closeAction = () => { if (!busy) guard.requestClose(); };
  // Until the answer arrives the new key exists only in it.
  const issuing = busy && (action?.kind === "create" || action?.kind === "rotate");

  return <Stack component="section" aria-labelledby="erp-clients" spacing={2}>
    <Stack direction="row" sx={{ justifyContent: "space-between" }}>
      <Typography variant="h6" component="h2" id="erp-clients">{t("erp.clients")}</Typography>
      <Button onClick={() => open({ kind: "create" })}>{t("erp.create")}</Button>
    </Stack>
    {loadError && <Alert severity="error" action={<Button onClick={refresh}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    <RegisterTable rows={clients} loading={loading && clients.length === 0} getRowId={row => row.id} empty={{ title: t("erp.noClients") }}
      label={t("erp.clients")}
      columns={[
        { key: "code", label: t("erp.code"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.code}</Box> },
        { key: "name", label: t("erp.name") },
        { key: "isActive", label: t("erp.status"), render: row =>
          <StatusBadge status={row.isActive ? "Active" : "Inactive"} label={t(row.isActive ? "erp.active" : "erp.inactive")} /> },
        { key: "keys", label: t("erp.keyPrefixes"), render: row => row.keys.filter(item => !item.revokedAtUtc).map(item =>
          <Box key={item.id}>
            <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{item.keyPrefix}</Box>
            {keyTimes(item) && <Typography variant="caption" component="div" sx={{ color: "text.secondary" }}>{keyTimes(item)}</Typography>}
          </Box>) },
        { key: "lastSeenAtUtc", label: t("erp.lastSeen"), render: row =>
          row.lastSeenAtUtc ? formatUtcDateTime(row.lastSeenAtUtc) : t("erp.neverSeen") },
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
    {action && <FloatingDialog open busy={busy} title={actionTitle} onClose={closeAction} actions={<>
      <Button autoFocus disabled={busy} onClick={closeAction}>{common("actions.cancel")}</Button>
      <Button loading={busy} form="erp-client-action" type="submit" variant="contained" color={action.kind === "revoke" ? "error" : "primary"}>
        {actionTitle}
      </Button>
    </>}>
      <Stack spacing={2} component="form" id="erp-client-action" onSubmit={submit} onChange={() => setDirty(true)}>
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
    {guard.confirmation}
    {key && <FloatingDialog open title={t("erp.keyTitle")} onClose={requestCloseKey} actions={<>
      <Button onClick={requestCloseKey}>{common("actions.close")}</Button>
      <Button variant="contained" onClick={() => void copy()}>{t("erp.copyKey")}</Button>
    </>}>
      <Stack spacing={2}>
        <Alert severity="warning">{t("erp.keyOnce")}</Alert>
        <Typography component="code" dir="ltr" sx={{ fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>{key}</Typography>
        {copyError && <Alert severity="error">{t("erp.copyFailed")}</Alert>}
        <Box role="status">{copied && <Alert severity="success" role="presentation">{t("erp.copied")}</Alert>}</Box>
      </Stack>
    </FloatingDialog>}
    {/* Back, another page, refresh or closing the tab would lose it too. */}
    <DraftGuard dirty={issuing || (!!key && !copied)} title={t(issuing ? "erp.keyPendingTitle" : "erp.keyCloseTitle")}
      message={t(issuing ? "erp.keyPendingMessage" : "erp.keyCloseMessage")}
      confirmText={t(issuing ? "erp.keyPendingConfirm" : "erp.keyCloseConfirm")} />
    <ConfirmationDialog open={asking} destructive title={t("erp.keyCloseTitle")} message={t("erp.keyCloseMessage")}
      confirmText={t("erp.keyCloseConfirm")} onCancel={() => setAsking(false)} onConfirm={closeKey} />
  </Stack>;
}
