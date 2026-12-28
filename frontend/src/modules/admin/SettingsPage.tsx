import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Drawer, IconButton, MenuItem, Paper, Select, Stack, TextField, Tooltip, Typography
} from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import HistoryIcon from "@mui/icons-material/History";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { MetaBadge } from "../../components/StatusBadge";
import { DetailTable, EmptyState, type DetailColumn } from "../../components/lab";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../components/SignatureDialog";
import { MaintenanceSection } from "./MaintenanceSection";
import { TestActionDialog } from "./TestActionDialog";
import { TestSendOutcome } from "./TestSendOutcome";
import { IntegrationsService } from "./services/IntegrationsService";
import { SettingsService, SystemSetting, SystemSettingFixedItem, SystemSettingVersion } from "./services/SettingsService";
import { formatUtcDateTime } from "../../utils/formatDate";
import { serverMessage } from "../../utils/errorMessage";
import { i18n, useTranslation } from "../../i18n";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });

const withUnit = (value: string, unit: string | null) => (unit ? `${value} ${unit}` : value);

// A list setting is stored comma-separated; show it readably and edit it one per line.
const displayValue = (s: SystemSetting, nobody: string) =>
  s.valueType === "EmailList" ? (s.value ? s.value.split(",").join(", ") : nobody) : withUnit(s.value, s.unit);

