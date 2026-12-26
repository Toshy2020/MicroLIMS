import { useEffect, useState } from "react";
import { Box, Drawer, IconButton, LinearProgress, Stack, TablePagination, Typography } from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../components/lab/DetailTable";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import CloseIcon from "@mui/icons-material/Close";
import type { KpiRecord, KpiRecordPage } from "../types/kpiTypes";
import { formatKpiValue } from "../utils/kpiFormat";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";

const PAGE_SIZE = 50;

interface KpiRecordsDrawerProps {
  title: string;
  onClose(): void;
  // Memoised by the caller (it changes only when a different figure is chosen).
  load(page: number, pageSize: number): Promise<KpiRecordPage>;
}

// The records behind one figure. The parent mounts this only while a figure is
// selected, so choosing another figure starts again on page 1.
export function KpiRecordsDrawer({ title, onClose, load }: KpiRecordsDrawerProps) {
  const { t } = useTranslation("kpi");
  const [page, setPage] = useState(0); // 0-based for TablePagination; the server pages from 1
  const [data, setData] = useState<KpiRecordPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    load(page + 1, PAGE_SIZE)
      .then((d) => { if (live) setData(d); })
      .catch((e: unknown) => {
        if (live) {
          setData(null);
          const err = e as { response?: { data?: { message?: string } } } | undefined;
          setError(err?.response?.data?.message ?? t("records.loadError"));
        }
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [load, page, attempt, t]);

  const columns: DetailColumn<KpiRecord>[] = [
    { key: "controlNo", label: t("records.columns.controlNo"), render: (r) => r.controlNumber ?? "—" },
    { key: "test", label: t("records.columns.test"), render: (r) => r.testCode ?? "—" },
    { key: "category", label: t("records.columns.category"), render: (r) => r.category ?? "—" },
    { key: "analyst", label: t("records.columns.analyst"), render: (r) => r.analystName ?? "—" },
    { key: "event", label: t("records.columns.event"), render: (r) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{r.eventAt ? formatDateTimeWithTimeZone(r.eventAt) : "—"}</Box> },
    { key: "value", label: t("records.columns.value"), numeric: true, render: (r) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{r.value == null ? "—" : r.unit ? formatKpiValue(r.unit, r.value, t) : String(r.value)}</Box> },
    { key: "inFigure", label: t("records.columns.inFigure"), render: (r) => r.inclusion },
    { key: "note", label: t("records.columns.note"), minWidth: 160, render: (r) => r.note ?? "—" }
  ];

  return (
    <Drawer anchor="right" open onClose={onClose} slotProps={{ paper: { sx: { width: { xs: "100%", md: 760, lg: 1040 }, p: 2 } } }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
        <Typography component="h2" sx={{ fontSize: 18, fontWeight: 700 }}>{title}</Typography>
        <IconButton aria-label={t("records.close")} onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {error && <LoadErrorAlert message={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {data && (data.items.length === 0 ? (
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("records.none")}</Typography>
      ) : (
        <>
          <DetailTable label={title} columns={columns} rows={data.items} getRowId={(r, i) => `${r.testOrderId ?? r.sampleId ?? "r"}-${i}`} />
          <TablePagination
            component="div"
            count={data.total}
            page={page}
            rowsPerPage={PAGE_SIZE}
            rowsPerPageOptions={[PAGE_SIZE]}
            onPageChange={(_, p) => setPage(p)}
          />
        </>
      ))}
    </Drawer>
  );
}
