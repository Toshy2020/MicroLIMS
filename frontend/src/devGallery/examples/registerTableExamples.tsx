import { useMemo, useState } from "react";
import { Box, Paper, Stack, Typography } from "@mui/material";
import { RegisterTable, type RegisterColumn } from "../../components/lab/RegisterTable";
import { RegisterPhoneView } from "../../components/lab/table/RegisterPhoneView";
import { useRowSelection } from "../../components/lab/table/useRowSelection";
import { StatusBadge } from "../../components/StatusBadge";
import { monospaceFontFamily } from "../../theme/palette";
import { GALLERY_COPY } from "../galleryCopy";
import {
  EXAMPLE_OVERFLOW_ROW,
  EXAMPLE_REGISTER_120,
  EXAMPLE_REGISTER_28,
  EXAMPLE_REGISTER_6,
  type ExampleRegisterRow,
} from "../galleryData";
import type { GalleryComponentEntry } from "../types";

const COLUMNS: RegisterColumn<ExampleRegisterRow>[] = [
  {
    key: "code",
    label: "Code",
    sortable: true,
    nowrap: true,
    render: (row) => <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{row.code}</Box>,
  },
  { key: "label", label: "Label", sortable: true },
  { key: "category", label: "Category", sortable: true },
  {
    key: "status",
    label: "Status",
    sortable: true,
    render: (row) => <StatusBadge status={row.status} />,
  },
  { key: "count", label: "Count", numeric: true, sortable: true },
  { key: "updatedAt", label: "Updated", nowrap: true },
];

const EMPTY_CONFIG = {
  title: "No example rows found.",
  description: "Invented empty state for RegisterTable preview.",
};

function PopulatedRegisterShowcase() {
  const selection = useRowSelection<string | number>("gallery");
  const [expandedIds, setExpandedIds] = useState<Set<string | number>>(() => new Set(["row-1"]));
  const [serverPage, setServerPage] = useState(0);
  const [serverPageSize, setServerPageSize] = useState(25);
  const [lastAction, setLastAction] = useState<string | null>(null);

  const serverRows = useMemo(() => {
    const start = (serverPage * serverPageSize) % EXAMPLE_REGISTER_28.length;
    return EXAMPLE_REGISTER_28.slice(start, start + Math.min(serverPageSize, 5));
  }, [serverPage, serverPageSize]);

  const toggleExpand = (id: string | number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Stack spacing={3}>
      {lastAction && (
        <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>
          {`${GALLERY_COPY.actionTriggeredPrefix} ${lastAction}`}
        </Typography>
      )}
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerDesktopHeading}</Typography>
        <RegisterTable
          columns={COLUMNS}
          rows={EXAMPLE_REGISTER_28}
          getRowId={(r) => r.id}
          rowTone={(r) => r.tone}
          empty={EMPTY_CONFIG}
          scrollableRegionLabel="Desktop register example"
          onRowClick={(r) => setLastAction(`clicked ${r.code}`)}
          rowActions={(r) => [
            { label: "Open example", onClick: () => setLastAction(`opened ${r.code}`) },
            { label: "Locked example", onClick: () => {}, reason: "Example gate: prerequisites pending." },
          ]}
        />
      </Box>
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerPhoneHeading}</Typography>
        <Paper variant="outlined" sx={{ maxWidth: 375, overflow: "hidden" }}>
          <RegisterPhoneView
            showSelection={false}
            sortableColumns={COLUMNS.filter((c) => c.sortable)}
            rowsLength={EXAMPLE_REGISTER_6.length}
            sort={null}
            onSetSort={() => {}}
            empty={EMPTY_CONFIG}
            paged={EXAMPLE_REGISTER_6.slice(0, 3)}
            displayedColumns={COLUMNS}
            getRowId={(r) => r.id}
            rowTone={(r) => r.tone}
            onOpenMenu={() => {}}
            showPagination={false}
            paginationCount={3}
            page={0}
            rowsPerPage={25}
            hasServerPaged={false}
            onPageChange={() => {}}
            onRowsPerPageChange={() => {}}
            menu={null}
            menuId="gallery-phone-menu"
            menuActions={[]}
            onCloseMenu={() => {}}
          />
        </Paper>
      </Box>
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerVirtualHeading}</Typography>
        <RegisterTable columns={COLUMNS} rows={EXAMPLE_REGISTER_120} getRowId={(r) => r.id} pageSize="all" empty={EMPTY_CONFIG} scrollableRegionLabel="Virtualised register example" />
      </Box>
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerSelectedHeading}</Typography>
        <RegisterTable
          columns={COLUMNS}
          rows={EXAMPLE_REGISTER_6}
          getRowId={(r) => r.id}
          selection={selection}
          alwaysSelectable
          bulkActions={[{ key: "preview", label: "Preview bulk action", run: (ids) => setLastAction(`bulk (${ids.length})`) }]}
          totalMatching={EXAMPLE_REGISTER_6.length}
          empty={EMPTY_CONFIG}
        />
      </Box>
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerExpandedHeading}</Typography>
        <RegisterTable
          columns={COLUMNS}
          rows={EXAMPLE_REGISTER_6.slice(0, 3)}
          getRowId={(r) => r.id}
          expandedIds={expandedIds}
          onToggleExpand={toggleExpand}
          renderExpanded={(row) => (
            <Box sx={{ p: 1.5 }}>
              <Typography variant="body2">{row.note}</Typography>
            </Box>
          )}
          empty={EMPTY_CONFIG}
        />
      </Box>
      <Box>
        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.registerServerPagedHeading}</Typography>
        <RegisterTable
          columns={COLUMNS}
          rows={serverRows}
          getRowId={(r) => r.id}
          empty={EMPTY_CONFIG}
          serverPaged={{
            totalCount: 120,
            page: serverPage,
            pageSize: serverPageSize,
            onPageChange: setServerPage,
            onPageSizeChange: (next) => { setServerPageSize(next); setServerPage(0); },
            pageSizeOptions: [25, 50, 100],
          }}
        />
      </Box>
    </Stack>
  );
}

