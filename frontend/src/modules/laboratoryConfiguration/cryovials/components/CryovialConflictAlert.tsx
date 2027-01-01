import { Alert, Button } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { CryovialConflict } from "../useCryovialWindows";

export function CryovialConflictAlert({ conflict, onRetry }: { conflict: CryovialConflict; onRetry: () => void }) {
  const { t } = useTranslation("labConfig");
  if (conflict === "none") return null;
  return (
    <Alert
      severity={conflict === "reloaded" || conflict === "checking" ? "warning" : "error"}
      action={
        conflict === "reloadFailed"
          ? <Button color="inherit" size="small" onClick={onRetry}>{t("common:actions.retry")}</Button>
          : undefined
      }
    >
      {t(`cryovials.conflict.${conflict}`)}
    </Alert>
  );
}
