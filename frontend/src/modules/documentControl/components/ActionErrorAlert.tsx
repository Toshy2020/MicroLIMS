import { Alert, Button } from "@mui/material";
import { useTranslation } from "../../../i18n";
import type { DocumentActionError } from "../documentActionError";

interface Props {
  failure: DocumentActionError | null;
  // Loads the record again; what the user typed stays in the window.
  onReload?: () => void;
}

export function ActionErrorAlert({ failure, onReload }: Props) {
  const { t } = useTranslation("documentControl");
  if (!failure) return null;
  return (
    <Alert
      severity="error"
      action={failure.conflict && onReload ? (
        <Button type="button" color="inherit" size="small" onClick={onReload} sx={{ minHeight: { xs: 44, sm: 30 } }}>
          {t("window.reload")}
        </Button>
      ) : undefined}
    >
      {failure.conflict ? t("window.changedByOther", { message: failure.message }) : failure.message}
    </Alert>
  );
}
