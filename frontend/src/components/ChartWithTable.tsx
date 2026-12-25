import { useId, useState, type ReactNode } from "react";
import { Box, Button, TablePagination, Typography } from "@mui/material";
import { useTranslation } from "../i18n";
import { DetailTable, type DetailColumn } from "./lab/DetailTable";
import { SectionTitle } from "./SectionTitle";

interface ChartWithTableProps {
  // Omit when the chart sits under a heading of its own; then give that heading's id as `describedBy`.
  title?: string;
  describedBy?: string;
  level?: 2 | 3;
  // One line with the key message of the chart.
  summary: string;
  // Accessible name of the plot, which is exposed as one image.
  chartLabel: string;
  // The plot. It must hold nothing focusable: keyboard and screen-reader users read the table.
  children: ReactNode;
  // The plotted values, as the server sent them.
  table: ReactNode;
}

/** A chart with its text alternative: a one-line summary and a table that opens on request. */
export function ChartWithTable({ title, describedBy, level = 2, summary, chartLabel, children, table }: ChartWithTableProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const tableId = useId();
  return (
    <Box sx={{ minWidth: 0 }}>
      {title !== undefined && <Box id={titleId}><SectionTitle level={level} flush>{title}</SectionTitle></Box>}
      <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1, overflowWrap: "anywhere" }}>{summary}</Typography>
      <Box role="img" aria-label={chartLabel} sx={{ minWidth: 0 }}>{children}</Box>
      <Button size="small" aria-expanded={open} aria-controls={tableId} aria-describedby={title !== undefined ? titleId : describedBy} onClick={() => setOpen((o) => !o)}>
        {open ? t("chartTable.hide") : t("chartTable.show")}
      </Button>
      <Box id={tableId} hidden={!open}>{open && table}</Box>
    </Box>
  );
}

const PAGE_SIZE = 25;

/** The values of a chart: every row in the order given, paged above 25 rows. */
export function ChartDataTable<T>({ label, columns, rows, getRowId }: {
  label: string;
  columns: DetailColumn<T>[];
  rows: T[];
  getRowId?: (row: T, index: number) => string | number;
}) {
  const { t } = useTranslation();
  const [wanted, setPage] = useState(0);
  const page = Math.min(wanted, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  return (
    <Box sx={{ minWidth: 0 }}>
      <DetailTable label={label} columns={columns} rows={rows.slice(start, start + PAGE_SIZE)}
        getRowId={getRowId ? (row, i) => getRowId(row, start + i) : (_row, i) => start + i} />
      {rows.length > PAGE_SIZE && (
        <TablePagination component="div" count={rows.length} page={page} rowsPerPage={PAGE_SIZE} rowsPerPageOptions={[]}
          labelDisplayedRows={({ from, to, count }) => t("table.displayedRows", { from, to, total: count })}
          getItemAriaLabel={(type) => t(`table.${type}Page`)} onPageChange={(_e, next) => setPage(next)} />
      )}
    </Box>
  );
}
