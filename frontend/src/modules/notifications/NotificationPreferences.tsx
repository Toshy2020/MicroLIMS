import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Typography
} from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { toast } from "sonner";
import { i18n, useTranslation } from "../../i18n";
import { SectionTitle } from "../../components/SectionTitle";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { MetaBadge, ToneBadge } from "../../components/StatusBadge";
import { getErrorMessage } from "../../utils/errorMessage";
import { getFieldErrors } from "../../utils/fieldErrors";
import {
  type EmailMode,
  type NotificationPreferenceRowDto,
  notificationService
} from "./services/notificationService";

const EMAIL_MODE_OPTIONS: { value: EmailMode; labelKey: string }[] = [
  { value: "Off", labelKey: "mode.off" },
  { value: "Immediate", labelKey: "mode.immediate" },
  { value: "Digest", labelKey: "mode.digest" }
];

interface NotificationPreferencesProps {
  refreshKey?: number;
  // Told whether there are unsaved choices, so the page can guard leaving.
  onDirtyChange?: (dirty: boolean) => void;
}

export function NotificationPreferences({ refreshKey = 0, onDirtyChange }: NotificationPreferencesProps) {
  const { t } = useTranslation("notifications");
  const [rows, setRows] = useState<NotificationPreferenceRowDto[] | null>(null);
  // Only what the user changed, so a reload keeps unsaved choices.
  const [changes, setChanges] = useState<Record<string, EmailMode>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [reloadToken, setReloadToken] = useState(0);

  const load = useCallback(
    (signal: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      notificationService
        .getPreferences(signal)
        .then((data) => {
          if (signal.aborted) return;
          setRows(data);
          setRowErrors({});
          setSaveError(null);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (signal.aborted) return;
          setLoadError(getErrorMessage(err, i18n.t("errors.preferences", { ns: "notifications" })));
          setLoading(false);
        });
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, refreshKey, reloadToken]);

  const editableRows = useMemo(
    () => (rows ?? []).filter((row) => row.emailAllowed && !row.mandatory),
    [rows]
  );

  const dirty = editableRows.some((row) => (changes[row.type] ?? row.emailMode) !== row.emailMode);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const handleModeChange = (type: string, mode: EmailMode) => {
    setChanges((prev) => ({ ...prev, [type]: mode }));
    setRowErrors((prev) => {
      if (!(type in prev)) return prev;
      const next = { ...prev };
      delete next[type];
      return next;
    });
    if (saveError) setSaveError(null);
  };

  const handleSave = async () => {
    if (!rows || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    setRowErrors({});

    const payload = editableRows.map((row) => ({
      type: row.type,
      emailMode: changes[row.type] ?? row.emailMode
    }));

    try {
      const updated = await notificationService.putPreferences(payload);
      setRows(updated);
      setChanges({});
      toast.success(t("preferences.saved"));
    } catch (err: unknown) {
      const message = getErrorMessage(err, t("errors.savePreferences"));
      const fieldErrors = getFieldErrors(err);
      const nextRowErrors: Record<string, string> = {};
      const generalMessages: string[] = [];

      for (const fe of fieldErrors) {
        const match = /^preferences\[(\d+)\]\./.exec(fe.field);
        if (match) {
          const item = payload[Number(match[1])];
          if (item && !(item.type in nextRowErrors)) {
            nextRowErrors[item.type] = fe.message;
          }
        } else if (!generalMessages.includes(fe.message)) {
          generalMessages.push(fe.message);
        }
      }

      setRowErrors(nextRowErrors);
      setSaveError(generalMessages.length > 0 ? generalMessages.join(" ") : message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const columns: DetailColumn<NotificationPreferenceRowDto>[] = [
    {
      key: "notification",
      label: t("preferences.colNotification"),
      rowHeader: true,
      render: (row) => (
        <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            {row.title}
          </Typography>
          {row.mandatory && (
            <ToneBadge tone="info" wrap label={row.mandatoryReason ?? t("mandatory.yourSection")} />
          )}
        </Stack>
      )
    },
    {
      key: "inApp",
      label: t("preferences.colInApp"),
      render: () => (
        <>
          <MetaBadge locked label={t("preferences.alwaysOn")} />
          <Box component="span" sx={visuallyHidden}>
            {t("preferences.inAppRequired")}
          </Box>
        </>
      )
    },
    {
      key: "email",
      label: t("preferences.colEmail"),
      minWidth: 180,
      render: (row) => {
        if (!row.emailAllowed) {
          return (
            <Typography variant="body2" color="text.secondary">
              {t("preferences.inAppOnly")}
            </Typography>
          );
        }
        const labelId = `pref-email-label-${row.type}`;
        const errorText = rowErrors[row.type];
        return (
          <FormControl size="small" fullWidth error={Boolean(errorText)}>
            <InputLabel id={labelId} sx={visuallyHidden}>
              {t("preferences.emailLabel", { title: row.title })}
            </InputLabel>
            <Select
              labelId={labelId}
              value={row.mandatory ? row.emailMode : (changes[row.type] ?? row.emailMode)}
              disabled={row.mandatory || saving}
              onChange={(event) => handleModeChange(row.type, event.target.value as EmailMode)}
            >
              {EMAIL_MODE_OPTIONS.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </MenuItem>
              ))}
            </Select>
            {errorText && <FormHelperText>{errorText}</FormHelperText>}
          </FormControl>
        );
      }
    }
  ];

  return (
    <Box component="section" aria-label={t("preferences.aria")}>
      <SectionTitle>{t("preferences.title")}</SectionTitle>
      <Paper sx={{ p: 2.5, maxWidth: 760, mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t("preferences.intro")}
        </Typography>

        {loading && (
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", py: 2 }} role="status" aria-live="polite">
            <CircularProgress size={20} />
            <Typography variant="body2" color="text.secondary">
              {t("loading.preferences")}
            </Typography>
          </Stack>
        )}

        {!loading && loadError && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => setReloadToken((n) => n + 1)}>
                {t("actions.retry")}
              </Button>
            }
          >
            {loadError}
          </Alert>
        )}

        {!loading && !loadError && rows && rows.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {t("empty.noPreferenceTypes")}
          </Typography>
        )}

        {!loading && !loadError && rows && rows.length > 0 && (
          <>
            {saveError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {saveError}
              </Alert>
            )}

            <DetailTable
              label={t("preferences.tableLabel")}
              columns={columns}
              rows={rows}
              getRowId={(row) => row.type}
            />

            <Stack direction="row" sx={{ justifyContent: "flex-end", mt: 2 }}>
              <Button
                variant="contained"
                onClick={handleSave}
                disabled={saving || !dirty}
              >
                {saving ? t("actions.saving") : t("actions.savePreferences")}
              </Button>
            </Stack>
          </>
        )}
      </Paper>
    </Box>
  );
}
