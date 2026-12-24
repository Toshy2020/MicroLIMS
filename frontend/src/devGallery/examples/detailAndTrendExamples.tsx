import { Box } from "@mui/material";
import { DetailTable, type DetailColumn } from "../../components/lab/DetailTable";
import { TrendTable, type TrendColumn } from "../../components/lab/TrendTable";
import { StatusBadge } from "../../components/StatusBadge";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import {
  EXAMPLE_DETAIL_ROWS,
  EXAMPLE_TREND_ROWS,
  type ExampleDetailRow,
  type ExampleTrendRow,
} from "../galleryData";
import type { GalleryComponentEntry } from "../types";

const DETAIL_COLUMNS: DetailColumn<ExampleDetailRow>[] = [
  { key: "parameter", label: "Parameter", rowHeader: true, render: (r) => r.parameter },
  { key: "reading", label: "Reading", numeric: true, render: (r) => r.reading },
  { key: "reference", label: "Reference", render: (r) => r.reference },
  { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
];

const TREND_COLUMNS: TrendColumn<ExampleTrendRow>[] = [
  { key: "period", label: "Period", render: (r) => r.period },
  { key: "records", label: "Records", numeric: true, render: (r) => r.records },
  { key: "within", label: "Within", numeric: true, render: (r) => r.within },
  { key: "flagged", label: "Flagged", numeric: true, render: (r) => r.flagged },
];

export const detailTableEntry: GalleryComponentEntry = {
  id: "detail-table",
  name: "DetailTable",
  source: "src/components/lab/DetailTable.tsx",
  summary: "Read-only detail and summary table with sticky header, row tones, footer row, loading skeletons, inline refresh bar, empty state, and error alert.",
  states: {
    empty: {
      render: () => (
        <DetailTable
          label={EXAMPLE_LABELS.detailEmpty}
          columns={DETAIL_COLUMNS}
          rows={[]}
          emptyTitle="No example detail rows."
          emptyDescription="Invented empty state for DetailTable."
        />
      ),
    },
    loading: {
      render: () => (
        <Box sx={{ display: "grid", gap: 2 }}>
          <DetailTable label={EXAMPLE_LABELS.detailLoading} columns={DETAIL_COLUMNS} rows={[]} loading />
          <DetailTable label={EXAMPLE_LABELS.detailRefreshing} columns={DETAIL_COLUMNS} rows={EXAMPLE_DETAIL_ROWS.slice(0, 2)} loading />
        </Box>
      ),
    },
    populated: {
      render: () => (
        <DetailTable
          label={EXAMPLE_LABELS.detailPopulated}
          columns={DETAIL_COLUMNS}
          rows={EXAMPLE_DETAIL_ROWS}
          getRowId={(r) => r.id}
          rowTone={(r) => r.tone}
          selectedRowId="d-2"
          footer={[
            {
              key: "summary",
              cells: [
                { key: "label", content: "Example total rows", rowHeader: true },
                { key: "count", content: EXAMPLE_DETAIL_ROWS.length, numeric: true },
                { key: "rest", content: "Invented footer", colSpan: 2 },
              ],
            },
          ]}
        />
      ),
    },
    partialOutage: { notApplicable: "DetailTable displays one table dataset; pair with PartialOutageBanner when auxiliary data fails." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 380 }}>
          <DetailTable
            label={EXAMPLE_LABELS.detailOverflow}
            columns={DETAIL_COLUMNS}
            stickyHeader
            maxHeight={150}
            rows={[
              {
                id: "ov-1",
                parameter: "ExampleParameterWithVeryLongContinuousToken_0123456789",
                reading: "999999.999",
                reference: "Example reference description that forces horizontal scrolling",
                status: "PendingReview",
              },
              ...EXAMPLE_DETAIL_ROWS,
            ]}
            getRowId={(r) => r.id}
          />
        </Box>
      ),
    },
    error: {
      render: () => (
        <DetailTable
          label={EXAMPLE_LABELS.detailError}
          columns={DETAIL_COLUMNS}
          rows={[]}
          error={GALLERY_COPY.exampleError}
          onRetry={() => {}}
        />
      ),
    },
    locked: { notApplicable: "DetailTable is read-only; gating is handled on actions outside the table." },
    focusHover: {
      description: "Scrollable DetailTable containers expose tabIndex={0} and a visible focus ring; hover highlights rows.",
      render: () => (
        <DetailTable
          label={EXAMPLE_LABELS.detailHover}
          columns={DETAIL_COLUMNS}
          rows={EXAMPLE_DETAIL_ROWS}
          getRowId={(r) => r.id}
          hover
        />
      ),
    },
    signature: { notApplicable: "DetailTable is read-only and does not trigger signing." },
  },
};

export const trendTableEntry: GalleryComponentEntry = {
  id: "trend-table",
  name: "TrendTable",
  source: "src/components/lab/TrendTable.tsx",
  summary: "Compact server-grouped report wrapper around DetailTable that clears stale rows while loading.",
  states: {
    empty: {
      render: () => (
        <TrendTable
          label={EXAMPLE_LABELS.trendEmpty}
          columns={TREND_COLUMNS}
          rows={[]}
          getRowId={(r) => r.id}
          emptyTitle="No example trend periods."
        />
      ),
    },
    loading: {
      render: () => (
        <TrendTable
          label={EXAMPLE_LABELS.trendLoading}
          columns={TREND_COLUMNS}
          rows={EXAMPLE_TREND_ROWS}
          getRowId={(r) => r.id}
          loading
          emptyTitle="No example trend periods."
        />
      ),
    },
    populated: {
      render: () => (
        <TrendTable
          label={EXAMPLE_LABELS.trendPopulated}
          columns={TREND_COLUMNS}
          rows={EXAMPLE_TREND_ROWS}
          getRowId={(r) => r.id}
          emptyTitle="No example trend periods."
        />
      ),
    },
    partialOutage: { notApplicable: "TrendTable renders one report series; show PartialOutageBanner above it when sibling report endpoints fail." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 320 }}>
          <TrendTable
            label={EXAMPLE_LABELS.trendOverflow}
            columns={TREND_COLUMNS}
            rows={[
              { id: "ov", period: "2026-W52-EXTENDED-PERIOD-LABEL-EXAMPLE", records: 123456, within: 123400, flagged: 56 },
            ]}
            getRowId={(r) => r.id}
            emptyTitle="No example trend periods."
          />
        </Box>
      ),
    },
    error: { notApplicable: "TrendTable does not forward DetailTable's error prop; callers show LoadErrorAlert instead." },
    locked: { notApplicable: "TrendTable is read-only and does not gate actions." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <TrendTable
          label={EXAMPLE_LABELS.trendHover}
          columns={TREND_COLUMNS}
          rows={EXAMPLE_TREND_ROWS.slice(0, 2)}
          getRowId={(r) => r.id}
          emptyTitle="No example trend periods."
        />
      ),
    },
    signature: { notApplicable: "TrendTable is read-only and does not trigger signing." },
  },
};
