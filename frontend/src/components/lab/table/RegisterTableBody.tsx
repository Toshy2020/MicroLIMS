import { Fragment, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { Skeleton, TableBody, TableCell, TableRow, useTheme } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import type { StatusTone } from "../../../theme/statusTokens";
import { EmptyState } from "../EmptyState";
import { SKELETON_ROWS, sxList, type RegisterColumn } from "./registerTypes";

export interface RegisterTableBodyProps<T> {
  loading?: boolean;
  rowsLength: number;
  paged: T[];
  getRowId: (row: T) => string | number;
  displayedColumns: RegisterColumn<T>[];
  showSelection: boolean;
  hasLeadingCell: boolean;
  hasTrailingCell: boolean;
  hasRowActions: boolean;
  colSpan: number;
  empty: { title: string; description?: string; action?: ReactNode };
  rowTone?: (row: T) => StatusTone | undefined;
  rowSx?: (row: T) => SxProps<Theme> | undefined;
  renderExpanded?: (row: T) => ReactNode;
  expandedIds?: ReadonlySet<string | number>;
  onRowClick?: (row: T, event?: SyntheticEvent<HTMLElement>) => void;
  onRowKey: (e: KeyboardEvent<HTMLTableRowElement>, row: T) => void;
  renderRowCells: (row: T, rowId: string | number, isExpanded: boolean) => ReactNode;
}

export function RegisterTableBody<T>({
  loading,
  rowsLength,
  paged,
  getRowId,
  displayedColumns,
  showSelection,
  hasLeadingCell,
  hasTrailingCell,
  hasRowActions,
  colSpan,
  empty,
  rowTone,
  rowSx,
  renderExpanded,
  expandedIds,
  onRowClick,
  onRowKey,
  renderRowCells,
}: RegisterTableBodyProps<T>) {
  const theme = useTheme();

  return (
    <TableBody>
      {loading ? (
        Array.from({ length: SKELETON_ROWS }).map((_, r) => (
          <TableRow key={`sk-${r}`}>
            {showSelection && <TableCell padding="checkbox" />}
            {hasLeadingCell && <TableCell />}
            {displayedColumns.map((col, c) => (
              <TableCell
                key={String(col.key)}
                align={col.align ?? (col.numeric ? "right" : "left")}
                sx={{ py: 1.5 }}
              >
                <Skeleton
                  variant="text"
                  width={c === 0 ? "75%" : "50%"}
                  height={20}
                  sx={{ marginInlineStart: col.numeric ? "auto" : 0 }}
                />
              </TableCell>
            ))}
            {hasTrailingCell && <TableCell />}
            {hasRowActions && <TableCell />}
          </TableRow>
        ))
      ) : rowsLength === 0 ? (
        <TableRow>
          <TableCell colSpan={colSpan} sx={{ borderBottom: 0 }}>
            <EmptyState title={empty.title} description={empty.description} action={empty.action} />
          </TableCell>
        </TableRow>
      ) : (
        paged.map((row) => {
          const tone = rowTone?.(row);
          const toneTokens = tone ? theme.custom.status[tone] : undefined;
          const rowId = getRowId(row);
          const isExpanded = Boolean(renderExpanded && expandedIds?.has(rowId));
          return (
            <Fragment key={rowId}>
              <TableRow
                hover={!!onRowClick}
                onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
                onKeyDown={onRowClick ? (e) => onRowKey(e, row) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                sx={[
                  {
                    ...(onRowClick
                      ? {
                          cursor: "pointer",
                          "&:focus-visible": {
                            outline: "2px solid",
                            outlineColor: "primary.main",
                            outlineOffset: -2,
                          },
                        }
                      : null),
                    ...(toneTokens
                      ? {
                          bgcolor: toneTokens.bg,
                          "& > td:first-of-type": {
                            borderInlineStart: `3px solid ${toneTokens.border}`,
                          },
                          "&.MuiTableRow-hover:hover": { filter: "brightness(0.97)" },
                        }
                      : null),
                  },
                  ...sxList(rowSx?.(row)),
                ]}
              >
                {renderRowCells(row, rowId, isExpanded)}
              </TableRow>
              {isExpanded && renderExpanded && (
                <TableRow>
                  <TableCell colSpan={colSpan} sx={{ py: 1.5, px: 2, bgcolor: "action.hover" }}>
                    {renderExpanded(row)}
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })
      )}
    </TableBody>
  );
}
