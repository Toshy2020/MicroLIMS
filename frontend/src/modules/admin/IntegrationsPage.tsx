import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert, Box, Button, Stack, TextField, Typography
} from "@mui/material";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge } from "../../components/StatusBadge";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { FloatingDialog } from "../../components/FloatingDialog";
import { DetailTable, EmptyState, FormDialog, PartialOutageBanner, type DetailColumn } from "../../components/lab";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";
import { TestActionDialog } from "./TestActionDialog";
import { TestSendOutcome } from "./TestSendOutcome";
import { EmailDeliveryCard } from "./EmailDeliveryCard";
import { IntegrationClientsCard } from "../erp/IntegrationClientsCard";
import { useTranslation } from "../../i18n";
import { IntegrationAgent, IntegrationsService, SmtpStatus, StorageProbeResult, StorageStatus } from "./services/IntegrationsService";

const formatBytes = (bytes: number | null, notReported: string) => {
  if (bytes === null) return notReported;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

// A label and its value, one per row of a configuration table.
interface Fact { key: string; label: string; value: ReactNode }

// What the system talks to: instrument agents, SMTP and file storage. Status is read-only;
// the checks (test email, storage probe) need a reason and are audited and rate limited on the server.
export function IntegrationsPage() {
  const { t } = useTranslation("admin");
  const when = (v: string | null) => (v ? formatDateTimeWithTimeZone(v) : t("common.never"));
  const { permissions } = useAuth();
  const canManageAgents = permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE);
  const canManageUsers = permissions.includes(PERMISSIONS.USERS_MANAGE);

  const [agents, setAgents] = useState<IntegrationAgent[] | null>(null);
  const [smtp, setSmtp] = useState<SmtpStatus | null>(null);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [agentsFailed, setAgentsFailed] = useState(false);
  const [smtpFailed, setSmtpFailed] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const loadRequest = useRef(0);

  const [emailOpen, setEmailOpen] = useState(false);
  const [probeOpen, setProbeOpen] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<IntegrationAgent | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [newKey, setNewKey] = useState<{ code: string; key: string } | null>(null);
  const [askCloseNewKey, setAskCloseNewKey] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const revokeGuard = useDiscardGuard(revokeReason !== "", () => setRevokeTarget(null));

  const copyNewKey = async () => {
    if (!newKey?.key) return;
    try {
      await navigator.clipboard.writeText(newKey.key);
      toast.success(t("integrations.copied"));
    } catch {
      toast.error(t("integrations.copyFailed"));
    }
  };

  const load = useCallback(() => {
    const request = ++loadRequest.current;
    setLoading(true);
    setAgentsFailed(false);
    setSmtpFailed(false);
    setStorageFailed(false);
    Promise.allSettled([IntegrationsService.agents(), IntegrationsService.smtp(), IntegrationsService.storage()])
      .then(([a, m, s]) => {
        if (request !== loadRequest.current) return;
        if (a.status === "fulfilled") setAgents(a.value);
        else setAgentsFailed(true);
        if (m.status === "fulfilled") setSmtp(m.value);
        else setSmtpFailed(true);
        if (s.status === "fulfilled") setStorage(s.value);
        else setStorageFailed(true);
        setLoading(false);
      });
  }, []);
  useEffect(load, [load]);

  const rotate = async (agent: IntegrationAgent) => {
    try {
      const result = await IntegrationsService.rotateAgentKey(agent.id);
      setNewKey({ code: agent.code, key: result.plainKey });
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, t("integrations.rotateError")));
    }
  };

  const revoke = async () => {
    if (!revokeTarget || !revokeReason.trim()) return;
    setRevoking(true);
    try {
      await IntegrationsService.revokeAgent(revokeTarget.id, revokeReason.trim());
      toast.success(t("integrations.revoked", { code: revokeTarget.code }));
      setRevokeTarget(null); setRevokeReason("");
      load();
    } catch (e) {
      toast.error(getErrorMessage(e, t("integrations.revokeError")));
    } finally {
      setRevoking(false);
    }
  };

  const probeOutcome = (r: StorageProbeResult) => (
    <Stack spacing={0.5} aria-label={t("integrations.probeRegion")}>
      <Alert severity={r.succeeded ? "success" : "error"}>
        {r.succeeded ? t("integrations.probeOk") : t("integrations.probeFailed")}
      </Alert>
      {r.steps.map((s) => (
        <Typography key={s.step} variant="body2">
          {s.step}: {s.succeeded ? t("integrations.stepOk") : t("integrations.stepFailed", { error: s.error })} ({s.elapsedMs} ms)
        </Typography>
      ))}
      {r.warning && <Alert severity="warning">{r.warning}</Alert>}
    </Stack>
  );

  const equipmentCodesOf = (a: IntegrationAgent) => (a.linkedEquipmentCodes && a.linkedEquipmentCodes.length > 0
    ? a.linkedEquipmentCodes
    : [a.equipmentCode ?? `#${a.equipmentId}`]);

  const agentColumns: DetailColumn<IntegrationAgent>[] = [
    {
      key: "agent", label: t("integrations.agent"),
      render: (a) => (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{a.code}</Typography>
          <Typography variant="caption" color="text.secondary">{a.name}</Typography>
        </>
      )
    },
    {
      key: "equipment", label: t("integrations.equipment"),
      render: (a) => {
        const codes = equipmentCodesOf(a);
        return (
          <>
            <Typography variant="body2">{codes.join(", ")}</Typography>
            {codes.length > 1 && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                {t("integrations.linkedEquipmentCount", { count: codes.length })}
              </Typography>
            )}
          </>
        );
      }
    },
    {
      key: "status", label: t("common.status"),
      render: (a) => (
        <>
          <StatusBadge status={a.status} />
          {a.revokeReason && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {a.revokeReason}
            </Typography>
          )}
        </>
      )
    },
    { key: "lastSeen", label: t("integrations.lastSeen"), render: (a) => when(a.lastSeenAt) },
    { key: "key", label: t("integrations.key"), render: (a) => <>{a.keyPrefix}...</> },
    ...(canManageAgents ? [{
      key: "actions", label: t("common.actions"), align: "end" as const,
      render: (a: IntegrationAgent) => a.status !== "Revoked" && (
        <>
          <Button size="small" onClick={() => rotate(a)} aria-label={t("integrations.rotateKeyOf", { code: a.code })}>{t("integrations.rotateKey")}</Button>
          <Button size="small" color="error" onClick={() => { setRevokeTarget(a); setRevokeReason(""); }} aria-label={t("integrations.revokeOf", { code: a.code })}>{t("integrations.revoke")}</Button>
        </>
      )
    }] : [])
  ];

  const factColumns: DetailColumn<Fact>[] = [
    { key: "label", label: t("settings.setting"), rowHeader: true, render: (f) => f.label },
    { key: "value", label: t("common.value"), render: (f) => f.value }
  ];

  const smtpFacts: Fact[] = smtp ? [
    { key: "host", label: t("integrations.host"), value: smtp.host || t("integrations.notSet") },
    { key: "port", label: t("integrations.port"), value: smtp.port },
    { key: "from", label: t("integrations.from"), value: smtp.fromAddress },
    { key: "tls", label: "TLS", value: smtp.enableSsl ? t("integrations.on") : t("integrations.off") },
    { key: "password", label: t("integrations.password"), value: smtp.authenticationConfigured ? smtp.password : t("integrations.notSet") },
    {
      key: "lastSend", label: t("integrations.lastSend"),
      value: (
        <>
          {smtp.lastSendOutcome ? t("integrations.lastSendLine", { outcome: smtp.lastSendOutcome, time: when(smtp.lastSendAtUtc) }) : t("integrations.noEmailSent")}
          {smtp.lastSendError && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{smtp.lastSendError}</Typography>
          )}
        </>
      )
    }
  ] : [];

  const storageFacts: Fact[] = storage ? [
    { key: "provider", label: t("integrations.provider"), value: storage.provider },
    { key: "location", label: t("integrations.location"), value: storage.location },
    ...(storage.provider === "Local" ? [{
      key: "freeSpace", label: t("integrations.freeSpace"),
      value: t("integrations.freeOf", { free: formatBytes(storage.freeBytes, t("integrations.notReported")), total: formatBytes(storage.totalBytes, t("integrations.notReported")) })
    }] : [])
  ] : [];

  const failedSources = [
    agentsFailed && t("integrations.sourceAgents"),
    smtpFailed && t("integrations.sourceSmtp"),
    storageFailed && t("integrations.sourceStorage")
  ].filter((s): s is string => Boolean(s));
  const allFailed = failedSources.length === 3 && !agents && !smtp && !storage;

  return (
    <>
      <PageHeader title={t("integrations.title")} subtitle={t("integrations.subtitle")} />
      {allFailed && <LoadErrorAlert message={t("integrations.loadError")} onRetry={load} sx={{ mb: 2 }} />}
      {!allFailed && failedSources.length > 0 && (
        <PartialOutageBanner sources={failedSources} onRetry={load} />
      )}
      {loading && !agents && !smtp && !storage && <LoadingSpinner />}

      {agents && (
        <Box component="section" aria-label={t("integrations.agents")} sx={{ mb: 2 }}>
          <SectionTitle>{t("integrations.agents")}</SectionTitle>
          {agents.length === 0 ? (
            <EmptyState title={t("integrations.noAgents")} />
          ) : (
            <DetailTable
              label={t("integrations.agents")}
              columns={agentColumns}
              rows={agents}
              getRowId={(a) => a.id}
              hover={false}
            />
          )}
          {!canManageAgents && (
            <Typography variant="caption" color="text.secondary">
              {t("integrations.needsMasterData")}
            </Typography>
          )}
        </Box>
      )}

      {smtp && (
        <Box component="section" aria-label={t("integrations.smtp")} sx={{ mb: 2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <SectionTitle>{t("integrations.smtp")}</SectionTitle>
            <Button variant="outlined" size="small" onClick={() => setEmailOpen(true)}>{t("integrations.sendTestEmail")}</Button>
          </Box>
          {!smtp.isConfigured && <Alert severity="warning" sx={{ mb: 1 }}>{t("integrations.smtpNotConfigured")}</Alert>}
          <DetailTable label={t("integrations.smtpConfig")} columns={factColumns} rows={smtpFacts} getRowId={(f) => f.key} hideHeader hover={false} />
        </Box>
      )}

      {permissions.includes(PERMISSIONS.ERP_CONFIGURE) && <IntegrationClientsCard />}
      {canManageUsers && <EmailDeliveryCard />}

      {storage && (
        <Box component="section" aria-label={t("integrations.fileStorage")} sx={{ mb: 2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <SectionTitle>{t("integrations.fileStorage")}</SectionTitle>
            <Button variant="outlined" size="small" onClick={() => setProbeOpen(true)}>{t("integrations.runProbe")}</Button>
          </Box>
          <DetailTable label={t("integrations.storageConfig")} columns={factColumns} rows={storageFacts} getRowId={(f) => f.key} hideHeader hover={false} />
        </Box>
      )}

      <TestActionDialog
        open={emailOpen}
        title={t("integrations.sendTestEmail")}
        description={t("integrations.testEmailDescription")}
        confirmLabel={t("integrations.sendTestEmail")}
        addressLabel={t("integrations.sendTo")}
        onClose={() => { setEmailOpen(false); load(); }}
        onSubmit={async (reason, address) => <TestSendOutcome result={await IntegrationsService.sendTestEmail(address, reason)} />}
      />
      <TestActionDialog
        open={probeOpen}
        title={t("integrations.runProbe")}
        description={t("integrations.probeDescription")}
        confirmLabel={t("integrations.runProbeConfirm")}
        onClose={() => setProbeOpen(false)}
        onSubmit={async (reason) => probeOutcome(await IntegrationsService.probeStorage(reason))}
      />

      <FormDialog
        open={Boolean(revokeTarget)}
        title={t("integrations.revokeTitle", { code: revokeTarget?.code ?? "" })}
        onClose={revokeGuard.requestClose}
        onSubmit={revoke}
        submitLabel={t("integrations.revoke")}
        submitting={revoking}
        submitDisabled={!revokeReason.trim()}
        maxWidth="xs"
        destructive
      >
        <Typography variant="body2">{t("integrations.revokeIntro")}</Typography>
        <TextField label={t("common.reason")} size="small" fullWidth required multiline minRows={2} value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} />
      </FormDialog>
      {revokeGuard.confirmation}

      <FloatingDialog
        open={Boolean(newKey)}
        onClose={() => { if (newKey?.key) setAskCloseNewKey(true); else setNewKey(null); }}
        maxWidth="sm"
        title={t("integrations.newKeyTitle", { code: newKey?.code ?? "" })}
        actions={
          <>
            <Button disabled={!newKey?.key} onClick={() => void copyNewKey()}>{t("integrations.copy")}</Button>
            <Button onClick={() => setNewKey(null)}>{t("common.done")}</Button>
          </>
        }
      >
        <Alert severity="warning" sx={{ mb: 2 }}>{t("integrations.copyNow")}</Alert>
        <TextField fullWidth size="small" value={newKey?.key ?? ""} slotProps={{ htmlInput: { readOnly: true, "aria-label": t("integrations.newKeyAria") } }} />
      </FloatingDialog>
      <ConfirmationDialog
        open={askCloseNewKey}
        destructive
        title={t("integrations.secretCloseTitle")}
        message={t("integrations.secretCloseMessage")}
        confirmText={t("integrations.secretCloseConfirm")}
        onCancel={() => setAskCloseNewKey(false)}
        onConfirm={() => { setAskCloseNewKey(false); setNewKey(null); }}
      />
    </>
  );
}
