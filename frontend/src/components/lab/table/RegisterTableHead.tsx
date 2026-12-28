import { Box, Checkbox, TableCell, TableHead, TableRow, TableSortLabel, useTheme } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import type { ReactNode } from "react";
import { useTranslation } from "../../../i18n";
import { tableHeadSx } from "../../../theme";
import type { RegisterColumn, RegisterSort } from "./registerTypes";
import type { RowSelection } from "./useRowSelection";

export interface RegisterTableHeadProps<T> {
  displayedColumns: RegisterColumn<T>[];
  virtualised: boolean;
  expandable: boolean;
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  selectablePagedIds: Array<string | number>;
  allPageSelected: boolean;
  somePageSelected: boolean;
  selectionLabels?: {
    row?(row: T): string;
    page?(count: number, allSelected: boolean): string;
  };
  leadingCell?: { label: string; render(row: T): ReactNode };
  trailingCell?: { label: string; render(row: T): ReactNode; align?: "left" };
  hasRowActions: boolean;
  sort: RegisterSort | null;
  isColumnSortable: (col: RegisterColumn<T>) => boolean;
  onToggleSort: (key: string) => void;
}

export function RegisterTableHead<T>({
  displayedColumns,
  virtualised,
  expandable,
  showSelection,
  selection,
  selectablePagedIds,
  allPageSelected,
  somePageSelected,
  selectionLabels,
  leadingCell,
  trailingCell,
  hasRowActions,
  sort,
  isColumnSortable,
  onToggleSort,
}: RegisterTableHeadProps<T>) {
  const theme = useTheme();
  const { t } = useTranslation();

  return (
    <TableHead>
      <TableRow sx={tableHeadSx(theme)} aria-rowindex={virtualised ? 1 : undefined}>
        {expandable && (
          <TableCell padding="checkbox">
            <Box component="span" sx={visuallyHidden}>
              {t("table.expandColumn")}
            </Box>
          </TableCell>
        )}
        {showSelection && selection && (
          <TableCell padding="checkbox">
            <Checkbox
              size="small"
              checked={allPageSelected}
              indeterminate={somePageSelected}
              onChange={() => selection.togglePage(selectablePagedIds)}
              slotProps={{
                input: {
                  "aria-label": selectionLabels?.page
                    ? selectionLabels.page(selectablePagedIds.length, allPageSelected)
                    : "Select all rows on page",
                },
              }}
            />
          </TableCell>
        )}
        {leadingCell && (
          <TableCell sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>{leadingCell.label}</TableCell>
        )}
        {displayedColumns.map((col) => {
          const key = String(col.key);
          const align = col.align ?? (col.numeric ? "right" : "left");
          const colSortable = isColumnSortable(col);
          const active = Boolean(colSortable && sort?.key === key);
          return (
            <TableCell
              key={key}
              align={align}
              sx={{ fontWeight: 600, width: col.width, whiteSpace: "nowrap" }}
              aria-sort={
                active && sort ? (sort.direction === "asc" ? "ascending" : "descending") : undefined
              }
            >
              {colSortable ? (
                <TableSortLabel
                  active={active}
                  direction={active && sort ? sort.direction : "asc"}
                  onClick={() => onToggleSort(key)}
                >
                  {col.label}
                </TableSortLabel>
              ) : (
                col.label
              )}
            </TableCell>
          );
        })}
        {trailingCell && (
          <TableCell align={trailingCell.align ?? "center"} sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
            {trailingCell.label}
          </TableCell>
        )}
        {hasRowActions && (
          <TableCell align="right" sx={{ width: 48 }}>
            <Box component="span" sx={visuallyHidden}>
              {t("table.actionsColumn")}
            </Box>
          </TableCell>
        )}
      </TableRow>
    </TableHead>
  );
}
