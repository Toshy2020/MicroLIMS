import type { KeyboardEvent, ReactNode, SyntheticEvent } from "react";
import { Table, TableContainer } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import type { StatusTone } from "../../../theme/statusTokens";
import { RegisterPaginationFooter } from "./RegisterPaginationFooter";
import { RegisterTableBody } from "./RegisterTableBody";
import { RegisterTableHead } from "./RegisterTableHead";
import type { RegisterColumn, RegisterRowAction, RegisterSort, RowActionsMenuState } from "./registerTypes";
import { RowActionsMenu } from "./RowActionsMenu";
import type { RowSelection } from "./useRowSelection";
import { VirtualBody } from "./VirtualBody";

export interface RegisterDesktopViewProps<T> {
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  scrollElement: HTMLDivElement | null;
  setScrollElement: (el: HTMLDivElement | null) => void;
  scrollableRegionLabel?: string;
  label?: string;
  boundedBody: boolean;
  tableSize: "small" | "medium";
  virtualised: boolean;
  loading?: boolean;
  rowsLength: number;
  paged: T[];
  getRowId: (row: T) => string | number;
  displayedColumns: RegisterColumn<T>[];
  expandable: boolean;
  selectablePagedIds: Array<string | number>;
  allPageSelected: boolean;
  somePageSelected: boolean;
  selectionLabels?: {
    row?(row: T): string;
    page?(count: number, allSelected: boolean): string;
  };
  leadingCell?: { label: string; render(row: T): ReactNode };
  trailingCell?: { label: string; render(row: T): ReactNode };
  hasRowActions: boolean;
  sort: RegisterSort | null;
  isColumnSortable: (col: RegisterColumn<T>) => boolean;
  onToggleSort: (key: string) => void;
  colSpan: number;
  empty: { title: string; description?: string; action?: ReactNode };
  rowTone?: (row: T) => StatusTone | undefined;
  rowSx?: (row: T) => SxProps<Theme> | undefined;
  renderExpanded?: (row: T) => ReactNode;
  expandedIds?: ReadonlySet<string | number>;
  onRowClick?: (row: T, event?: SyntheticEvent<HTMLElement>) => void;
  onRowKey: (e: KeyboardEvent<HTMLTableRowElement>, row: T) => void;
  renderRowCells: (row: T, rowId: string | number, isExpanded: boolean) => ReactNode;
  showPagination: boolean;
  paginationCount: number;
  page: number;
  rowsPerPage: number;
  isAllPageSize: boolean;
  hasServerPaged: boolean;
  serverPageSizeOptions?: number[];
  onPageChange: (nextZeroBasedPage: number) => void;
  onRowsPerPageChange: (nextSize: number) => void;
  menu: RowActionsMenuState<T> | null;
  menuId: string;
  menuActions: RegisterRowAction[];
  onCloseMenu: () => void;
}

export function RegisterDesktopView<T>(props: RegisterDesktopViewProps<T>) {
  return (
    <>
      {/* stickyHeader needs a bounded scroll region to stick within; only long
          pages get one (see STICKY_HEADER_MIN_ROWS). */}
      <TableContainer
        ref={props.setScrollElement}
        tabIndex={props.scrollableRegionLabel ? 0 : undefined}
        role={props.scrollableRegionLabel ? "region" : undefined}
        aria-label={props.scrollableRegionLabel}
        sx={props.boundedBody ? { maxHeight: "calc(100vh - 240px)", minHeight: 320 } : undefined}
      >
        <Table
          aria-label={props.label}
          size={props.tableSize}
          stickyHeader
          aria-rowcount={props.virtualised ? props.paged.length + 1 : undefined}
          // The selection column takes about 50px. Narrower cell padding gives that width back so the
          // last columns (actions, row menu) are not pushed past the container edge at laptop widths.
          sx={
            props.showSelection
              ? { "& .MuiTableCell-root:not(.MuiTableCell-paddingCheckbox)": { px: 1 } }
              : undefined
          }
        >
          <RegisterTableHead
            displayedColumns={props.displayedColumns}
            virtualised={props.virtualised}
            expandable={props.expandable}
            showSelection={props.showSelection}
            selection={props.selection}
            selectablePagedIds={props.selectablePagedIds}
            allPageSelected={props.allPageSelected}
            somePageSelected={props.somePageSelected}
            selectionLabels={props.selectionLabels}
            leadingCell={props.leadingCell}
            trailingCell={props.trailingCell}
            hasRowActions={props.hasRowActions}
            sort={props.sort}
            isColumnSortable={props.isColumnSortable}
            onToggleSort={props.onToggleSort}
          />
          {!props.virtualised && (
            <RegisterTableBody
              loading={props.loading}
              rowsLength={props.rowsLength}
              paged={props.paged}
              getRowId={props.getRowId}
              displayedColumns={props.displayedColumns}
              showSelection={props.showSelection}
              hasLeadingCell={Boolean(props.leadingCell)}
              hasTrailingCell={Boolean(props.trailingCell)}
              hasRowActions={props.hasRowActions}
              colSpan={props.colSpan}
              empty={props.empty}
              rowTone={props.rowTone}
              rowSx={props.rowSx}
              renderExpanded={props.renderExpanded}
              expandedIds={props.expandedIds}
              onRowClick={props.onRowClick}
              onRowKey={props.onRowKey}
              renderRowCells={props.renderRowCells}
            />
          )}
          {props.virtualised && !props.loading && props.rowsLength > 0 && (
            <VirtualBody
              rows={props.paged}
              getRowId={props.getRowId}
              scrollElement={props.scrollElement}
              colSpan={props.colSpan}
              expandedIds={props.expandedIds}
              renderExpanded={props.renderExpanded}
              renderRowCells={props.renderRowCells}
              onRowClick={props.onRowClick}
              rowTone={props.rowTone}
              rowSx={props.rowSx}
            />
          )}
        </Table>
      </TableContainer>
      {props.showPagination && (
        <RegisterPaginationFooter
          count={props.paginationCount}
          page={props.page}
          rowsPerPage={props.rowsPerPage}
          isAllPageSize={props.isAllPageSize}
          isPhone={false}
          hasServerPaged={props.hasServerPaged}
          serverPageSizeOptions={props.serverPageSizeOptions}
          onPageChange={props.onPageChange}
          onRowsPerPageChange={props.onRowsPerPageChange}
        />
      )}
      <RowActionsMenu
        menu={props.menu}
        menuId={props.menuId}
        actions={props.menuActions}
        onClose={props.onCloseMenu}
      />
    </>
  );
}
