import { useCallback, useState } from "react";
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TableCell, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import { SectionTitle } from "../../components/SectionTitle";
import { LabPage } from "../../components/lab/LabPage";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { useTranslation } from "../../i18n";
import { publicApiService, webhookEvents, type Delivery, type WebhookSettings, type WebhookSubscription } from "../../services/publicApiService";
import { ActionDialog, OneTimeSecret, Overflow, Register, Status, useCursor, useRows } from "./AdminControls";

function isHttps(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function WebhookForm({ subscription, accountId, onClose, onSaved }: {
  subscription?: WebhookSubscription; accountId: number; onClose: () => void; onSaved: (secret?: string) => void;
}) {
  const { t } = useTranslation("publicApi");
  const [settings, setSettings] = useState<WebhookSettings>(subscription
    ? { url: subscription.url, events: subscription.events, isActive: subscription.isActive }
    : { url: "", events: [], isActive: true });
  const valid = isHttps(settings.url);
  return <ActionDialog title={t(subscription ? "editWebhook" : "createWebhook")} onClose={onClose}
    disabled={!valid || !settings.events.length} onSave={async () => {
      if (subscription) {
        await publicApiService.updateSubscription(subscription.id, settings);
        onSaved();
      } else {
        const created = await publicApiService.createSubscription(accountId, settings);
        onSaved(created.secret);
      }
    }}>
    <TextField label={t("url")} type="url" required value={settings.url} error={!!settings.url && !valid}
      helperText={!valid ? t("httpsRequired") : undefined} onChange={e => setSettings({ ...settings, url: e.target.value })}
      slotProps={{ htmlInput: { maxLength: 2048 } }} />
    <Stack component="fieldset" sx={{ border: 1, borderColor: "divider" }}>
      <legend>{t("events")}</legend>
      {webhookEvents.map((event, index) => <FormControlLabel key={event}
        label={t(`webhookEvents.${index}`)} control={<Checkbox checked={settings.events.includes(event)} onChange={(_, checked) =>
          setSettings({ ...settings, events: checked ? [...settings.events, event] : settings.events.filter(value => value !== event) })} />} />)}
    </Stack>
    {subscription && <FormControlLabel label={t("active")} control={<Checkbox checked={settings.isActive}
      onChange={(_, isActive) => setSettings({ ...settings, isActive })} />} />}
  </ActionDialog>;
}

const noSubscriptions: WebhookSubscription[] = [];

export function WebhooksPage() {
  const { t } = useTranslation("publicApi");
  const accountsPage = useCursor();
  const subscriptionsPage = useCursor();
  const deliveriesPage = useCursor();
  const { cursor: accountCursor } = accountsPage;
  const { cursor: subscriptionCursor } = subscriptionsPage;
  const { cursor: deliveryCursor } = deliveriesPage;
  const [revision, setRevision] = useState(0);
  const [accountRevision, setAccountRevision] = useState(0);
  const [accountId, setAccountId] = useState<number>();
  const [form, setForm] = useState<WebhookSubscription | "new">();
  const [confirm, setConfirm] = useState<{ kind: "resume" | "resend"; id: number }>();
  const [secret, setSecret] = useState<string>();
  const loadAccounts = useCallback((signal: AbortSignal) => publicApiService.accounts(accountCursor, signal), [accountCursor]);
  const loadSubscriptions = useCallback((signal: AbortSignal) => accountId
    ? publicApiService.subscriptions(accountId, subscriptionCursor, signal) : Promise.resolve(noSubscriptions),
  [accountId, subscriptionCursor]);
  const loadDeliveries = useCallback((signal: AbortSignal) => publicApiService.deliveries(deliveryCursor, signal), [deliveryCursor]);
  const accounts = useRows(loadAccounts, accountRevision);
  const subscriptions = useRows(loadSubscriptions, revision);
  const deliveries = useRows(loadDeliveries, revision);
  const account = accounts.rows.find(row => row.id === accountId);
  const refresh = () => setRevision(i => i + 1);
  const outage = [
    accounts.error && t("accounts"), subscriptions.error && t("subscriptions"), deliveries.error && t("deliveries"),
  ].filter((source): source is string => !!source);

  function selectAccount(id?: number) {
    setAccountId(id);
    subscriptionsPage.reset();
  }

  return <LabPage title={t("webhooks")}>
    <PartialOutageBanner sources={outage} onRetry={() => { setAccountRevision(i => i + 1); refresh(); }} />
    <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
      <TextField select label={t("account")} value={account?.id ?? ""} disabled={accounts.loading || !!accounts.error}
        helperText={accounts.error ?? (accounts.loading ? t("loading") : undefined)} sx={{ minWidth: 220 }}
        onChange={e => selectAccount(e.target.value ? Number(e.target.value) : undefined)}>
        <MenuItem value="">{t("none")}</MenuItem>
        {accounts.rows.map(row => <MenuItem key={row.id} value={row.id}>{row.code} · {row.name}</MenuItem>)}
      </TextField>
      {(accountCursor > 0 || accounts.rows.length >= 25) && <>
        <Button disabled={!accountCursor || accounts.loading} onClick={() => { selectAccount(); accountsPage.onBack(); }}>{t("previousAccounts")}</Button>
        <Button disabled={accounts.rows.length < 25} onClick={() => {
          selectAccount(); accountsPage.onNext(accounts.rows[accounts.rows.length - 1].id);
        }}>{t("nextAccounts")}</Button>
      </>}
      <Button variant="contained" disabled={!account?.isActive} onClick={() => setForm("new")}>{t("createWebhook")}</Button>
    </Stack>
    {!account && <Alert severity="info">{t("selectAccount")}</Alert>}
    {account && !account.isActive && <Alert severity="info">{t("accountInactive")}</Alert>}
    {account && <>
      <SectionTitle>{t("subscriptions")}</SectionTitle>
      <Register {...subscriptionsPage} data={subscriptions} onRetry={refresh}
        columns={["url", "events", "status", "actions"].map(key => t(key))}
        cells={row => <>
          <TableCell><Overflow value={row.url} /></TableCell>
          <TableCell><Overflow value={row.events.map(event => t(`webhookEvents.${webhookEvents.indexOf(event)}`, { defaultValue: event })).join(", ")} /></TableCell>
          <TableCell>
            <Status label={t(!row.isActive ? "inactive" : row.pausedAtUtc ? "paused" : "active")}
              tone={!row.isActive ? "info" : row.pausedAtUtc ? "action" : "notDetected"} />
            {row.pausedAtUtc && <Typography variant="body2">{t("pauseReason", { time: row.pausedAtUtc })}</Typography>}
            {row.consecutiveFailuresSinceUtc && <Typography variant="body2">
              {t("failuresSince", { time: row.consecutiveFailuresSinceUtc })}
            </Typography>}
          </TableCell>
          <TableCell><Stack direction="row">
            <Button onClick={() => setForm(row)}>{t("edit")}</Button>
            {row.pausedAtUtc && row.isActive && <Button onClick={() => setConfirm({ kind: "resume", id: row.id })}>{t("resume")}</Button>}
          </Stack></TableCell>
        </>} />
    </>}
    <SectionTitle>{t("deliveries")}</SectionTitle>
    <Register {...deliveriesPage} data={deliveries} onRetry={refresh}
      columns={["deliveryId", "event", "status", "attempts", "timeUtc", "deliveredAt", "lastError", "actions"].map(key => t(key))}
      cells={(row: Delivery) => <>
        <TableCell><Overflow mono value={row.deliveryId} /></TableCell>
        <TableCell>{t(`webhookEvents.${webhookEvents.indexOf(row.event)}`, { defaultValue: row.event })}</TableCell>
        <TableCell><Status label={t(`deliveryStatus.${row.status}`)} tone={row.status === "Delivered" ? "notDetected" : row.status === "Failed" ? "action" : "pending"} /></TableCell>
        <TableCell>{row.attempts}</TableCell><TableCell>{row.createdAtUtc}</TableCell><TableCell>{row.deliveredAtUtc}</TableCell>
        <TableCell><Overflow value={row.lastError ?? ""} /></TableCell>
        <TableCell>{row.status === "Delivered" || row.status === "Failed"
          ? <Button onClick={() => setConfirm({ kind: "resend", id: row.id })}>{t("resend")}</Button>
          : <Typography variant="body2">{t("resendUnavailable")}</Typography>}</TableCell>
      </>} />
    {form && account && <WebhookForm subscription={form === "new" ? undefined : form} accountId={account.id}
      onClose={() => setForm(undefined)} onSaved={value => {
        setForm(undefined); setSecret(value); refresh(); toast.success(t("saved"));
      }} />}
    {secret !== undefined && <OneTimeSecret label={t("webhookSecret")} secret={secret} onMask={() => setSecret("")} onClose={() => setSecret(undefined)} />}
    {confirm && <ActionDialog title={t(confirm.kind === "resume" ? "resumeTitle" : "resendTitle")} action={t(confirm.kind)}
      onClose={() => setConfirm(undefined)} onSave={async () => {
        await publicApiService[confirm.kind](confirm.id);
        setConfirm(undefined);
        refresh();
        toast.success(t("saved"));
      }}>{t(confirm.kind === "resume" ? "resumePrompt" : "resendPrompt")}</ActionDialog>}
  </LabPage>;
}