// The admin panel controls the system, never GxP data. Every change needs a
// reason; security keys also need the administrator's password (electronic
// signature). The server validates and applies the rules; this page only
// collects the value, the reason and the signature.
export function SettingsPage() {
  const { t } = useTranslation("admin");
  const { t: tc } = useTranslation("common");
  const [settings, setSettings] = useState<SystemSetting[] | null>(null);
  const [fixedItems, setFixedItems] = useState<SystemSettingFixedItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState<SystemSetting | null>(null);
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "SystemSettingChanged" : null);
  const [testAlertOpen, setTestAlertOpen] = useState(false);

  const [historyFor, setHistoryFor] = useState<SystemSetting | null>(null);
  const [history, setHistory] = useState<SystemSettingVersion[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const historyRequest = useRef(0);

  const load = useCallback(() => {
    setError(null);
    SettingsService.getAll()
      .then((o) => { setSettings(o.settings); setFixedItems(o.fixedItems); })
      .catch(() => setError(tl("settings.loadError")));
  }, []);
  useEffect(load, [load]);

  const draftOf = (s: SystemSetting) => (s.valueType === "EmailList" ? s.value.split(",").join("\n") : s.value);
  const openEdit = (s: SystemSetting) => {
    setEditing(s); setDraft(draftOf(s)); setReason(""); setEditError(null);
  };
  const closeEdit = () => { setEditing(null); setSigning(false); };
  const editGuard = useDiscardGuard(editing !== null && (reason !== "" || draft !== draftOf(editing)), closeEdit);

  const save = async (password?: string) => {
    if (!editing) return;
    try {
      await SettingsService.update(editing.key, draft, reason.trim(), password);
      toast.success(t("settings.updated", { key: editing.key }));
      closeEdit();
      load();
    } catch (e: unknown) {
      const message: string = serverMessage(e) ?? t("settings.saveError");
      // A refused password stays in the signature dialog; anything else returns to the form.
      if (signing && /password|signature/i.test(message)) throw e;
      setSigning(false);
      setEditError(message);
    }
  };

  const onSaveClick = () => {
    setEditError(null);
    if (editing?.requiresSignature) setSigning(true);
    else void save();
  };

  const openHistory = (s: SystemSetting) => {
    setHistoryFor(s); setHistory(null); setHistoryFailed(false);
    // Only the latest request may fill the drawer: a late answer belongs to another setting.
    const request = ++historyRequest.current;
    SettingsService.history(s.key)
      .then((versions) => { if (request === historyRequest.current) setHistory(versions); })
      .catch(() => { if (request === historyRequest.current) setHistoryFailed(true); });
  };

  // The System category (maintenance mode, announcement) has its own section.
  const categories = settings ? Array.from(new Set(settings.map((s) => s.category))).filter((c) => c !== "System") : [];

  const settingColumns: DetailColumn<SystemSetting>[] = [
    {
      key: "setting", label: t("settings.setting"),
      render: (s) => (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{s.key}</Typography>
          <Typography variant="caption" color="text.secondary">{s.description}</Typography>
        </>
      )
    },
    {
      key: "value", label: t("common.value"),
      render: (s) => (
        <>
          {displayValue(s, t("settings.nobody"))}
          {s.requiresSignature && <Box component="span" sx={{ ml: 1 }}><MetaBadge label={t("settings.signatureChip")} /></Box>}
        </>
      )
    },
    { key: "source", label: t("settings.source"), render: (s) => <>{s.source}{s.version > 0 ? ` (v${s.version})` : ""}</> },
    {
      key: "actions", label: t("common.actions"), align: "end",
      render: (s) => (
        <>
          <Tooltip title={t("settings.change")}>
            <IconButton size="small" aria-label={t("settings.editAria", { key: s.key })} onClick={() => openEdit(s)}><EditIcon fontSize="small" /></IconButton>
          </Tooltip>
          <Tooltip title={t("settings.history")}>
            <IconButton size="small" aria-label={t("settings.historyAria", { key: s.key })} onClick={() => openHistory(s)}><HistoryIcon fontSize="small" /></IconButton>
          </Tooltip>
        </>
      )
    }
  ];

  const fixedColumns: DetailColumn<SystemSettingFixedItem>[] = [
    { key: "setting", label: t("settings.setting"), render: (f) => f.label },
    { key: "value", label: t("common.value"), render: (f) => f.value },
    {
      key: "source", label: t("settings.sourceAndHow"),
      render: (f) => (
        <>
          {f.source}
          <Typography variant="caption" color="text.secondary" component="span" sx={{ display: "block" }}>
            {f.note}{f.editLocation ? t("settings.editUnder", { location: f.editLocation }) : ""}
          </Typography>
        </>
      )
    }
  ];

  return (
    <>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />
      {error && <LoadErrorAlert message={error} onRetry={load} sx={{ mb: 2 }} />}
      {!settings && !error && <LoadingSpinner />}
      {settings?.some((s) => s.key === "System.MaintenanceMode") && <MaintenanceSection settings={settings} onChanged={load} />}

      {categories.map((category) => {
        const title = t(`settings.categories.${category}`, { defaultValue: category });
        return (
          <Box key={category} component="section" aria-label={title} sx={{ mb: 2 }}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
              <SectionTitle>{title}</SectionTitle>
              {category === "Alerts" && (
                <Button variant="outlined" size="small" onClick={() => setTestAlertOpen(true)}>{t("settings.sendTestAlert")}</Button>
              )}
            </Box>
            <DetailTable
              label={category}
              columns={settingColumns}
              rows={settings!.filter((s) => s.category === category)}
              getRowId={(s) => s.key}
              hover={false}
            />
          </Box>
        );
      })}

      {fixedItems.length > 0 && (
        <Box component="section" aria-label={t("settings.notChanged")} sx={{ mb: 2 }}>
          <SectionTitle>{t("settings.notChanged")}</SectionTitle>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t("settings.notChangedNote")}
          </Typography>
          <DetailTable
            label={t("settings.notChanged")}
            columns={fixedColumns}
            rows={fixedItems}
            getRowId={(f) => f.key}
            hover={false}
          />
        </Box>
      )}

      <FloatingDialog
        open={Boolean(editing)}
        onClose={editGuard.requestClose}
        maxWidth="xs"
        title={t("settings.changeTitle", { key: editing?.key ?? t("settings.changeTitleFallback") })}
        actions={
          <>
            <Button onClick={editGuard.requestClose}>{tc("actions.cancel")}</Button>
            <Button variant="contained" onClick={onSaveClick} disabled={(editing?.valueType !== "EmailList" && !draft.trim()) || !reason.trim()}>
              {editing?.requiresSignature ? t("settings.continueToSign") : t("common.save")}
            </Button>
          </>
        }
      >
        {editing && (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2">{editing.description}</Typography>
            <Typography variant="caption" color="text.secondary">
              {editing.valueType === "EmailList"
                ? t("settings.emailListLimit", { max: editing.max })
                : <>{t("settings.defaultValue", { value: withUnit(editing.defaultValue, editing.unit) })}
                  {editing.min !== null && editing.max !== null ? t("settings.allowed", { min: editing.min, max: editing.max }) : "."}</>}
            </Typography>
            {editing.valueType === "Boolean" ? (
              <Select size="small" value={draft} onChange={(e) => setDraft(String(e.target.value))} inputProps={{ "aria-label": t("common.value") }}>
                <MenuItem value="true">true</MenuItem>
                <MenuItem value="false">false</MenuItem>
              </Select>
            ) : editing.allowedValues ? (
              <Select size="small" value={draft} onChange={(e) => setDraft(String(e.target.value))} inputProps={{ "aria-label": t("common.value") }}>
                {editing.allowedValues.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
              </Select>
            ) : editing.valueType === "EmailList" ? (
              <TextField
                label={t("common.value")} size="small" multiline minRows={3} value={draft} onChange={(e) => setDraft(e.target.value)}
                helperText={t("settings.emailListHelper")}
              />
            ) : (
              <TextField
                label={t("common.value")} size="small" value={draft} onChange={(e) => setDraft(e.target.value)}
                type={editing.valueType === "Integer" ? "number" : "text"}
              />
            )}
            <TextField
              label={t("common.reasonForChange")} size="small" required multiline minRows={2} value={reason}
              onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }}
            />
            {editError && <Alert severity="error">{editError}</Alert>}
          </Stack>
        )}
      </FloatingDialog>
      {editGuard.confirmation}

      <TestActionDialog
        open={testAlertOpen}
        title={t("settings.sendTestAlert")}
        description={t("settings.testAlertDescription")}
        confirmLabel={t("settings.sendTestAlert")}
        onClose={() => setTestAlertOpen(false)}
        onSubmit={async (reason) => <TestSendOutcome result={await IntegrationsService.sendTestAlert(reason)} />}
      />

      <SignatureDialog
        open={signing}
        stepName={editing ? t("settings.changeTitle", { key: editing.key }) : t("settings.changeTitleFallback")}
        confirmLabel={t("settings.confirmLabel")}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: editing ? [
            { label: t("settings.setting"), value: editing.key },
            {
              label: t("settings.changeLabel"),
              value: `${editing.valueType === "EmailList" ? (editing.value ? editing.value.split(",").join(", ") : t("settings.nobody")) : withUnit(editing.value, editing.unit)} → ${editing.valueType === "EmailList" ? (draft.trim() ? draft : t("settings.nobody")) : withUnit(draft, editing.unit)}`
            }
          ] : [],
          ...(reason.trim() ? { reason: { label: t("common.reasonForChange"), value: reason.trim() } } : {})
        }}
        onCancel={() => setSigning(false)}
        onConfirm={save}
      />

      <Drawer anchor="right" open={Boolean(historyFor)} onClose={() => setHistoryFor(null)}>
        <Box sx={{ width: { xs: "100vw", sm: 480 }, p: 2 }} role="region" aria-label={t("settings.historyRegion")}>
          <Typography variant="h6" component="h2">{t("settings.history")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{historyFor?.key}</Typography>
          {!history && !historyFailed && <LoadingSpinner />}
          {historyFailed && historyFor && <LoadErrorAlert message={t("settings.historyError")} onRetry={() => openHistory(historyFor)} />}
          {history && history.length === 0 && <EmptyState title={t("settings.noHistory")} />}
          {history?.map((h) => (
            <Paper key={h.version} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
              <Typography variant="subtitle2" component="h3">
                v{h.version}: {h.previousValue} {"->"} {h.value}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="span" sx={{ display: "block" }}>
                {t("settings.changedBy", { name: h.changedByName ?? t("settings.userFallback", { id: h.changedByUserId }), date: formatUtcDateTime(h.changedAt) })}
                {h.electronicSignatureId ? t("settings.eSigned") : ""}
              </Typography>
              <Typography variant="body2">{t("settings.reasonLine", { reason: h.reason })}</Typography>
            </Paper>
          ))}
        </Box>
      </Drawer>
    </>
  );
}
