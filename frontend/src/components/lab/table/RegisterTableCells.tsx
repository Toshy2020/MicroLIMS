import { Checkbox, IconButton, TableCell } from "@mui/material";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import type { ReactNode } from "react";
import { Ltr } from "../../Ltr";
import { useTranslation } from "../../../i18n";
import type { OpenRowMenuHandler, RegisterColumn, RegisterRowAction } from "./registerTypes";
import type { RowSelection } from "./useRowSelection";

// A cell with no renderer shows the raw value; numbers and identifiers (the columns marked
// numeric or nowrap) keep their left-to-right order inside an Arabic row.
export function renderCellText<T>(row: T, col: RegisterColumn<T>): ReactNode {
  if (col.render) return col.render(row);
  const text = String((row as Record<string, unknown>)[String(col.key)] ?? "—");
  return col.numeric || col.nowrap ? <Ltr>{text}</Ltr> : text;
}

export interface RegisterRowCellsProps<T> {
  row: T;
  rowId: string | number;
  isExpanded: boolean;
  expandable: boolean;
  isExpandable?: (row: T) => boolean;
  expandLabel?: (row: T) => { expand: string; collapse: string };
  onToggleExpand?: (id: string | number) => void;
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  isSelectable?: (row: T) => boolean;
  selectionLabels?: {
    row?(row: T): string;
    page?(count: number, allSelected: boolean): string;
  };
  leadingCell?: { label: string; render(row: T): ReactNode };
  displayedColumns: RegisterColumn<T>[];
  trailingCell?: { label: string; render(row: T): ReactNode; align?: "left" };
  rowActions?: (row: T) => RegisterRowAction[];
  rowActionsLabel?: (row: T) => string;
  onOpenMenu: OpenRowMenuHandler<T>;
  cellPy: number;
}

// Cells of one desktop row; shared by the plain and the virtualised body.
export function RegisterRowCells<T>({
  row,
  rowId,
  isExpanded,
  expandable,
  isExpandable,
  expandLabel,
  onToggleExpand,
  showSelection,
  selection,
  isSelectable,
  selectionLabels,
  leadingCell,
  displayedColumns,
  trailingCell,
  rowActions,
  rowActionsLabel,
  onOpenMenu,
  cellPy,
}: RegisterRowCellsProps<T>) {
  const { t } = useTranslation();

  return (
    <>
      {expandable && (
        <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
          {(isExpandable ? isExpandable(row) : true) && (
            <IconButton
              size="small"
              aria-expanded={isExpanded}
              aria-label={
                expandLabel
                  ? isExpanded
                    ? expandLabel(row).collapse
                    : expandLabel(row).expand
                  : isExpanded
                    ? t("table.collapseRow", { id: rowId })
                    : t("table.expandRow", { id: rowId })
              }
              onClick={() => onToggleExpand?.(rowId)}
            >
              {isExpanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
            </IconButton>
          )}
        </TableCell>
      )}
      {showSelection &&
        selection &&
        (() => {
          const selectable = isSelectable ? isSelectable(row) : true;
          return (
            <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
              <Checkbox
                size="small"
                checked={selectable && selection.isSelected(rowId)}
                disabled={!selectable}
                onChange={() => {
                  if (selectable) selection.toggle(rowId);
                }}
                slotProps={{
                  input: {
                    "aria-label": selectionLabels?.row
                      ? selectionLabels.row(row)
                      : t("table.selectRow", { id: rowId }),
                  },
                }}
              />
            </TableCell>
          );
        })()}
      {leadingCell && <TableCell sx={{ py: cellPy }}>{leadingCell.render(row)}</TableCell>}
      {displayedColumns.map((col) => {
        const content = renderCellText(row, col);
        return (
          <TableCell
            key={String(col.key)}
            align={col.align ?? (col.numeric ? "right" : "left")}
            sx={{
              py: cellPy,
              ...(col.numeric ? { fontVariantNumeric: "tabular-nums" } : null),
              ...(col.nowrap ? { whiteSpace: "nowrap" } : null),
            }}
          >
            {content}
          </TableCell>
        );
      })}
      {trailingCell && (
        <TableCell align={trailingCell.align ?? "center"} sx={{ py: cellPy }}>
          {trailingCell.render(row)}
        </TableCell>
      )}
      {rowActions && (
        <TableCell align="right" sx={{ py: cellPy, px: 0.5 }}>
          {rowActions(row).length > 0 && (
            <IconButton
              size="small"
              aria-label={t("table.rowActions", { id: rowActionsLabel ? rowActionsLabel(row) : rowId })}
              onClick={(e) => onOpenMenu(e, row)}
            >
              <MoreVertIcon fontSize="small" />
            </IconButton>
          )}
        </TableCell>
      )}
    </>
  );
}
