import { useCallback, useEffect, useId, useState } from "react";
import axios from "axios";
import {
  Alert, Box, Button, Checkbox, FormControlLabel, Paper, Skeleton, Stack, TextField, Typography, useTheme
} from "@mui/material";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import { toast } from "sonner";
import { useHasPermission } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { EmptyState, FormDialog } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { laboratorySectionService, type LaboratorySection } from "../../../services/laboratorySectionService";
import {
  NEAR_EXPIRY_DAYS_MAX,
  NEAR_EXPIRY_DAYS_MIN,
  reviewSettingsService,
  type ReviewSettingsDto
} from "../../../services/reviewSettingsService";
import { getErrorMessage } from "../../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";

interface Row {
  section: LaboratorySection;
  settings: ReviewSettingsDto | null;
  failed: boolean;
}

function isConflict(err: unknown): boolean {
  return (axios.isAxiosError(err) ? err.response?.status : (err as { response?: { status?: number } } | null)?.response?.status) === 409;
}

// Per-section review settings for the Section Head: how many days before expiry a material counts as "near
// expiry" in the review exception list. Empty (Off) turns the near-expiry exception off for that section.
export function ReviewSettingsCard() {
  const { t } = useTranslation("dashboard");
  const theme = useTheme();
  const headingId = useId();
  const canConfigure = useHasPermission(PERMISSIONS.REVIEW_CONFIGURE);

  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [editing, setEditing] = useState<Row | null>(null);
  const [off, setOff] = useState(false);
  const [days, setDays] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  useEffect(() => {
    if (!canConfigure) return;
    const controller = new AbortController();
    setLoadError(null);
    (async () => {
      try {
        const sections = await laboratorySectionService.getMySections(controller.signal);
        const loaded = await Promise.all(sections.map(async (section): Promise<Row> => {
          try {
            return { section, settings: await reviewSettingsService.get(section.sectionId, controller.signal), failed: false };
          } catch (err) {
            if (controller.signal.aborted || axios.isCancel(err)) throw err;
            return { section, settings: null, failed: true };
          }
        }));
        if (!controller.signal.aborted) setRows(loaded);
      } catch (err) {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setLoadError(getErrorMessage(err, t("reviewSettings.loadFailed")));
      }
    })();
    return () => controller.abort();
  }, [canConfigure, reloadKey, t]);

  const startEdit = useCallback((row: Row) => {
    setEditing(row);
    setOff(row.settings?.nearExpiryDays == null);
    setDays(row.settings?.nearExpiryDays == null ? "" : String(row.settings.nearExpiryDays));
    setFieldError(null);
    setFormError(null);
    setStale(false);
  }, []);

  if (!canConfigure) return null;

  const originalDays = editing?.settings?.nearExpiryDays ?? null;
  const dirty = editing != null && (off ? originalDays !== null : days !== (originalDays == null ? "" : String(originalDays)));

  const closeEditor = () => {
    setEditing(null);
    setConfirmingDiscard(false);
  };
  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmingDiscard(true);
    else closeEditor();
  };

  const submit = async () => {
    if (!editing) return;
    setFormError(null);
    let value: number | null = null;
    if (!off) {
      const parsed = Number(days);
      if (days.trim() === "" || !Number.isInteger(parsed) || parsed < NEAR_EXPIRY_DAYS_MIN || parsed > NEAR_EXPIRY_DAYS_MAX) {
        setFieldError(t("reviewSettings.rangeError", { min: NEAR_EXPIRY_DAYS_MIN, max: NEAR_EXPIRY_DAYS_MAX }));
        return;
      }
      value = parsed;
    }
    setFieldError(null);
    setSaving(true);
    try {
      const saved = await reviewSettingsService.setNearExpiryDays(editing.section.sectionId, value, editing.settings?.version ?? 0);
      setRows((previous) => previous && previous.map((r) =>
        r.section.sectionId === saved.sectionId ? { ...r, settings: saved, failed: false } : r));
      toast.success(t("reviewSettings.saved", { section: editing.section.sectionName }));
      closeEditor();
    } catch (err) {
      // What the reviewer typed stays in the form.
      if (isConflict(err)) {
        setStale(true);
        setFormError(getErrorMessage(err, t("reviewSettings.conflict")));
      } else {
        setFormError(getErrorMessage(err, t("reviewSettings.saveFailed")));
      }
    } finally {
      setSaving(false);
    }
  };

  // After a conflict: read the section's current settings and show them in the form.
  const reloadEditing = async () => {
    if (!editing) return;
    try {
      const fresh = await reviewSettingsService.get(editing.section.sectionId);
      const row: Row = { ...editing, settings: fresh, failed: false };
      setRows((previous) => previous && previous.map((r) => (r.section.sectionId === fresh.sectionId ? row : r)));
      startEdit(row);
    } catch (err) {
      setFormError(getErrorMessage(err, t("reviewSettings.loadFailed")));
    }
  };

  return (
    <Paper component="section" aria-labelledby={headingId} sx={{ p: 2 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.75 }}>
        <FactCheckOutlinedIcon sx={{ color: theme.palette.primary.main }} aria-hidden />
        <Typography id={headingId} component="h2" sx={{ fontSize: 15, fontWeight: 700, color: theme.palette.primary.main }}>
          {t("reviewSettings.heading")}
        </Typography>
      </Box>
      <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 2 }}>{t("reviewSettings.intro")}</Typography>

      {rows === null && !loadError && (
        <Stack spacing={1} aria-busy="true" data-testid="review-settings-loading">
          <Skeleton variant="rounded" height={56} />
          <Skeleton variant="rounded" height={56} />
        </Stack>
      )}
      {loadError && rows === null && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => setReloadKey((k) => k + 1)}>{t("reviewSettings.retry")}</Button>}>
          {loadError}
        </Alert>
      )}
      {rows !== null && rows.length === 0 && (
        <EmptyState title={t("reviewSettings.emptyTitle")} description={t("reviewSettings.emptyBody")} />
      )}
      {rows !== null && rows.length > 0 && (
        <Stack component="ul" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.map((row) => (
            <Box
              component="li"
              key={row.section.sectionId}
              sx={{
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, px: 1.5, py: 1.25,
                border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "background.default"
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{row.section.sectionName}</Typography>
                <Typography sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                  {row.failed
                    ? t("reviewSettings.rowFailed")
                    : row.settings?.nearExpiryDays == null
                    ? t("reviewSettings.valueOff")
                    : t("reviewSettings.valueDays", { days: row.settings.nearExpiryDays })}
                </Typography>
                {row.settings?.updatedAtUtc && (
                  <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                    {t("reviewSettings.lastChanged", { name: row.settings.updatedByName ?? "-" })}{" "}
                    <Ltr>{formatDateTimeWithTimeZone(row.settings.updatedAtUtc)}</Ltr>
                  </Typography>
                )}
              </Box>
              <Button
                variant="outlined"
                size="small"
                disabled={row.failed}
                onClick={() => startEdit(row)}
                aria-label={t("reviewSettings.editAria", { section: row.section.sectionName })}
                sx={{ minHeight: 32 }}
              >
                {t("reviewSettings.edit")}
              </Button>
            </Box>
          ))}
        </Stack>
      )}

      <FormDialog
        open={editing !== null}
        title={t("reviewSettings.dialogTitle", { section: editing?.section.sectionName ?? "" })}
        onClose={requestClose}
        onSubmit={submit}
        submitLabel={t("reviewSettings.save")}
        submitting={saving}
        submitDisabled={stale}
        error={formError}
      >
        <Typography sx={{ fontSize: 13 }}>{t("reviewSettings.dialogIntro")}</Typography>
        <FormControlLabel
          control={<Checkbox checked={off} onChange={(event) => { setOff(event.target.checked); setFieldError(null); }} />}
          label={t("reviewSettings.off")}
        />
        <TextField
          label={t("reviewSettings.daysLabel")}
          type="number"
          value={days}
          disabled={off}
          required={!off}
          onChange={(event) => { setDays(event.target.value); setFieldError(null); }}
          error={fieldError !== null}
          helperText={fieldError ?? t("reviewSettings.daysHelp", { min: NEAR_EXPIRY_DAYS_MIN, max: NEAR_EXPIRY_DAYS_MAX })}
          slotProps={{ htmlInput: { min: NEAR_EXPIRY_DAYS_MIN, max: NEAR_EXPIRY_DAYS_MAX, step: 1, dir: "ltr" } }}
        />
        {stale && (
          <Box>
            <Button variant="outlined" size="small" onClick={() => void reloadEditing()}>
              {t("reviewSettings.reload")}
            </Button>
          </Box>
        )}
      </FormDialog>

      <ConfirmationDialog
        open={confirmingDiscard}
        destructive
        title={t("reviewSettings.discardTitle")}
        message={t("reviewSettings.discardMessage")}
        confirmText={t("reviewSettings.discardConfirm")}
        onCancel={() => setConfirmingDiscard(false)}
        onConfirm={closeEditor}
      />
    </Paper>
  );
}
