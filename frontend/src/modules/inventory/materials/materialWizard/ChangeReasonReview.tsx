import { Alert, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";

interface Props {
  value: string;
  onChange: (value: string) => void;
  // True once a save was tried without a reason.
  missing: boolean;
  released: boolean;
}

/** The end of the review step when a received lot is edited: every edit is kept with its reason. */
export function ChangeReasonReview({ value, onChange, missing, released }: Props) {
  const { t } = useTranslation("inventory");
  const error = missing && !value.trim();
  return (
    <Stack spacing={2}>
      {released && <Alert severity="info">{t("wizard.reason.released")}</Alert>}
      <TextField
        label={t("wizard.reason.label")}
        name="changeReason"
        required
        multiline
        minRows={2}
        fullWidth
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={error}
        helperText={error ? t("wizard.reason.required") : t("wizard.reason.hint")}
        slotProps={{ htmlInput: { maxLength: 500 } }}
      />
    </Stack>
  );
}
