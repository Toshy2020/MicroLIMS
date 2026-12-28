import { useCallback, useEffect, useState } from "react";
import {
  Box,
  CircularProgress,
  Stack,
  Typography
} from "@mui/material";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { DetailTable, type DetailColumn } from "../../components/lab";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import {
  type EmailOutboxSummaryDto,
  notificationService
} from "../notifications/services/notificationService";
import { i18n, useTranslation } from "../../i18n";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });

// A label and its value, one per row of the summary table.
interface Fact { key: string; label: string; value: string | number }

export function EmailDeliveryCard() {
  const { t } = useTranslation("admin");
  const [summary, setSummary] = useState<EmailOutboxSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const load = useCallback((signal: AbortSignal) => {
    setLoading(true);
    setError(null);
    notificationService
      .getEmailOutboxSummary(signal)
      .then((data) => {
        if (signal.aborted) return;
        setSummary(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        setError(getErrorMessage(err, tl("emailDelivery.loadError")));
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, reloadToken]);

  const factColumns: DetailColumn<Fact>[] = [
    { key: "label", label: t("settings.setting"), rowHeader: true, render: (f) => f.label },
    { key: "value", label: t("common.value"), numeric: true, align: "start", render: (f) => f.value }
  ];

  const userColumns: DetailColumn<EmailOutboxSummaryDto["usersWithoutEmail"][number]>[] = [
    { key: "name", label: t("emailDelivery.name"), render: (u) => u.fullName },
    { key: "userId", label: t("emailDelivery.userId"), render: (u) => u.username },
    { key: "role", label: t("common.role"), render: (u) => u.roleName }
  ];

  return (
    <Box component="section" aria-label={t("emailDelivery.title")} sx={{ mb: 2 }}>
      <SectionTitle>{t("emailDelivery.title")}</SectionTitle>

      {loading && (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", py: 1 }} role="status" aria-live="polite">
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">
            {t("emailDelivery.loading")}
          </Typography>
        </Stack>
      )}

      {!loading && error && <LoadErrorAlert message={error} onRetry={() => setReloadToken((n) => n + 1)} />}

      {!loading && !error && summary && (
        <>
          <DetailTable
            label={t("emailDelivery.summary")}
            columns={factColumns}
            rows={[
              { key: "waiting", label: t("emailDelivery.waiting"), value: summary.waiting },
              { key: "failed", label: t("emailDelivery.failed"), value: summary.failed },
              { key: "lastSent", label: t("emailDelivery.lastSent"), value: summary.lastSentAt ? formatDateTimeWithTimeZone(summary.lastSentAt) : t("common.never") }
            ]}
            getRowId={(f) => f.key}
            hideHeader
            hover={false}
            sx={{ mb: 2 }}
          />

          <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
            {t("emailDelivery.noEmailTitle")}
          </Typography>

          {summary.usersWithoutEmail.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("emailDelivery.allHaveEmail")}
            </Typography>
          ) : (
            <DetailTable
              label={t("emailDelivery.noEmailTitle")}
              columns={userColumns}
              rows={summary.usersWithoutEmail}
              getRowId={(u) => u.id}
              hover={false}
            />
          )}
        </>
      )}
    </Box>
  );
}
