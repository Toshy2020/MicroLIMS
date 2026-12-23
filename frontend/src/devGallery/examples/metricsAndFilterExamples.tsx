import { useState } from "react";
import { Box, LinearProgress, MenuItem, Select, Stack, Typography } from "@mui/material";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { FilterBar } from "../../components/lab/FilterBar";
import { KpiStrip } from "../../components/lab/KpiStrip";
import { SummaryTiles, type SummaryTile } from "../../components/lab/SummaryTiles";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import type { GalleryComponentEntry } from "../types";

const BASE_TILES: SummaryTile[] = [
  { id: "all", label: "Example total", value: 48, icon: <AssignmentOutlinedIcon /> },
  { id: "ok", label: "Example done", value: 36, tone: "notDetected", icon: <CheckCircleOutlinedIcon /> },
  { id: "warn", label: "Example flagged", value: 5, tone: "action", icon: <WarningAmberIcon /> },
  { id: "alarm", label: "Example alert", value: 2, tone: "detected" },
];

function InteractiveSummaryTiles() {
  const [activeId, setActiveId] = useState<string>("ok");
  return (
    <SummaryTiles
      noMargin
      tiles={BASE_TILES.map((tile) => ({
        ...tile,
        active: tile.id === activeId,
        onClick: () => setActiveId(tile.id ?? tile.label),
        hint: `Example filter hint for ${tile.label}.`,
      }))}
    />
  );
}

function InteractiveFilterBar({ loading = false, initialSearch = "" }: { loading?: boolean; initialSearch?: string }) {
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState("all");
  const [refreshCount, setRefreshCount] = useState(0);

  return (
    <Stack spacing={1}>
      <FilterBar
        search={search}
        onSearch={setSearch}
        placeholder={EXAMPLE_LABELS.searchExampleRecords}
        label={EXAMPLE_LABELS.filterBarLandmark}
        resultCount={loading ? undefined : search ? 3 : 28}
        loading={loading}
        refreshing={loading}
        onRefresh={() => setRefreshCount((c) => c + 1)}
        onReset={() => {
          setSearch("");
          setCategory("all");
        }}
        resetVisible={Boolean(search) || category !== "all"}
      >
        <Select
          size="small"
          value={category}
          onChange={(e) => setCategory(String(e.target.value))}
          inputProps={{ "aria-label": "Example category filter" }}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="all">{EXAMPLE_LABELS.allExampleGroups}</MenuItem>
          <MenuItem value="a">{EXAMPLE_LABELS.groupA}</MenuItem>
          <MenuItem value="b">{EXAMPLE_LABELS.groupB}</MenuItem>
        </Select>
      </FilterBar>
      {refreshCount > 0 && (
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {`${GALLERY_COPY.actionTriggeredPrefix} ${refreshCount}`}
        </Typography>
      )}
    </Stack>
  );
}

export const kpiStripEntry: GalleryComponentEntry = {
  id: "kpi-strip",
  name: "KpiStrip",
  source: "src/components/lab/KpiStrip.tsx",
  summary: "Loading-aware wrapper around SummaryTiles supporting both 'tiles' and 'tabs' variants.",
  states: {
    empty: { render: () => <KpiStrip tiles={[]} noMargin /> },
    loading: {
      render: () => (
        <Stack spacing={2}>
          <KpiStrip loading tiles={BASE_TILES} noMargin />
          <KpiStrip loading variant="tabs" ariaLabel="Example KPI tabs loading" tiles={BASE_TILES} noMargin />
        </Stack>
      ),
    },
    populated: {
      render: () => (
        <Stack spacing={2}>
          <KpiStrip tiles={BASE_TILES} noMargin />
          <KpiStrip variant="tabs" ariaLabel="Example KPI tabs" tiles={BASE_TILES.map((t, i) => ({ ...t, active: i === 0, onClick: () => {} }))} noMargin />
        </Stack>
      ),
    },
    partialOutage: {
      render: () => (
        <KpiStrip
          noMargin
          tiles={[
            { id: "a", label: "Example loaded", value: 19, tone: "notDetected" },
            { id: "b", label: "Example unavailable", value: null, hint: "Example metric did not load." },
          ]}
        />
      ),
    },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 420 }}>
          <KpiStrip
            noMargin
            columns={{ xs: 2 }}
            tiles={[
              { id: "o1", label: "Example tile with an intentionally long descriptive heading label", value: "1234567", caption: "example units" },
              { id: "o2", label: "NoDataExample", value: "No data", valueSize: "text", muted: true },
            ]}
          />
        </Box>
      ),
    },
    error: { notApplicable: "KpiStrip has no error prop; show LoadErrorAlert or PartialOutageBanner beside it." },
    locked: { notApplicable: "KpiStrip displays counts and filters only; it does not enforce gated actions." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <InteractiveSummaryTiles />,
    },
    signature: { notApplicable: "KpiStrip does not initiate confirmation or signing." },
  },
};

