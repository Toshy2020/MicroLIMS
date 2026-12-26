import { useEffect, useState } from "react";
import { Alert, Box, Button, Stack } from "@mui/material";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type ExpectedSample, type ExpectedSamplePage } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

export function ExpectedSamples({ onReceive, revision }: { onReceive: (row: ExpectedSample) => void; revision: number }) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [data, setData] = useState<ExpectedSamplePage>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    erpService.expectedSamples(page, pageSize, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      // The last lot on a later page was received: show the page that still has lots.
      if (result.items.length === 0 && page > 1) setPage(Math.max(1, Math.min(page - 1, result.totalPages)));
      else setData(result);
    }).catch(failure => {
      if (!abort.signal.aborted) setError(getErrorMessage(failure, t("erp.loadFailed")));
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [page, pageSize, revision, retry, t]);

  const rows = data?.items ?? [];

  return <Stack spacing={1}>
    {error && <Alert severity="error" action={<Button onClick={() => setRetry(value => value + 1)}>{common("actions.retry")}</Button>}>{error}</Alert>}
    <RegisterTable rows={rows} loading={loading && rows.length === 0} getRowId={row => row.id} empty={{ title: t("erp.noExpected") }}
      label={t("erp.expected")}
      serverPaged={{
        totalCount: data?.totalCount ?? 0, page: data ? data.page - 1 : 0, pageSize,
        onPageChange: next => setPage(next + 1),
        onPageSizeChange: size => { setPageSize(size); setPage(1); },
      }}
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
  </Stack>;
}
