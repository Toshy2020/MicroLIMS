import { useCallback, useState, type FormEvent } from "react";
import { Button, Stack, TableCell, TextField } from "@mui/material";
import { CsvExportButton } from "../../components/lab/CsvExportButton";
import { LabPage } from "../../components/lab/LabPage";
import { useTranslation } from "../../i18n";
import { publicApiService } from "../../services/publicApiService";
import { Overflow, Register, useCursor, useRows } from "./AdminControls";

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

  return <LabPage title={t("accessLog")} filters={<Stack component="form" onSubmit={filter} direction="row" spacing={1}>
    <TextField label={t("accountId")} type="number" value={input} onChange={e => setInput(e.target.value)}
      slotProps={{ htmlInput: { min: 1, max: 2147483647, step: 1 } }} />
    <Button type="submit" variant="outlined">{t("applyFilters")}</Button>
    <CsvExportButton loading={data.loading} exportCsv={() => publicApiService.exportAccessLogCsv(clientId)} />
  </Stack>}>
    <Register {...page} data={data} onRetry={() => setRevision(i => i + 1)}
      columns={["timeUtc", "accountId", "keyPrefix", "request", "query", "status", "resultCount", "duration", "ip", "correlation"].map(key => t(key))}
      cells={entry => <>
        <TableCell>{entry.occurredAtUtc}</TableCell>
        <TableCell><Overflow mono value={String(entry.clientId)} /></TableCell>
        <TableCell><Overflow mono value={entry.keyPrefix} /></TableCell>
        <TableCell><Overflow mono value={`${entry.method} ${entry.path}`} /></TableCell>
        <TableCell><Overflow mono value={entry.queryParamsJson ?? ""} /></TableCell>
        <TableCell>{entry.statusCode}</TableCell><TableCell>{entry.resultCount}</TableCell><TableCell>{entry.durationMs}</TableCell>
        <TableCell><Overflow mono value={entry.clientIp ?? ""} /></TableCell>
        <TableCell><Overflow mono value={entry.correlationId ?? ""} /></TableCell>
      </>} />
  </LabPage>;
}