export const summaryTilesEntry: GalleryComponentEntry = {
  id: "summary-tiles",
  name: "SummaryTiles",
  source: "src/components/lab/SummaryTiles.tsx",
  summary: "Unified KPI card and tab-strip primitive with aligned subgrid rows, tone stripes, delta, footer, and muted states.",
  states: {
    empty: { render: () => <SummaryTiles tiles={[]} noMargin /> },
    loading: {
      render: () => (
        <SummaryTiles
          noMargin
          tiles={[
            { id: "l1", label: "Example pending", value: null },
            { id: "l2", label: "Example count", value: null },
          ]}
        />
      ),
    },
    populated: {
      render: () => (
        <SummaryTiles
          noMargin
          tiles={[
            ...BASE_TILES,
            {
              id: "detail",
              label: "Example with footer",
              value: 75,
              caption: "% (example)",
              delta: <Typography variant="caption" sx={{ color: "text.secondary" }}>{EXAMPLE_LABELS.exampleDelta}</Typography>,
              footer: <LinearProgress variant="determinate" value={75} aria-label={EXAMPLE_LABELS.exampleProgress} />,
            },
          ]}
        />
      ),
    },
    partialOutage: {
      render: () => (
        <SummaryTiles
          noMargin
          tiles={[
            { id: "p1", label: "Example available", value: 12 },
            { id: "p2", label: "Example missing", value: null, muted: true, caption: "unavailable" },
          ]}
        />
      ),
    },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <SummaryTiles
            noMargin
            columns={{ xs: 2 }}
            tiles={[
              { id: "x1", label: "Example long continuous token LabelForWrappingCheck_123456", value: 9999999, caption: "example items" },
              { id: "x2", label: "Short", value: 0 },
            ]}
          />
        </Box>
      ),
    },
    error: { notApplicable: "SummaryTiles renders counts; errors are rendered with LoadErrorAlert or PartialOutageBanner." },
    locked: { notApplicable: "SummaryTiles does not gate regulated actions." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <InteractiveSummaryTiles />,
    },
    signature: { notApplicable: "SummaryTiles does not initiate confirmation or signing." },
  },
};

export const filterBarEntry: GalleryComponentEntry = {
  id: "filter-bar",
  name: "FilterBar",
  source: "src/components/lab/FilterBar.tsx",
  summary: "Search landmark with debounced text box, clear button, extra filters slot, reset button, refresh button, and polite live result count.",
  states: {
    empty: { render: () => <InteractiveFilterBar /> },
    loading: { render: () => <InteractiveFilterBar loading initialSearch="SAMPLE-0001" /> },
    populated: { render: () => <InteractiveFilterBar initialSearch="SAMPLE" /> },
    partialOutage: { notApplicable: "FilterBar collects filter inputs only; multi-endpoint outage banners render above or below it." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <FilterBar
            search="SAMPLE-0001-EXTENDED-QUERY-VALUE-FOR-OVERFLOW-CHECK"
            onSearch={() => {}}
            placeholder={EXAMPLE_LABELS.longPlaceholder}
            resetLabel="Reset all active example filters"
            onReset={() => {}}
            onRefresh={() => {}}
            resultCount={12345}
          />
        </Box>
      ),
    },
    error: { notApplicable: "FilterBar does not expose an error prop; display LoadErrorAlert beside the filtered list." },
    locked: { notApplicable: "FilterBar controls are search/filter inputs and are not permission-gated." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <InteractiveFilterBar initialSearch="example" />,
    },
    signature: { notApplicable: "FilterBar does not initiate confirmation or signing." },
  },
};
