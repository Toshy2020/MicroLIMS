import { useEffect, useState } from "react";
import { Alert, Box, Button, Stack } from "@mui/material";
import { toast } from "sonner";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type ExpectedSample } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

export function ExpectedSamples({ onReceive, revision }: { onReceive: (row: ExpectedSample) => void; revision: number }) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [rows, setRows] = useState<ExpectedSample[]>([]);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    erpService.expectedSamples(page, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      if (result.length === 0 && page > 1) setPage(page - 1);
      else setRows(result);
    }).catch(failure => {
      if (abort.signal.aborted) return;
      const message = getErrorMessage(failure, t("erp.loadFailed"));
      setError(message);
      toast.error(message);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [page, revision, retry, t]);

  return <Stack spacing={1}>
    {error && <Alert severity="error" action={<Button onClick={() => setRetry(value => value + 1)}>{common("actions.retry")}</Button>}>{error}</Alert>}
    <RegisterTable rows={rows} loading={loading} getRowId={row => row.id} empty={{ title: t("erp.noExpected") }}
      columns={[
        { key: "inspectionLotNumber", label: t("erp.lot"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.inspectionLotNumber}</Box> },
        { key: "itemCode", label: t("erp.code"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.itemCode}</Box> },
        { key: "itemName", label: t("erp.name") },
        { key: "batchNumber", label: t("erp.batch"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.batchNumber}</Box> },
      ]}
      trailingCell={{ label: t("erp.actions"), render: row =>
        <Button disabled={loading || !!error} aria-label={t("erp.receiveLot", { lot: row.inspectionLotNumber })}
          onClick={() => onReceive(row)}>{t("erp.receive")}</Button> }} />
    <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
      <Button disabled={page === 1 || loading} onClick={() => setPage(page - 1)}>{t("erp.previous")}</Button>
      <Button disabled={rows.length < 25 || loading || !!error} onClick={() => setPage(page + 1)}>{t("erp.next")}</Button>
    </Stack>
  </Stack>;
}
