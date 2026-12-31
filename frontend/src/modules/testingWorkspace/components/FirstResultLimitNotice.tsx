import { Alert, Box, Typography } from "@mui/material";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import type { FirstResultLimitRow } from "../types/testWorkflowTypes";

// A retest is judged against the limit of the first result. The server sends that limit; show it
// before the result is entered, because it may differ from the limit configured now.
export function FirstResultLimitNotice({ rows }: { rows?: FirstResultLimitRow[] | null }) {
  const { t } = useTranslation("testingWorkspace");
  if (!rows?.length) return null;

  return (
    <Alert severity="info" sx={{ mb: 2 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t("locationGrid.panel.firstResultLimit")}
      </Typography>
      {rows.map((row, index) => (
        <Box key={index} sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.5, fontVariantNumeric: "tabular-nums" }}>
          {row.parameterName && <Ltr>{row.parameterName}</Ltr>}
          {row.specification && <Ltr>{row.specification}</Ltr>}
          {row.alertLimit && <span>{t("locationGrid.panel.firstResultAlert", { value: row.alertLimit })}</span>}
          {row.actionLimit && <span>{t("locationGrid.panel.firstResultAction", { value: row.actionLimit })}</span>}
        </Box>
      ))}
    </Alert>
  );
}
