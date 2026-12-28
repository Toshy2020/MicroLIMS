import { Box, Button, Stack, Typography } from "@mui/material";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { MetaBadge } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import type { IncidentListItem } from "../types/errorMonitoringTypes";
import { IncidentStatusBadge, SeverityBadge } from "./IncidentBadges";
import { IncidentRowDetail, type IncidentDetailActions } from "./IncidentRowDetail";

interface Props extends IncidentDetailActions {
  items: IncidentListItem[];
  totalCount: number;
  loading: boolean;
  page: number;
  rowsPerPage: number;
  expandedId: string | null;
  notes: string;
  onToggleExpand: (incident: IncidentListItem) => void;
  onPageChange: (page: number) => void;
  onRowsPerPageChange: (rowsPerPage: number) => void;
}

const time = (value: string) => (
  <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatDateTimeWithTimeZone(value)}</Box>
);

export function IncidentTable({
  items, totalCount, loading, page, rowsPerPage, expandedId, notes,
  onToggleExpand, onPageChange, onRowsPerPageChange, ...actions
}: Props) {
  const { t } = useTranslation("errorMonitoring");

  const columns: RegisterColumn<IncidentListItem>[] = [
    { key: "severity", label: t("table.severity"), render: (i) => <SeverityBadge severity={i.severity} /> },
    {
      key: "summary", label: t("table.summary"), render: (i) => (
        <Typography variant="body2" component="span"
          sx={{ display: "block", minWidth: { sm: 220 }, maxWidth: 460, overflowWrap: "anywhere" }}>
          {i.summary}
        </Typography>
      )
    },
    {
      key: "sources", label: t("table.sources"), render: (i) => (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: "wrap" }}>
          {i.sources.map((s) => <MetaBadge key={s} label={s} />)}
        </Stack>
      )
    },
    { key: "occurrenceCount", label: t("table.occurrences"), numeric: true },
    { key: "firstSeenUtc", label: t("table.firstSeen"), render: (i) => time(i.firstSeenUtc) },
    { key: "lastSeenUtc", label: t("table.lastSeen"), render: (i) => time(i.lastSeenUtc) },
    { key: "status", label: t("table.status"), render: (i) => <IncidentStatusBadge status={i.status} /> }
  ];

  const toggleLabels = (i: IncidentListItem) => ({
    expand: t("table.expandIncident", { summary: i.summary }),
    collapse: t("table.collapseIncident", { summary: i.summary })
  });
  const detail = (incident: IncidentListItem) => <IncidentRowDetail incident={incident} notes={notes} {...actions} />;

  return (
    <RegisterTable
      columns={columns}
      rows={items}
      getRowId={(i) => i.id}
      label={t("table.label")}
      scrollableRegionLabel={t("table.label")}
      loading={loading}
      empty={{ title: t("table.empty") }}
      onRowClick={onToggleExpand}
      expandedIds={new Set(expandedId ? [expandedId] : [])}
      onToggleExpand={(id) => {
        const incident = items.find((i) => i.id === id);
        if (incident) onToggleExpand(incident);
      }}
      expandLabel={toggleLabels}
      renderExpanded={detail}
      // Phone cards have no expander of their own, so the toggle and the detail sit inside the card.
      renderPhoneDetails={(incident) => {
        const expanded = incident.id === expandedId;
        return (
          // Clicks in here must not reach the card, which would toggle it again.
          <Box onClick={(e) => e.stopPropagation()} sx={{ mt: 1, minWidth: 0 }}>
            <Button
              size="small" variant="outlined" aria-expanded={expanded}
              aria-label={toggleLabels(incident)[expanded ? "collapse" : "expand"]}
              onClick={() => onToggleExpand(incident)}
            >
              {expanded ? t("table.collapse") : t("table.expand")}
            </Button>
            {expanded && detail(incident)}
          </Box>
        );
      }}
      serverPaged={{
        totalCount,
        page,
        pageSize: rowsPerPage,
        pageSizeOptions: [25, 50, 100],
        onPageChange,
        onPageSizeChange: onRowsPerPageChange
      }}
    />
  );
}
