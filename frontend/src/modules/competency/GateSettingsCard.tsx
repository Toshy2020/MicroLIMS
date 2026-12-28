import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import { toast } from "sonner";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge } from "../../components/StatusBadge";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useTranslation } from "../../i18n";
import {
  competencyService,
  type CompetencySettingDto,
  type GateImpactDto
} from "../../services/competencyService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";

export interface GateSettingsCardProps {
  sectionId: number;
  sectionName?: string;
  onChanged?: (setting: CompetencySettingDto) => void;
  onLoadError?: (failed: boolean) => void;
}

export function GateSettingsCard({ sectionId, sectionName, onChanged, onLoadError }: GateSettingsCardProps) {
  const { t } = useTranslation("competency");
  const [setting, setSetting] = useState<CompetencySettingDto | null>(null);
  const [impact, setImpact] = useState<GateImpactDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [impactLoading, setImpactLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [signingOpen, setSigningOpen] = useState(false);
  const meaning = useSignatureMeaning(signingOpen ? "CompetencyGateChanged" : null);
  const [reason, setReason] = useState("");
  const [reminderInput, setReminderInput] = useState("");
  const [reminderSaving, setReminderSaving] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      setImpactError(null);
      try {
        const loaded = await competencyService.getSettings(sectionId, signal);
        if (signal?.aborted) return;
        setSetting(loaded);
        setReminderInput(loaded.reminderDaysBeforeExpiry != null ? String(loaded.reminderDaysBeforeExpiry) : "");
        setReminderError(null);
        onLoadError?.(false);

        if (!loaded.gateEnabled) {
          setImpactLoading(true);
          try {
            const impactRes = await competencyService.getImpact(sectionId, signal);
            if (!signal?.aborted) setImpact(impactRes);
          } catch (err: unknown) {
            if (!signal?.aborted) {
              setImpact(null);
              setImpactError(getErrorMessage(err, t("gate.impactError")));
            }
          } finally {
            if (!signal?.aborted) setImpactLoading(false);
          }
        } else {
          setImpact(null);
        }
      } catch (err: unknown) {
        if (signal?.aborted) return;
        setError(getErrorMessage(err, t("gate.loadError")));
        onLoadError?.(true);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [sectionId, onLoadError, t]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const handleConfirmGate = async (password: string) => {
    if (!setting) return;
    const nextEnabled = !setting.gateEnabled;
    const updated = await competencyService.setGate(sectionId, {
      enabled: nextEnabled,
      reason: reason.trim(),
      password,
      expectedVersion: setting.version
    });
    setSetting(updated);
    setReason("");
    setSigningOpen(false);
    toast.success(nextEnabled ? t("gate.enabledToast") : t("gate.disabledToast"));
    onChanged?.(updated);
    if (!updated.gateEnabled) {
      void loadData();
    } else {
      setImpact(null);
    }
  };

  const handleSaveReminder = async () => {
    if (!setting) return;
    const trimmed = reminderInput.trim();
    let parsed: number | null = null;
    if (trimmed !== "") {
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1 || n > 365) {
        setReminderError(t("gate.reminderDaysInvalid"));
        return;
      }
      parsed = n;
    }
    setReminderError(null);
    setReminderSaving(true);
    try {
      const updated = await competencyService.setReminderDays(sectionId, {
        reminderDaysBeforeExpiry: parsed,
        expectedVersion: setting.version
      });
      setSetting(updated);
      setReminderInput(updated.reminderDaysBeforeExpiry != null ? String(updated.reminderDaysBeforeExpiry) : "");
      toast.success(t("gate.reminderSavedToast"));
      onChanged?.(updated);
    } catch (err: unknown) {
      setReminderError(getErrorMessage(err, t("gate.reminderSaveError")));
    } finally {
      setReminderSaving(false);
    }
  };

  const handleOpenGateDialog = async () => {
    if (!setting) return;
    if (!setting.gateEnabled) {
      setImpactLoading(true);
      setImpactError(null);
      try {
        const freshImpact = await competencyService.getImpact(sectionId);
        setImpact(freshImpact);
      } catch (err: unknown) {
        setImpact(null);
        setImpactError(getErrorMessage(err, t("gate.impactError")));
        return;
      } finally {
        setImpactLoading(false);
      }
    }
    setSigningOpen(true);
  };

  if (loading) {
    return (
      <Card variant="outlined">
        <CardContent sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <CircularProgress size={20} />
          <Typography variant="body2" color="text.secondary">
            {t("gate.impactLoading")}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  if (error || !setting) {
    return error ? (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => void loadData()}>
            {t("common:actions.retry")}
          </Button>
        }
      >
        {error}
      </Alert>
    ) : null;
  }

  const nextEnabled = !setting.gateEnabled;
  const enableBlocked = !setting.gateEnabled && (impactLoading || Boolean(impactError) || !impact);

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={1.5}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              <SectionTitle>{t("gate.title")}</SectionTitle>
              <StatusBadge
                status={setting.gateEnabled ? "Active" : "Inactive"}
                label={setting.gateEnabled ? t("gate.enabled") : t("gate.disabled")}
              />
            </Box>
            <Button
              variant={setting.gateEnabled ? "outlined" : "contained"}
              color={setting.gateEnabled ? "warning" : "primary"}
              disabled={enableBlocked}
              onClick={() => void handleOpenGateDialog()}
            >
              {setting.gateEnabled ? t("gate.disableButton") : t("gate.enableButton")}
            </Button>
          </Box>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ color: "text.secondary", fontSize: 13 }}>
            <Typography variant="caption" color="text.secondary">
              {setting.reminderDaysBeforeExpiry != null
                ? t("gate.reminderDays", { days: setting.reminderDaysBeforeExpiry })
                : t("gate.noReminder")}
            </Typography>
            {setting.changedByName && setting.changedAt && (
              <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                {t("gate.lastChanged", {
                  name: setting.changedByName,
                  date: formatDateTimeWithTimeZone(setting.changedAt)
                })}
              </Typography>
            )}
          </Stack>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
            <TextField
              size="small"
              type="number"
              label={t("gate.reminderDaysLabel")}
              placeholder={t("gate.reminderDaysPlaceholder")}
              value={reminderInput}
              onChange={(e) => setReminderInput(e.target.value)}
              error={Boolean(reminderError)}
              helperText={reminderError ?? undefined}
              slotProps={{ htmlInput: { min: 1, max: 365 } }}
              sx={{ minWidth: 240 }}
            />
            <Button
              variant="outlined"
              size="small"
              disabled={reminderSaving}
              onClick={() => void handleSaveReminder()}
              sx={{ mt: { sm: 0.5 } }}
            >
              {t("gate.saveReminderButton")}
            </Button>
          </Stack>

          {!setting.gateEnabled && (
            <Box aria-live="polite">
              {impactLoading ? (
                <Typography variant="caption" color="text.secondary">
                  {t("gate.impactLoading")}
                </Typography>
              ) : impactError ? (
                <Alert severity="warning">{impactError}</Alert>
              ) : impact ? (
                <Alert severity={impact.totalRefusedOrders > 0 ? "warning" : "info"}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                    {t("gate.impactTitle")}
                  </Typography>
                  {impact.totalRefusedOrders === 0 ? (
                    <Typography variant="body2">{t("gate.impactNone")}</Typography>
                  ) : (
                    <Stack spacing={1}>
                      <Typography variant="body2">
                        {t("gate.impactSummary", { count: impact.totalRefusedOrders })}
                      </Typography>
                      {impact.analysts.map((analyst) => (
                        <Box key={analyst.analystUserId}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {analyst.analystName}
                          </Typography>
                          {analyst.orders.map((order) => (
                            <Typography key={order.testOrderId} variant="caption" sx={{ display: "block", pl: 1.5 }}>
                              {t("gate.impactOrder", {
                                sample: order.sampleReference,
                                test: order.testCode
                              })}
                              {": "}
                              {order.reasons.map((r) => r.text).join(" ")}
                            </Typography>
                          ))}
                        </Box>
                      ))}
                    </Stack>
                  )}
                </Alert>
              ) : null}
            </Box>
          )}
        </Stack>
      </CardContent>

      <SignatureDialog
        open={signingOpen}
        stepName={nextEnabled ? t("gate.enableButton") : t("gate.disableButton")}
        confirmLabel={nextEnabled ? t("signature.enableGateConfirm") : t("signature.disableGateConfirm")}
        confirmColor={nextEnabled ? "primary" : "error"}
        details={{
          facts: [
            ...(sectionName ? [{ label: t("matrix.sectionLabel"), value: sectionName }] : []),
            { label: t("signature.settingLabel"), value: t("gate.title") },
            {
              label: t("signature.changeLabel"),
              value: `${setting.gateEnabled ? t("gate.enabled") : t("gate.disabled")} → ${nextEnabled ? t("gate.enabled") : t("gate.disabled")}`
            },
            ...(nextEnabled && impact
              ? [{ label: t("signature.blockedOrdersLabel"), value: String(impact.totalRefusedOrders) }]
              : [])
          ]
        }}
        showComment
        commentRequired
        commentLabel={t("gate.reasonLabel")}
        comment={reason}
        onCommentChange={setReason}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => {
          setReason("");
          setSigningOpen(false);
        }}
        onConfirm={handleConfirmGate}
      />
    </Card>
  );
}