export const registerTableEntry: GalleryComponentEntry = {
  id: "register-table",
  name: "RegisterTable",
  source: "src/components/lab/RegisterTable.tsx",
  summary: "Primary register table showing desktop, phone card view, virtualised (>100 rows), selectable/bulk, expandable, and server-paged modes without tableKey network calls.",
  states: {
    empty: { render: () => <RegisterTable columns={COLUMNS} rows={[]} getRowId={(r) => r.id} empty={EMPTY_CONFIG} /> },
    loading: { render: () => <RegisterTable columns={COLUMNS} rows={[]} getRowId={(r) => r.id} loading empty={EMPTY_CONFIG} /> },
    populated: { render: () => <PopulatedRegisterShowcase /> },
    partialOutage: { notApplicable: "RegisterTable renders a single list source; show PartialOutageBanner above it when supporting lookups fail." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 480 }}>
          <RegisterTable columns={COLUMNS} rows={[EXAMPLE_OVERFLOW_ROW]} getRowId={(r) => r.id} empty={EMPTY_CONFIG} scrollableRegionLabel="Overflow register example" />
        </Box>
      ),
    },
    error: { notApplicable: "RegisterTable has no error prop; pages swap in LoadErrorAlert on fetch failure." },
    locked: {
      description: "Open the row actions menu to inspect a gated action showing its server reason as secondary text.",
      render: () => (
        <RegisterTable
          columns={COLUMNS}
          rows={EXAMPLE_REGISTER_6.slice(0, 2)}
          getRowId={(r) => r.id}
          empty={EMPTY_CONFIG}
          rowActions={() => [
            { label: "View example", onClick: () => {} },
            { label: "Approve example", onClick: () => {}, reason: "Example lock: prerequisite step is not complete." },
          ]}
        />
      ),
    },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <RegisterTable
          columns={COLUMNS}
          rows={EXAMPLE_REGISTER_6.slice(0, 3)}
          getRowId={(r) => r.id}
          empty={EMPTY_CONFIG}
          onRowClick={() => {}}
          rowActions={() => [{ label: "Open example", onClick: () => {} }]}
        />
      ),
    },
    signature: { notApplicable: "RegisterTable rows never embed signing; row actions open SignatureDialog." },
  },
};
