import type { Ref } from "react";
import { Alert, Box, Link, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";

export interface PasswordErrorItem {
  key: string;
  message: string;
  focus: () => void;
}

/** Shown when a refused submit leaves more than one field wrong: each line moves focus to its field. */
export function PasswordErrorSummary({ items, ref }: { items: PasswordErrorItem[]; ref?: Ref<HTMLDivElement> }) {
  const { t } = useTranslation("account");
  return (
    <Alert severity="error" role="alert" tabIndex={-1} ref={ref}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("passwordField.summaryTitle")}</Typography>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {items.map((item) => (
          <li key={item.key}>
            <Link component="button" type="button" color="inherit" onClick={item.focus} sx={{ textAlign: "start", py: 0.25 }}>
              {item.message}
            </Link>
          </li>
        ))}
      </Box>
    </Alert>
  );
}
