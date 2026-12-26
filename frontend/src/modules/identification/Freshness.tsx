import { Alert, Button, LinearProgress } from "@mui/material";
import { useTranslation } from "../../i18n";

// Says that the rows or facts below are being read again, or that reading them again failed.
export function Freshness({ read }: { read: { data?: unknown; error?: unknown; loading: boolean; retry: () => void } }) {
  const { t } = useTranslation("identification");
  if (read.data === undefined) return null;
  if (read.loading) return <LinearProgress aria-label={t("refreshing")} />;
  return read.error ? (
    <Alert severity="warning" action={<Button color="inherit" onClick={read.retry}>{t("retry")}</Button>}>
      {t("notRefreshed")}
    </Alert>
  ) : null;
}
