import { useId, useState } from "react";
import { Button, Stack, Typography } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../i18n";
import { getErrorMessage } from "../../utils/errorMessage";

export function CsvExportButton({ loading, exportCsv }: {
  loading: boolean;
  exportCsv: () => Promise<void>;
}) {
  const { t } = useTranslation("common");
  const statusId = useId();
  const [exporting, setExporting] = useState(false);
  const status = exporting ? t("csvExport.exporting") : loading ? t("csvExport.loading") : "";

  async function handleExport() {
    setExporting(true);
    try {
      await exportCsv();
    } catch (error) {
      toast.error(getErrorMessage(error, t("csvExport.failed")));
    } finally {
      setExporting(false);
    }
  }

  return (
    <Stack spacing={0.5} sx={{ alignItems: "flex-start" }}>
      <Button type="button" variant="outlined" disabled={loading || exporting}
        aria-describedby={status ? statusId : undefined} onClick={handleExport}>
        {t("csvExport.label")}
      </Button>
      <Typography id={statusId} role="status" variant="caption" color="text.secondary">{status}</Typography>
    </Stack>
  );
}
