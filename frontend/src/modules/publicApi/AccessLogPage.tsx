import { useCallback, useState, type FormEvent } from "react";
import { Button, Stack, TextField } from "@mui/material";
import { CsvExportButton } from "../../components/lab/CsvExportButton";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { LabPage } from "../../components/lab/LabPage";
import { useRows } from "../../hooks/useRows";
import { useTranslation } from "../../i18n";
import { publicApiService, type AccessEntry } from "../../services/publicApiService";
import { CursorPager, Overflow, useCursor, utcTime } from "./AdminControls";

export function AccessLogPage() {
  const { t } = useTranslation("publicApi");
  const page = useCursor();
  const { cursor } = page;
  const [input, setInput] = useState("");
  const [clientId, setClientId] = useState<number>();
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal: AbortSignal) => publicApiService.accessLog(clientId, cursor, signal), [clientId, cursor]);
  const data = useRows(load, revision);

  function filter(event: FormEvent) {
    event.preventDefault();
    page.reset();
    setClientId(input ? Number(input) : undefined);
    setRevision(i => i + 1);
  }

  const columns: DetailColumn<AccessEntry>[] = [
    { key: "timeUtc", label: t("timeUtc"), render: entry =>
      <span style={{ whiteSpace: "nowrap" }}>{utcTime(entry.occurredAtUtc, { seconds: true })}</span> },
    { key: "accountId", label: t("accountId"), render: entry => <Overflow mono value={String(entry.clientId)} /> },
    { key: "keyPrefix", label: t("keyPrefix"), render: entry => <Overflow mono value={entry.keyPrefix} /> },
    { key: "request", label: t("request"), render: entry => <Overflow mono value={`${entry.method} ${entry.path}`} /> },
    { key: "query", label: t("query"), render: entry => <Overflow mono value={entry.queryParamsJson ?? ""} /> },
    { key: "status", label: t("status"), render: entry => entry.statusCode },
    { key: "resultCount", label: t("resultCount"), render: entry => entry.resultCount ?? "—" },
    { key: "duration", label: t("duration"), render: entry => entry.durationMs },
    { key: "ip", label: t("ip"), render: entry => <Overflow mono value={entry.clientIp ?? ""} /> },
    { key: "correlation", label: t("correlation"), render: entry => <Overflow mono value={entry.correlationId ?? ""} /> },
  ];

  return <LabPage title={t("accessLog")} filters={<Stack component="form" onSubmit={filter}
    direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: "flex-start" }}>
    <TextField label={t("accountId")} type="number" value={input} onChange={e => setInput(e.target.value)}
      slotProps={{ htmlInput: { min: 1, max: 2147483647, step: 1 } }} />
    <Button type="submit" variant="outlined">{t("applyFilters")}</Button>
    <CsvExportButton loading={data.loading} exportCsv={() => publicApiService.exportAccessLogCsv(clientId)} />
  </Stack>}>
    <Stack spacing={1}>
      <DetailTable label={t("accessLog")} columns={columns} rows={data.rows} getRowId={row => row.id} loading={data.loading}
        error={data.error} onRetry={() => setRevision(i => i + 1)} emptyTitle={t("empty")}
        sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }} />
      <CursorPager {...page} data={data} />
    </Stack>
  </LabPage>;
}
