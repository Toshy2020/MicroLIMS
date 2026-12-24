import type { ReactNode } from "react";
import { Alert, Box, InputAdornment, Stack, TextField } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { getTable } from "./tableRegistry";
import type { UseTableState } from "./useTableState";
import { ColumnsMenu } from "./ColumnsMenu";
import { DensityToggle } from "./DensityToggle";
import { ViewsMenu } from "./ViewsMenu";
import { formatSkippedNotice } from "./viewState";

export interface TableToolbarProps {
  tableKey: string;
  tableState: UseTableState;
  searchPlaceholder?: string;
  showSearch?: boolean;
  /** Optional additional columns that cannot be hidden via ColumnsMenu. */
  requiredColumns?: readonly string[];
  children?: ReactNode;
  actions?: ReactNode;
}

export function TableToolbar({
  tableKey,
  tableState,
  searchPlaceholder = "Search...",
  showSearch = true,
  requiredColumns,
  children,
  actions,
}: TableToolbarProps) {
  const def = getTable(tableKey);
  const hasSkipped = tableState.skipped.length > 0;
  const hasNotices = Boolean(tableState.viewsNotice) || hasSkipped;

  return (
    <Box
      sx={{
        borderBottom: "1px solid",
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Box
        role="toolbar"
        aria-label={`${def.title} toolbar`}
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.5,
          p: 1.5,
        }}
      >
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 1.5,
            flex: 1,
            minWidth: 0,
          }}
        >
          {showSearch && (
            <TextField
              size="small"
              value={tableState.state.search}
              onChange={(e) => tableState.setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                  inputProps: {
                    "aria-label": `Search ${def.title}`,
                  },
                },
              }}
              sx={{ minWidth: 200 }}
            />
          )}
          {children}
        </Box>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 1,
          }}
        >
          {actions}
          <ViewsMenu tableKey={tableKey} tableState={tableState} />
          <DensityToggle
            density={tableState.state.density}
            onChange={tableState.setDensity}
          />
          <ColumnsMenu
            columns={def.columns}
            visibleColumns={tableState.state.columns}
            idColumn={def.idColumn}
            requiredColumns={requiredColumns}
            onChange={tableState.setColumns}
            onReset={() =>
              tableState.setColumns(
                def.columns.filter((c) => c.defaultVisible).map((c) => c.key)
              )
            }
          />
        </Box>
      </Box>
      {hasNotices && (
        <Stack spacing={1} sx={{ px: 1.5, pb: 1.5 }}>
          {tableState.viewsNotice && (
            <Alert
              severity="warning"
              role="status"
              onClose={tableState.dismissViewsNotice}
            >
              {tableState.viewsNotice}
            </Alert>
          )}
          {hasSkipped && (
            <Alert severity="info" role="status">
              {formatSkippedNotice(tableState.skipped)}
            </Alert>
          )}
        </Stack>
      )}
    </Box>
  );
}
