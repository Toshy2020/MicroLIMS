import type { KeyboardEvent, ReactNode, SyntheticEvent } from "react";
import { Box, Checkbox, IconButton, useTheme } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useTranslation } from "../../../i18n";
import type { StatusTone } from "../../../theme/statusTokens";
import { renderCellText } from "./RegisterTableCells";
import type { OpenRowMenuHandler, RegisterColumn, RegisterRowAction } from "./registerTypes";
import type { RowSelection } from "./useRowSelection";

export interface RegisterPhoneCardProps<T> {
  row: T;
  rowId: string | number;
  titleCol?: RegisterColumn<T>;
  detailCols: RegisterColumn<T>[];
  rowTone?: (row: T) => StatusTone | undefined;
  rowActions?: (row: T) => RegisterRowAction[];
  rowActionsLabel?: (row: T) => string;
  onRowClick?: (row: T, event?: SyntheticEvent<HTMLElement>) => void;
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  isSelectable?: (row: T) => boolean;
  selectionLabels?: {
    row?(row: T): string;
    page?(count: number, allSelected: boolean): string;
  };
  leadingCell?: { label: string; render(row: T): ReactNode };
  trailingCell?: { label: string; render(row: T): ReactNode };
  renderPhoneDetails?: (row: T) => ReactNode;
  renderPhoneCard?: (row: T, menuButton: ReactNode) => ReactNode;
  onOpenMenu: OpenRowMenuHandler<T>;
}

export function RegisterPhoneCard<T>({
  row,
  rowId,
  titleCol,
  detailCols,
  rowTone,
  rowActions,
  rowActionsLabel,
  onRowClick,
  showSelection,
  selection,
  isSelectable,
  selectionLabels,
  leadingCell,
  trailingCell,
  renderPhoneDetails,
  renderPhoneCard,
  onOpenMenu,
}: RegisterPhoneCardProps<T>) {
  const theme = useTheme();
  const { t } = useTranslation();
  const tone = rowTone?.(row);
  const toneTokens = tone ? theme.custom.status[tone] : undefined;
  const actions = rowActions ? rowActions(row) : [];
  const menuButton =
    actions.length > 0 ? (
      <IconButton
        size="small"
        aria-label={t("table.rowActions", { id: rowActionsLabel ? rowActionsLabel(row) : rowId })}
        onClick={(e) => onOpenMenu(e, row)}
        sx={{ mt: -0.5, marginInlineEnd: -0.5, minWidth: 44, minHeight: 44 }}
      >
        <MoreVertIcon fontSize="small" />
      </IconButton>
    ) : null;

  const listItemSx = {
    p: 1.5,
    borderBottom: "1px solid",
    borderColor: "divider",
    "&:last-of-type": { borderBottom: 0 },
    cursor: onRowClick ? "pointer" : undefined,
    bgcolor: toneTokens?.bg,
    borderInlineStart: toneTokens ? `3px solid ${toneTokens.border}` : undefined,
    "&:focus-visible": {
      outline: "2px solid",
      outlineColor: "primary.main",
      outlineOffset: -2,
    },
  };

  if (renderPhoneCard) {
    return (
      <Box
        component="li"
        onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
        onKeyDown={
          onRowClick
            ? (e: KeyboardEvent<HTMLLIElement>) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onRowClick(row);
                }
              }
            : undefined
        }
        tabIndex={onRowClick ? 0 : undefined}
        sx={listItemSx}
      >
        {renderPhoneCard(row, menuButton)}
      </Box>
    );
  }

  return (
    <Box
      component="li"
      onClick={onRowClick ? (e) => onRowClick(row, e) : undefined}
      onKeyDown={
        onRowClick
          ? (e: KeyboardEvent<HTMLLIElement>) => {
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                onRowClick(row);
              }
            }
          : undefined
      }
      tabIndex={onRowClick ? 0 : undefined}
      sx={listItemSx}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          gap: 1,
          mb: detailCols.length ? 0.75 : 0,
        }}
      >
        {showSelection &&
          selection &&
          (() => {
            const selectable = isSelectable ? isSelectable(row) : true;
            return (
              <Checkbox
                size="small"
                checked={selectable && selection.isSelected(rowId)}
                disabled={!selectable}
                onClick={(e) => e.stopPropagation()}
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
                sx={{ p: 0, marginInlineEnd: 0.5 }}
              />
            );
          })()}
        <Box sx={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 15, overflowWrap: "anywhere" }}>
          {titleCol ? renderCellText(row, titleCol) : null}
        </Box>
        {trailingCell && trailingCell.render(row)}
        {menuButton}
      </Box>
      <Box
        component="dl"
        sx={{
          m: 0,
          display: "grid",
          gridTemplateColumns: "minmax(96px, auto) 1fr",
          columnGap: 1.5,
          rowGap: 0.5,
          fontSize: 14,
        }}
      >
        {leadingCell && (
          <Box sx={{ display: "contents" }}>
            <Box component="dt" sx={{ color: "text.secondary", fontSize: 13 }}>
              {leadingCell.label}
            </Box>
            <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}>
              {leadingCell.render(row)}
            </Box>
          </Box>
        )}
        {detailCols.map((col) => (
          <Box key={String(col.key)} sx={{ display: "contents" }}>
            <Box component="dt" sx={{ color: "text.secondary", fontSize: 13 }}>
              {col.label}
            </Box>
            <Box
              component="dd"
              sx={{
                m: 0,
                minWidth: 0,
                overflowWrap: "anywhere",
                ...(col.numeric ? { fontVariantNumeric: "tabular-nums" } : null),
              }}
            >
              {renderCellText(row, col)}
            </Box>
          </Box>
        ))}
      </Box>
      {renderPhoneDetails && renderPhoneDetails(row)}
    </Box>
  );
}
