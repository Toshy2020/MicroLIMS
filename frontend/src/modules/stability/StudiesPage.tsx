import { useCallback, useState } from "react";
import { Button, Stack, TextField } from "@mui/material";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { useAuth } from "../../contexts/AuthContext";
import { LabPage, RegisterTable } from "../../components/lab";
import { protocolStatuses, stabilityService } from "../../services/stabilityService";
import type { ProtocolStatus, StudyRow } from "../../services/stabilityService";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { Choice, Ellipsis, ReadState, Status, StudyLink } from "./StabilityFields";
import { useStabilityRead } from "./useStabilityRead";

export function StudyRegister({ dashboard = false }: { dashboard?: boolean }) {
  const { t } = useTranslation("stability");
  const { permissions } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ProtocolStatus | undefined>(dashboard ? "Authored" : undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const load = useCallback((signal: AbortSignal) =>
    stabilityService.list({ status, search, page, pageSize }, signal), [status, search, page, pageSize]);
  const { data, error, loading, retry } = useStabilityRead(load);
  return <LabPage title={t(dashboard ? "dashboard" : "studies")}
    actions={permissions.includes("Stability.Manage") &&
      <Button component={Link} to="/stability/studies/new" variant="contained">{t("newProtocol")}</Button>}
    filters={<Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
      <TextField label={t("search")} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
      <Choice optional emptyLabel={t("allStatuses")} label={t("protocolStatus")} value={status ?? ""} items={protocolStatuses.map(value => ({
        value, label: t(`status.${value}`)
      }))} onChange={value => { setStatus(protocolStatuses.find(s => s === value)); setPage(1); }} />
    </Stack>}>
    {error ? <ReadState error={error} retry={retry} /> :
      <RegisterTable<StudyRow> label={t(dashboard ? "dashboard" : "studies")} tableKey="stability.register"
        rows={data?.items ?? []} getRowId={row => row.id} loading={loading}
        empty={{ title: t("noStudies") }} columns={[
          { key: "number", label: t("protocol"), render: row => <StudyLink id={row.id} number={row.number} /> },
          { key: "title", label: t("title"), render: row => <Ellipsis value={row.title} width={140} /> },
          { key: "itemName", label: t("item"), render: row => <Ellipsis value={row.itemName} width={120} /> },
          { key: "sectionName", label: t("section") },
          { key: "status", label: t("protocolStatus"), render: row => <Status value={row.status} /> },
          { key: "nextDuePullDate", label: t("nextDue"), numeric: true, render: row => row.nextDuePullDate ? formatLabCalendarDate(row.nextDuePullDate) : "—" },
          { key: "openPulls", label: t("openPulls"), numeric: true },
          { key: "missedPulls", label: t("missedPulls"), numeric: true },
          { key: "batchesCount", label: t("batches"), numeric: true },
          { key: "conditions", label: t("conditions"), render: row => <Ellipsis value={row.conditions.join(", ")} width={120} /> }
        ]} serverPaged={{
          page: (data?.page ?? page) - 1, pageSize, totalCount: data?.totalCount ?? 0,
          onPageChange: next => setPage(next + 1), onPageSizeChange: size => { setPageSize(size); setPage(1); }
        }} />}
  </LabPage>;
}

export function StudiesPage() {
  return <StudyRegister />;
}
