import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, CircularProgress, FormControlLabel, Link, Paper, Stack, Switch, Tab, Tabs, TextField, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { Trans } from "react-i18next";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { DraftGuard } from "../../../components/DraftGuard";
import { LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { SectionTitle } from "../../../components/SectionTitle";
import { ToneBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { formatLabDate, formatUtcDateTime } from "../../../utils/formatDate";
import { DocumentSettingDialog } from "../components/DocumentSettingDialog";
import { DocumentTypeDialog } from "../components/DocumentTypeDialog";
import { phoneTarget } from "../documentControlStyles";
import { documentControlService } from "../services/documentControlService";
import type { ConfigurationSettingDto, DocumentNumberingConfigDto, DocumentTypeDto } from "../types/documentControlTypes";

const TABS = ["types", "numbering", "settings"] as const;

// The seeded settings and whether any code reads them today. An unknown key is shown by its key, with no claim.
const SETTINGS: Record<string, { name: string; used: boolean }> = {
  "DocumentControl.ControlledCopy.DownloadPermitted": { name: "download", used: true },
  "DocumentControl.ControlledCopy.PrintPermitted": { name: "print", used: false },
  "DocumentControl.Watermark.OnDownload": { name: "watermark", used: false }
};

const numberingFields = (n: DocumentNumberingConfigDto) => ({ prefix: n.prefix, format: n.numberFormat, isEnabled: n.isEnabled });

export function DocumentConfigurationPage() {
  const { t } = useTranslation("documentControl");
  const { permissions } = useAuth();
  // Configuration is the Documents.ConfigManage permission (the System Administrator holds it by default), not a role.
  const canConfigure = permissions.includes(PERMISSIONS.DOCUMENTS_CONFIG_MANAGE);

  const [params, setParams] = useSearchParams();
  const tab = TABS.find((name) => name === params.get("tab")) ?? "types";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<DocumentTypeDto[]>([]);
  const [numbering, setNumbering] = useState<DocumentNumberingConfigDto | null>(null);
  const [form, setForm] = useState({ prefix: "", format: "", isEnabled: true });
  const [savingNumbering, setSavingNumbering] = useState(false);
  const [settings, setSettings] = useState<ConfigurationSettingDto[]>([]);
  const [typeWindow, setTypeWindow] = useState<{ type: DocumentTypeDto | null } | null>(null);
  const [setting, setSetting] = useState<ConfigurationSettingDto | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [typeList, numberingConfig, settingList] = await Promise.all([
        documentControlService.getTypes(true),
        documentControlService.getNumberingConfig(),
        documentControlService.getSettings()
      ]);
      setTypes(typeList);
      setNumbering(numberingConfig);
      setForm(numberingFields(numberingConfig));
      setSettings(settingList);
    } catch (err: unknown) {
      setError(serverMessage(err) ?? getErrorMessage(err, t("config.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // Without the permission the server would only answer 403.
  useEffect(() => { if (canConfigure) void load(); }, [canConfigure, load]);

  const dirty = !!numbering && JSON.stringify(form) !== JSON.stringify(numberingFields(numbering));

  if (!canConfigure) {
    return (
      <Box sx={{ p: 4, maxWidth: 800, mx: "auto" }}>
        <Alert severity="error">
          <Trans i18nKey="config.accessDenied" ns="documentControl" components={{ strong: <strong /> }} />
        </Alert>
      </Box>
    );
  }

  const saveNumbering = async () => {
    setSavingNumbering(true);
    try {
      const updated = await documentControlService.updateNumberingConfig({
        prefix: form.prefix,
        numberFormat: form.format,
        isEnabled: form.isEnabled
      });
      setNumbering(updated);
      setForm(numberingFields(updated));
      toast.success(t("config.numbering.updatedToast"));
    } catch (err: unknown) {
      toast.error(t("config.numbering.updateFailedToast", { error: serverMessage(err) ?? getErrorMessage(err, t("common.unknownError")) }), { duration: Infinity });
    } finally {
      setSavingNumbering(false);
    }
  };

  // The window keeps what was typed; only the version it sends is renewed.
  const reloadType = async (id: number) => {
    try {
      const list = await documentControlService.getTypes(true);
      setTypes(list);
      const found = list.find((type) => type.id === id);
      if (found) setTypeWindow({ type: found });
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("config.loadError")), { duration: Infinity });
    }
  };

  const typeStatus = (type: DocumentTypeDto) => type.isActive
    ? <ToneBadge tone="notDetected" label={t("config.types.active")} />
    : <ToneBadge tone="pending" shape="ended" label={t("config.types.deactivated")} />;
  const qaText = (type: DocumentTypeDto) => t(type.requiresQaApprover ? "config.types.required" : "config.types.notRequired");
  const code = (type: DocumentTypeDto) => <Typography variant="body2" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{type.code}</Typography>;
  const editType = (type: DocumentTypeDto) => (
    <Button type="button" size="small" variant="outlined" sx={phoneTarget} aria-label={t("config.types.editAria", { code: type.code })}
      onClick={() => setTypeWindow({ type })}>
      {t("config.edit")}
    </Button>
  );
  const typeColumns: RegisterColumn<DocumentTypeDto>[] = [
    { key: "code", label: t("config.types.columns.code"), render: code },
    { key: "name", label: t("config.types.columns.name"), render: (type) => type.name },
    { key: "cycle", label: t("config.types.columns.defaultReviewCycle"), render: (type) => t("common.months", { count: type.defaultReviewCycleMonths }) },
    { key: "qa", label: t("config.types.columns.qaApprover"), render: qaText },
    { key: "status", label: t("config.types.columns.status"), render: typeStatus },
    { key: "actions", label: t("config.types.columns.actions"), render: editType }
  ];

  const settingName = (s: ConfigurationSettingDto) => (
    <Box>
      {SETTINGS[s.settingKey] && <Typography variant="body2" sx={{ fontWeight: 700 }}>{t(`config.settings.names.${SETTINGS[s.settingKey].name}`)}</Typography>}
      <Typography variant="caption" sx={{ color: "text.secondary", overflowWrap: "anywhere" }}>{s.settingKey}</Typography>
    </Box>
  );
  const settingUse = (s: ConfigurationSettingDto) => {
    const known = SETTINGS[s.settingKey];
    if (!known) return "—";
    return known.used
      ? <ToneBadge tone="notDetected" label={t("config.settings.used")} />
      : <ToneBadge tone="inconclusive" shape="warning" label={t("config.settings.notUsed")} />;
  };
  const modified = (s: ConfigurationSettingDto) => `${s.modifiedByUserName || t("common.system")} · ${formatLabDate(s.modifiedAt)}`;
  const editSetting = (s: ConfigurationSettingDto) => (
    <Button type="button" size="small" variant="outlined" sx={phoneTarget} aria-label={t("config.settings.editAria", { key: s.settingKey })}
      onClick={() => setSetting(s)}>
      {t("config.edit")}
    </Button>
  );
  const settingColumns: RegisterColumn<ConfigurationSettingDto>[] = [
    { key: "setting", label: t("config.settings.columns.setting"), render: settingName },
    { key: "value", label: t("config.settings.columns.value"), render: (s) => s.settingValue },
    { key: "use", label: t("config.settings.columns.used"), render: settingUse },
    { key: "modified", label: t("config.settings.columns.modified"), render: modified },
    { key: "actions", label: t("config.settings.columns.action"), render: editSetting }
  ];

  return (
    <LabPage title={t("config.title")} subtitle={t("config.subtitle")}>
      <DraftGuard dirty={dirty} guardSearch={false} />
      <Typography variant="body2">
        {t("config.organization")}{" "}
        <Link component={RouterLink} to="/admin/organization" sx={{ display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}>
          {t("config.openOrganization")}
        </Link>
      </Typography>

      {error && <LoadErrorAlert message={error} onRetry={() => void load()} />}

      <Tabs value={tab} onChange={(_, next: string) => setParams({ tab: next }, { replace: true })} variant="scrollable" allowScrollButtonsMobile
        aria-label={t("config.title")} sx={{ borderBottom: 1, borderColor: "divider" }}>
        <Tab value="types" label={t("config.tabs.documentTypes", { count: types.length })} />
        <Tab value="numbering" label={t("config.tabs.numbering")} />
        <Tab value="settings" label={t("config.tabs.settings", { count: settings.length })} />
      </Tabs>

      {loading && <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress aria-label={t("config.loading")} /></Box>}

      {!loading && !error && tab === "types" && (
        <Box component="section">
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <SectionTitle>{t("config.types.title")}</SectionTitle>
            <Button type="button" variant="contained" startIcon={<AddIcon />} sx={phoneTarget} onClick={() => setTypeWindow({ type: null })}>
              {t("config.types.addButton")}
            </Button>
          </Box>
          <RegisterTable
            columns={typeColumns}
            rows={types}
            getRowId={(type) => type.id}
            label={t("config.types.title")}
            empty={{ title: t("config.types.empty") }}
            renderPhoneCard={(type) => (
              <Stack spacing={0.5}>
                <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>{code(type)}{typeStatus(type)}</Box>
                <Typography variant="body2">{type.name}</Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {t("common.months", { count: type.defaultReviewCycleMonths })} · {t("config.types.columns.qaApprover")}: {qaText(type)}
                </Typography>
                <Box>{editType(type)}</Box>
              </Stack>
            )}
          />
        </Box>
      )}

      {!loading && !error && tab === "numbering" && numbering && (
        <Box component="section">
          <SectionTitle>{t("config.numbering.title")}</SectionTitle>
          <Stack spacing={2} sx={{ maxWidth: 650 }}>
            <Alert severity="info">
              <Trans i18nKey="config.numbering.info" ns="documentControl" components={{ strong: <strong />, code: <code /> }} />
            </Alert>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("config.numbering.sampleTitle")}</Typography>
              <Typography sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: 24, color: "primary.main" }}>{numbering.sampleNextId}</Typography>
            </Paper>
            <TextField size="small" required label={t("config.numbering.prefixLabel")} helperText={t("config.numbering.prefixHelper")}
              value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} />
            <TextField size="small" required label={t("config.numbering.formatLabel")} helperText={t("config.numbering.formatHelper")}
              value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })} />
            <FormControlLabel
              sx={{ minHeight: 44 }}
              control={<Switch checked={form.isEnabled} onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })} />}
              label={t("config.numbering.enableTitle")}
            />
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {t("config.numbering.lastModifiedBy", { user: numbering.modifiedByUserName, date: formatUtcDateTime(numbering.modifiedAt) })}
            </Typography>
            <Box>
              <Button type="button" variant="contained" onClick={() => void saveNumbering()} sx={phoneTarget}
                disabled={savingNumbering || !form.prefix.trim() || !form.format.trim()}>
                {savingNumbering ? t("config.numbering.saving") : t("config.numbering.save")}
              </Button>
            </Box>
          </Stack>
        </Box>
      )}

      {!loading && !error && tab === "settings" && (
        <Box component="section">
          <SectionTitle>{t("config.settings.title")}</SectionTitle>
          <RegisterTable
            columns={settingColumns}
            rows={settings}
            getRowId={(s) => s.id}
            label={t("config.settings.title")}
            empty={{ title: t("config.settings.empty") }}
            renderPhoneCard={(s) => (
              <Stack spacing={0.5}>
                {settingName(s)}
                <Typography variant="body2">{t("config.settings.columns.value")}: {s.settingValue}</Typography>
                <Box>{settingUse(s)}</Box>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>{modified(s)}</Typography>
                <Box>{editSetting(s)}</Box>
              </Stack>
            )}
          />
        </Box>
      )}

      {typeWindow && (
        <DocumentTypeDialog
          // Not keyed by version: what was typed survives a reload.
          key={typeWindow.type?.id ?? "new"}
          type={typeWindow.type}
          onClose={() => setTypeWindow(null)}
          onSaved={() => { setTypeWindow(null); toast.success(t("config.types.savedToast")); void load(); }}
          onReload={() => { if (typeWindow.type) void reloadType(typeWindow.type.id); }}
        />
      )}
      {setting && (
        <DocumentSettingDialog
          setting={setting}
          onClose={() => setSetting(null)}
          onSaved={() => { setSetting(null); toast.success(t("config.settings.updatedToast")); void load(); }}
        />
      )}
    </LabPage>
  );
}
