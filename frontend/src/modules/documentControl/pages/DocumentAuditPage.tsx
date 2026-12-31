import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { DateField } from "../../../components/DateField";
import { LabPage, RegisterTable } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { AuditChanges, AuditDetails } from "../components/AuditChanges";
import { AuditRecord, auditActor, auditColumns } from "../components/auditColumns";
import { actionText, categoryText } from "../auditWords";
import { phoneTarget } from "../documentControlStyles";
import { documentControlService } from "../services/documentControlService";
import type { AuditActionCategory, DocumentAuditItemDto } from "../types/documentControlTypes";

// The categories the server writes for document control events.
const CATEGORIES: AuditActionCategory[] = ["Document", "Review", "Approval", "Training", "Configuration", "Security", "Other"];
const PAGE_SIZES = [10, 20, 50, 100];
// The server writes at most this many rows into one export file.
const EXPORT_ROWS = 5000;

export function DocumentAuditPage() {
  const { t } = useTranslation("documentControl");
  // The filters are in the address: a view can be linked and survives a reload.
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const category = CATEGORIES.find((c) => c === params.get("category")) ?? "";
  const day = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(params.get(key) ?? "") ? (params.get(key) as string) : "");
  const from = day("from");
  const to = day("to");
  const page = Math.max(0, Number(params.get("page") ?? 1) - 1 || 0);
  const pageSize = PAGE_SIZES.includes(Number(params.get("size"))) ? Number(params.get("size")) : 20;

  // Another filter starts again on the first page.
  const setFilter = (key: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    }, { replace: true });

  const [logs, setLogs] = useState<DocumentAuditItemDto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exported, setExported] = useState(false);

  const filter = useCallback(() => ({
    searchTerm: search.trim() || undefined,
    actionCategory: category || undefined,
    dateFrom: from || undefined,
    // A plain day: the server includes the whole of it.
    dateTo: to || undefined
  }), [search, category, from, to]);

  const loadRef = useRef(0);
  const load = useCallback(async () => {
    // A late answer for filters since changed must not replace the newer rows.
    const ticket = ++loadRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await documentControlService.searchAudit({ ...filter(), page: page + 1, pageSize });
      if (ticket !== loadRef.current) return;
      setLogs(res.items);
      setTotalCount(res.totalCount);
    } catch (err: unknown) {
      if (ticket !== loadRef.current) return;
      setLogs([]);
      setTotalCount(null);
      setError(serverMessage(err) ?? getErrorMessage(err, t("audit.loadError")));
    } finally {
      if (ticket === loadRef.current) setLoading(false);
    }
  }, [filter, page, pageSize, t]);

  useEffect(() => { void load(); }, [load]);

  const handleExport = async () => {
    setExporting(true);
    setExported(false);
    try {
      await documentControlService.exportAuditCsv(filter());
      setExported(true);
      void load(); // the export is an audited event of its own
    } catch (err: unknown) {
      toast.error(t("audit.exportError", { error: serverMessage(err) ?? getErrorMessage(err, t("common.unknownError")) }), { duration: Infinity });
    } finally {
      setExporting(false);
    }
  };

  const filtered = !!(search || category || from || to);

  return (
    <LabPage
      title={t("audit.title")}
      subtitle={t("audit.subtitle")}
      actions={
        <Button type="button" variant="contained" onClick={() => void handleExport()} disabled={exporting || loading} sx={phoneTarget}>
          {exporting ? t("audit.exporting") : (totalCount ?? 0) > EXPORT_ROWS ? t("audit.exportFirst") : t("audit.exportCsv")}
        </Button>
      }
    >
      {exported && <Alert severity="success" onClose={() => setExported(false)}>{t("audit.exportSuccess")}</Alert>}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: { sm: "center" } }}>
          <TextField size="small" label={t("audit.filters.search")} value={search} onChange={(e) => setFilter("search", e.target.value)}
            sx={{ minWidth: { sm: 260 } }} />
          <TextField select size="small" label={t("audit.filters.category")} value={category} onChange={(e) => setFilter("category", e.target.value)}
            sx={{ minWidth: 180 }}>
            <MenuItem value="">{t("audit.filters.allCategories")}</MenuItem>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{categoryText(c, t)}</MenuItem>)}
          </TextField>
          <DateField label={t("audit.filters.from")} value={from} onChange={(v) => setFilter("from", v)} max={to} />
          <DateField label={t("audit.filters.to")} value={to} onChange={(v) => setFilter("to", v)} min={from} />
          <Button type="button" color="inherit" disabled={!filtered} onClick={() => setParams({}, { replace: true })} sx={phoneTarget}>
            {t("audit.filters.reset")}
          </Button>
        </Stack>
      </Paper>

      <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>
        {totalCount === null ? "" : `${t("audit.matching", { count: totalCount })} ${t("audit.exportLimit")}`}
      </Typography>

      {error ? (
        <LoadErrorAlert message={error} onRetry={() => void load()} />
      ) : (
        <RegisterTable
          columns={auditColumns(t, { record: true })}
          rows={logs}
          getRowId={(log) => log.id}
          loading={loading}
          label={t("audit.title")}
          empty={{ title: t("audit.empty") }}
          serverPaged={{
            totalCount: totalCount ?? 0,
            page,
            pageSize,
            pageSizeOptions: PAGE_SIZES,
            onPageChange: (next) => setFilter("page", next > 0 ? String(next + 1) : ""),
            onPageSizeChange: (size) => setFilter("size", String(size))
          }}
          renderPhoneCard={(log) => (
            <Stack spacing={0.25}>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>{formatUtcDateTime(log.timestamp)} · {auditActor(log, t)}</Typography>
              <AuditRecord log={log} />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
              <Typography variant="body2">{log.reason || "—"}</Typography>
              <AuditChanges changes={log.changes} />
              <AuditDetails log={log} />
            </Stack>
          )}
        />
      )}
    </LabPage>
  );
}
