import { useCallback, useState } from "react";
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge } from "../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { LabPage } from "../../components/lab/LabPage";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { useRows } from "../../hooks/useRows";
import { useTranslation } from "../../i18n";
import { publicApiService, webhookEvents, type Delivery, type WebhookSettings, type WebhookSubscription } from "../../services/publicApiService";
import { ActionDialog, CursorPager, OneTimeSecret, Overflow, useCursor, utcTime } from "./AdminControls";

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
  const [initial] = useState<WebhookSettings>(() => subscription
    ? { url: subscription.url, events: subscription.events, isActive: subscription.isActive }
    : { url: "", events: [], isActive: true });
  const [settings, setSettings] = useState(initial);
  const valid = isHttps(settings.url);
  return <ActionDialog title={subscription ? t("editWebhook", { url: subscription.url }) : t("createWebhook")} onClose={onClose}
    disabled={!valid || !settings.events.length} dirty={JSON.stringify(settings) !== JSON.stringify(initial)} onSave={async () => {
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
  const [confirm, setConfirm] = useState<{ kind: "resume" | "resend"; id: number; label: string }>();
  const [secret, setSecret] = useState<string>();
  const loadAccounts = useCallback((signal: AbortSignal) => publicApiService.accounts(accountCursor, signal), [accountCursor]);
  const loadSubscriptions = useCallback((signal: AbortSignal) => accountId
    ? publicApiService.subscriptions(accountId, subscriptionCursor, signal) : Promise.resolve(noSubscriptions),
  [accountId, subscriptionCursor]);
  const loadDeliveries = useCallback((signal: AbortSignal) => publicApiService.deliveries(deliveryCursor, signal), [deliveryCursor]);
  // Failures are reported once, by the banner below, so these lists raise no toast of their own.
  const accounts = useRows(loadAccounts, accountRevision, true, false);
  const subscriptions = useRows(loadSubscriptions, revision, true, false);
  const deliveries = useRows(loadDeliveries, revision, true, false);
  const account = accounts.rows.find(row => row.id === accountId);
  const refresh = () => setRevision(i => i + 1);
  // The server's own sentence goes with the list it belongs to.
  const failed = (name: string, error?: string) => error && (error === t("loadFailed") ? name : `${name} (${error})`);
  const outage = [
    failed(t("accounts"), accounts.error), failed(t("subscriptions"), subscriptions.error), failed(t("deliveries"), deliveries.error),
  ].filter((source): source is string => !!source);
  const notLoaded = <Typography variant="body2" color="text.secondary">{t("notLoaded")}</Typography>;
  const rowLabel = (action: string, record: string) => t("rowAction", { action, record });

  function selectAccount(id?: number) {
    setAccountId(id);
    subscriptionsPage.reset();
  }

  const subscriptionColumns: DetailColumn<WebhookSubscription>[] = [
    { key: "url", label: t("url"), render: row => <Overflow value={row.url} /> },
    { key: "events", label: t("events"), render: row =>
      <Overflow value={row.events.map(event => t(`webhookEvents.${webhookEvents.indexOf(event)}`, { defaultValue: event })).join(", ")} /> },
    { key: "status", label: t("status"), render: row => <>
      <StatusBadge status={!row.isActive ? "Inactive" : row.pausedAtUtc ? "Paused" : "Active"} />
      {(row.pausedAtUtc || row.consecutiveFailuresSinceUtc) && (
        <Typography variant="body2" sx={{ minWidth: 260 }}>
          {[
            row.pausedAtUtc ? t("pauseReason", { time: utcTime(row.pausedAtUtc) }) : "",
            row.consecutiveFailuresSinceUtc ? t("failuresSince", { time: utcTime(row.consecutiveFailuresSinceUtc) }) : ""
          ].filter(Boolean).join(" ")}
        </Typography>
      )}
    </> },
    { key: "actions", label: t("actions"), render: row => <Stack direction="row">
      <Button aria-label={rowLabel(t("edit"), row.url)} onClick={() => setForm(row)}>{t("edit")}</Button>
      {row.pausedAtUtc && row.isActive &&
        <Button aria-label={rowLabel(t("resume"), row.url)} onClick={() => setConfirm({ kind: "resume", id: row.id, label: row.url })}>{t("resume")}</Button>}
    </Stack> },
  ];
  const deliveryColumns: DetailColumn<Delivery>[] = [
    { key: "deliveryId", label: t("deliveryId"), render: row => <Overflow mono value={row.deliveryId} /> },
    { key: "event", label: t("event"), render: row => t(`webhookEvents.${webhookEvents.indexOf(row.event)}`, { defaultValue: row.event }) },
    { key: "status", label: t("status"), render: row => <StatusBadge status={row.status} /> },
    { key: "attempts", label: t("attempts"), render: row => row.attempts },
    { key: "timeUtc", label: t("timeUtc"), render: row => utcTime(row.createdAtUtc) },
    { key: "deliveredAt", label: t("deliveredAt"), render: row => utcTime(row.deliveredAtUtc) },
    { key: "lastError", label: t("lastError"), render: row => <Overflow value={row.lastError ?? ""} /> },
    { key: "actions", label: t("actions"), render: row => row.status === "Delivered" || row.status === "Failed"
      ? <Button aria-label={rowLabel(t("resend"), row.deliveryId)} onClick={() => setConfirm({ kind: "resend", id: row.id, label: row.deliveryId })}>{t("resend")}</Button>
      : <Typography variant="body2">{t("resendUnavailable")}</Typography> },
  ];

  return <LabPage title={t("webhooks")}>
    <PartialOutageBanner sources={outage} onRetry={() => { setAccountRevision(i => i + 1); refresh(); }} />
    <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
      <TextField select label={t("account")} value={account?.id ?? ""} disabled={accounts.loading || !!accounts.error}
        error={!!accounts.error} helperText={accounts.error ? t("notLoaded") : accounts.loading ? t("loading") : undefined} sx={{ minWidth: 220 }}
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
      <Stack spacing={1}>
        {subscriptions.error ? notLoaded : <DetailTable label={t("subscriptions")} columns={subscriptionColumns} rows={subscriptions.rows}
          getRowId={row => row.id} loading={subscriptions.loading} emptyTitle={t("empty")} sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />}
        <CursorPager {...subscriptionsPage} data={subscriptions} />
      </Stack>
    </>}
    <SectionTitle>{t("deliveries")}</SectionTitle>
    <Stack spacing={1}>
      {deliveries.error ? notLoaded : <DetailTable label={t("deliveries")} columns={deliveryColumns} rows={deliveries.rows}
        getRowId={row => row.id} loading={deliveries.loading} emptyTitle={t("empty")} sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />}
      <CursorPager {...deliveriesPage} data={deliveries} />
    </Stack>
    {form && account && <WebhookForm subscription={form === "new" ? undefined : form} accountId={account.id}
      onClose={() => setForm(undefined)} onSaved={value => {
        setForm(undefined); setSecret(value); refresh(); toast.success(t("saved"));
      }} />}
    {secret !== undefined && <OneTimeSecret label={t("webhookSecret")} secret={secret} onMask={() => setSecret("")} onClose={() => setSecret(undefined)} />}
    {confirm && <ActionDialog title={confirm.kind === "resume" ? t("resumeTitle", { url: confirm.label }) : t("resendTitle", { id: confirm.label })} action={t(confirm.kind)}
      onClose={() => setConfirm(undefined)} onSave={async () => {
        await publicApiService[confirm.kind](confirm.id);
        setConfirm(undefined);
        refresh();
        toast.success(t("saved"));
      }}>{t(confirm.kind === "resume" ? "resumePrompt" : "resendPrompt")}</ActionDialog>}
  </LabPage>;
}
