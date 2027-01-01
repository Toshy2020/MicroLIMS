import type { ReactNode, SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { Box, MenuItem, Select, Skeleton, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import type { StatusTone } from "../../../theme/statusTokens";
import { EmptyState } from "../EmptyState";
import { RegisterPaginationFooter } from "./RegisterPaginationFooter";
import { RegisterPhoneCard } from "./RegisterPhoneCard";
import { RowActionsMenu } from "./RowActionsMenu";
import type {
  OpenRowMenuHandler,
  RegisterColumn,
  RegisterRowAction,
  RegisterSort,
  RowActionsMenuState,
} from "./registerTypes";
import type { RowSelection } from "./useRowSelection";

export interface RegisterPhoneViewProps<T> {
  phoneSortContainer?: HTMLElement | null;
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  sortableColumns: RegisterColumn<T>[];
  rowsLength: number;
  sort: RegisterSort | null;
  onSetSort: (next: RegisterSort | null) => void;
  loading?: boolean;
  empty: { title: string; description?: string; action?: ReactNode };
  paged: T[];
  displayedColumns: RegisterColumn<T>[];
  getRowId: (row: T) => string | number;
  rowTone?: (row: T) => StatusTone | undefined;
  rowActions?: (row: T) => RegisterRowAction[];
  rowActionsLabel?: (row: T) => string;
  onRowClick?: (row: T, event?: SyntheticEvent<HTMLElement>) => void;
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
  showPagination: boolean;
  paginationCount: number;
  page: number;
  rowsPerPage: number;
  hasServerPaged: boolean;
  serverPageSizeOptions?: number[];
  onPageChange: (nextZeroBasedPage: number) => void;
  onRowsPerPageChange: (nextSize: number) => void;
  menu: RowActionsMenuState<T> | null;
  label?: string;
  menuId: string;
  menuActions: RegisterRowAction[];
  onCloseMenu: () => void;
}

export function RegisterPhoneView<T>({
  showSelection,
  selection,
  sortableColumns,
  rowsLength,
  sort,
  onSetSort,
  loading,
  empty,
  paged,
  displayedColumns,
  getRowId,
  rowTone,
  rowActions,
  rowActionsLabel,
  onRowClick,
  isSelectable,
  selectionLabels,
  leadingCell,
  trailingCell,
  renderPhoneDetails,
  renderPhoneCard,
  onOpenMenu,
  showPagination,
  paginationCount,
  page,
  rowsPerPage,
  hasServerPaged,
  serverPageSizeOptions,
  onPageChange,
  onRowsPerPageChange,
  menu,
  label,
  menuId,
  menuActions,
  onCloseMenu,
  phoneSortContainer,
}: RegisterPhoneViewProps<T>) {
  const { t } = useTranslation();
  const [titleCol, ...detailCols] = displayedColumns;
  const sortBy = sortableColumns.length > 0 && rowsLength > 1 && (
        <Box
          sx={{
            px: 1.5,
            py: 1,
            ...(phoneSortContainer === undefined ? { borderBottom: "1px solid", borderColor: "divider" } : { px: 0 }),
            display: "flex",
            alignItems: "center",
            gap: 1,
          }}
        >
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {t("table.sortBy")}
          </Typography>
          <Select
            size="small"
            value={sort ? `${sort.key}:${sort.direction}` : ""}
            displayEmpty
            onChange={(e) => {
              const v = String(e.target.value);
              if (!v) {
                onSetSort(null);
                return;
              }
              const [key, direction] = v.split(":");
              onSetSort({ key, direction: direction as "asc" | "desc" });
            }}
            inputProps={{ "aria-label": t("table.sortRecordsBy") }}
            sx={{ flex: 1, fontSize: 14 }}
          >
            <MenuItem value="">{t("table.defaultOrder")}</MenuItem>
            {sortableColumns.flatMap((c) => [
              <MenuItem key={`${String(c.key)}:asc`} value={`${String(c.key)}:asc`}>
                {t("table.sortAscending", { column: c.label })}
              </MenuItem>,
              <MenuItem key={`${String(c.key)}:desc`} value={`${String(c.key)}:desc`}>
                {t("table.sortDescending", { column: c.label })}
              </MenuItem>,
            ])}
          </Select>
        </Box>
  );

  return (
    <>
      {phoneSortContainer === undefined ? sortBy : phoneSortContainer && createPortal(sortBy, phoneSortContainer)}
      {loading ? (
        <Stack divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Box key={i} sx={{ p: 1.5 }}>
              <Skeleton variant="text" width="60%" height={24} />
              <Skeleton variant="text" width="90%" />
              <Skeleton variant="text" width="80%" />
            </Box>
          ))}
        </Stack>
      ) : rowsLength === 0 ? (
        <EmptyState title={empty.title} description={empty.description} action={empty.action} />
      ) : (
        <Box component="ul" aria-label={label} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {paged.map((row) => (
            <RegisterPhoneCard
              key={getRowId(row)}
              row={row}
              rowId={getRowId(row)}
              titleCol={titleCol}
              detailCols={detailCols}
              rowTone={rowTone}
              rowActions={rowActions}
              rowActionsLabel={rowActionsLabel}
              onRowClick={onRowClick}
              showSelection={showSelection}
              selection={selection}
              isSelectable={isSelectable}
              selectionLabels={selectionLabels}
              leadingCell={leadingCell}
              trailingCell={trailingCell}
              renderPhoneDetails={renderPhoneDetails}
              renderPhoneCard={renderPhoneCard}
              onOpenMenu={onOpenMenu}
            />
          ))}
        </Box>
      )}
      {showPagination && (
        <RegisterPaginationFooter
          count={paginationCount}
          page={page}
          rowsPerPage={rowsPerPage}
          isPhone
          hasServerPaged={hasServerPaged}
          serverPageSizeOptions={serverPageSizeOptions}
          onPageChange={onPageChange}
          onRowsPerPageChange={onRowsPerPageChange}
        />
      )}
      <RowActionsMenu menu={menu} menuId={menuId} actions={menuActions} onClose={onCloseMenu} />
    </>
  );
}
