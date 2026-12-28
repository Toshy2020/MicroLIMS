import { useCallback } from "react";
import { Box, Button, Stack, TextField } from "@mui/material";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { useAuth } from "../../contexts/AuthContext";
import { LabPage, RegisterTable } from "../../components/lab";
import { useTableState } from "../../components/lab/table/useTableState";
import { protocolStatuses, stabilityService } from "../../services/stabilityService";
import type { ProtocolStatus, StudyRow } from "../../services/stabilityService";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { Choice, Ellipsis, numericStyle, ReadState, Status, StudyLink } from "./StabilityFields";
import { useStabilityRead } from "./useStabilityRead";

const positiveInt = (value: string | null) => (value && /^[1-9]\d*$/u.test(value) ? Number(value) : undefined);
const allowedPageSize = (value: string | null) => {
  const size = positiveInt(value);
  return size !== undefined && [25, 50, 100].includes(size) ? size : 25;
};
const PAGE_PARAMS = ["search", "status", "p", "ps"] as const;

export function StudyRegister({ dashboard = false }: { dashboard?: boolean }) {
  const { t } = useTranslation("stability");
  const { permissions } = useAuth();
  const location = useLocation();
  const here = location.pathname + location.search;
  const [searchParams, setSearchParams] = useSearchParams();

  const search = searchParams.get("search") ?? "";
  const rawStatus = searchParams.get("status");
  const status: ProtocolStatus | undefined = rawStatus === "all"
    ? undefined
    : protocolStatuses.find(s => s === rawStatus) ?? (dashboard && rawStatus === null ? "Authored" : undefined);
  const page = positiveInt(searchParams.get("p")) ?? 1;
  const pageSize = allowedPageSize(searchParams.get("ps"));
  const hasPageFilters = PAGE_PARAMS.some(key => searchParams.has(key));
  const tableState = useTableState("stability.register", undefined, {
    ignoreParams: PAGE_PARAMS,
    skipDefaultView: hasPageFilters
  });

  const change = useCallback((values: Record<string, string | undefined>) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true, state: location.state });
  }, [setSearchParams, location.state]);

  const load = useCallback((signal: AbortSignal) =>
    stabilityService.list({ status, search, page, pageSize }, signal), [status, search, page, pageSize]);
  const { data, error, loading, retry } = useStabilityRead(load);
  return <LabPage title={t(dashboard ? "dashboard" : "studies")}
    actions={permissions.includes("Stability.Manage") &&
      <Button component={Link} to="/stability/studies/new" variant="contained">{t("newProtocol")}</Button>}
    filters={<Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
      <TextField label={t("search")} value={search} onChange={e => change({ search: e.target.value || undefined, p: undefined })} />
      <Choice optional emptyLabel={t("allStatuses")} label={t("protocolStatus")} value={status ?? ""} items={protocolStatuses.map(value => ({
        value, label: t(`status.${value}`)
      }))} onChange={value => change({ status: value || (dashboard ? "all" : undefined), p: undefined })} />
    </Stack>}>
    {error ? <ReadState error={error} retry={retry} /> :
      <Box sx={{ "& .MuiTableCell-root": { px: 1 } }}>
        <RegisterTable<StudyRow> label={t(dashboard ? "dashboard" : "studies")} tableKey="stability.register" tableState={tableState}
          rows={data?.items ?? []} getRowId={row => row.id} loading={loading}
          empty={{ title: t("noStudies") }} columns={[
            { key: "number", label: t("protocol"), nowrap: true, render: row => <StudyLink id={row.id} number={row.number} state={{ from: here }} /> },
            { key: "title", label: t("title"), render: row => <Ellipsis value={row.title} width={140} /> },
            { key: "itemName", label: t("item"), render: row => <Ellipsis value={row.itemName} width={120} /> },
            { key: "sectionName", label: t("section") },
            { key: "status", label: t("protocolStatus"), render: row => <Status value={row.status} /> },
            { key: "nextDuePullDate", label: t("nextDue"), numeric: true, nowrap: true, render: row => <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{row.nextDuePullDate ? formatLabCalendarDate(row.nextDuePullDate) : "—"}</Box> },
            { key: "openPulls", label: t("openPulls"), numeric: true },
            { key: "missedPulls", label: t("missedPulls"), numeric: true },
            { key: "batchesCount", label: t("batches"), numeric: true },
            { key: "conditions", label: t("conditions"), render: row => row.conditions.length ? <Ellipsis value={row.conditions.join(", ")} width={120} /> : "—" }
          ]} serverPaged={{
            page: (data?.page ?? page) - 1, pageSize, totalCount: data?.totalCount ?? 0,
            onPageChange: next => change({ p: next > 0 ? String(next + 1) : undefined }),
            onPageSizeChange: size => change({ ps: size === 25 ? undefined : String(size), p: undefined })
          }} />
      </Box>}
  </LabPage>;
}

export function StudiesPage() {
  return <StudyRegister />;
}
