import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { Paper, useMediaQuery, useTheme } from "@mui/material";
import { useTranslation } from "../../i18n";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useBenchMode } from "../../theme/BenchModeContext";
import {
  computePageSelectionState,
  computeRegisterLayoutMetrics,
  computeRegisterPagingState,
  getSelectablePagedIds,
  isRegisterColumnSortable,
  selectDisplayedColumns,
  slicePagedRows,
  sortRegisterRows,
} from "./table/registerDerived";
import { RegisterDesktopView } from "./table/RegisterDesktopView";
import { RegisterPhoneView } from "./table/RegisterPhoneView";
import { RegisterRowCells } from "./table/RegisterTableCells";
import { RegisterToolbarSection } from "./table/RegisterToolbarSection";
import { useRegisterBulkActions } from "./table/registerToolbar";
import type {
  RegisterColumn,
  RegisterRowAction,
  RegisterTableProps,
  RowActionsMenuState,
} from "./table/registerTypes";
import { useRegisterPersistence } from "./table/useRegisterPersistence";
import { useTableState } from "./table/useTableState";

export type { RegisterColumn, RegisterRowAction };

export function RegisterTable<T>(props: RegisterTableProps<T>) {
  if (props.tableKey && !props.tableState) {
    return <ManagedRegisterTable {...props} tableKey={props.tableKey} />;
  }
  return <RegisterTableInner {...props} />;
}

function ManagedRegisterTable<T>({
  tableKey,
  ...rest
}: RegisterTableProps<T> & { tableKey: string }) {
  const tableState = useTableState(tableKey, undefined, { requiredColumns: rest.requiredColumns });
  return <RegisterTableInner {...rest} tableKey={tableKey} tableState={tableState} />;
}

function RegisterTableInner<T>(props: RegisterTableProps<T>) {
  const { columns, rows, getRowId, onRowClick, rowActions, rowActionsLabel, onRowActionsOpen, loading, empty } = props;
  const { pageSize = 25, dense = true, defaultSort, rowTone, tableKey, tableState, toolbar } = props;
  const { selection, isSelectable, bulkActions, totalMatching, loadAllMatching } = props;
  const { renderExpanded, expandedIds, onToggleExpand, isExpandable, expandLabel } = props;
  const { renderPhoneDetails, renderPhoneCard, scrollableRegionLabel, rowSx, selectionLabels, pageSelectionIds } = props;
  const { exportLabel, serverPaged, leadingCell, trailingCell, alwaysSelectable, label } = props;

  const theme = useTheme();
  const { t } = useTranslation();
  const auth = useOptionalAuth();
  const { benchMode } = useBenchMode();
  const isBench = benchMode || Boolean(theme.custom?.bench);
  // Phones get one card per record instead of a table whose columns would be
  // cut off or need sideways scrolling to read a single record.
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<RowActionsMenuState<T> | null>(null);
  const menuId = useId();
  const menuRow = menu?.row ?? null;
  const onRowActionsOpenRef = useRef(onRowActionsOpen);
  onRowActionsOpenRef.current = onRowActionsOpen;
  useEffect(() => {
    onRowActionsOpenRef.current?.(menuRow);
  }, [menuRow]);

  const { localSort, localPage, localRowsPerPage, setSort, toggleSort, handlePageChange, handleRowsPerPageChange } =
    useRegisterPersistence({ rowsLength: rows.length, pageSize, defaultSort, tableState, serverPaged });

  const serverSortableSet = useMemo(
    () => (serverPaged?.sortableColumns ? new Set(serverPaged.sortableColumns) : null),
    [serverPaged?.sortableColumns]
  );
  const serverSortEnabled = Boolean(serverPaged?.onSortChange && serverSortableSet);
  const { sort, page, isAllPageSize, rowsPerPage } = computeRegisterPagingState({
    rowsLength: rows.length,
    isPhone,
    tableState,
    serverPaged,
    localSort,
    localPage,
    localRowsPerPage,
  });

  const displayedColumns = useMemo(() => selectDisplayedColumns(columns, tableState), [columns, tableState]);
  const sorted = useMemo(() => sortRegisterRows(rows, columns, sort, serverPaged), [rows, columns, sort, serverPaged]);
  const paged = slicePagedRows(sorted, page, rowsPerPage, serverPaged, isAllPageSize);
  const expandable = Boolean(renderExpanded);

  const { allBulkActions, showSelection, effectiveTotalMatching } = useRegisterBulkActions({
    bulkActions,
    tableKey,
    selection,
    totalMatching,
    rows,
    loadAllMatching,
    getRowId,
    displayedColumns,
    tableState,
    exportLabel,
    alwaysSelectable,
    authPermissions: auth?.permissions,
    t,
  });

  const selectablePagedIds = useMemo(
    () => getSelectablePagedIds(paged, getRowId, isSelectable, pageSelectionIds),
    [paged, isSelectable, getRowId, pageSelectionIds]
  );
  const { allPageSelected, somePageSelected } = computePageSelectionState(
    selectablePagedIds,
    selection,
    showSelection
  );
  const { showPagination, paginationCount, virtualised, boundedBody, colSpan, tableSize, cellPy } =
    computeRegisterLayoutMetrics({
      rowsLength: rows.length,
      pagedLength: paged.length,
      displayedColumnCount: displayedColumns.length,
      loading,
      dense,
      isBench,
      isPhone,
      tableState,
      serverPaged,
      hasRowActions: Boolean(rowActions),
      hasLeadingCell: Boolean(leadingCell),
      hasTrailingCell: Boolean(trailingCell),
      showSelection,
      expandable,
    });

  const handleRowKey = (e: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (!onRowClick || e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onRowClick(row);
    }
  };

  const openMenu = (e: MouseEvent<HTMLElement>, row: T) => {
    e.stopPropagation();
    setMenu({ anchor: e.currentTarget, row });
  };
  const closeMenu = () => setMenu(null);
  const menuActions = menu && rowActions ? rowActions(menu.row) : [];
  const isColumnSortable = (col: RegisterColumn<T>): boolean =>
    isRegisterColumnSortable(col, serverPaged, serverSortEnabled, serverSortableSet);

  const sharedProps = {
    showSelection, selection, loading, empty, paged,
    displayedColumns, getRowId, rowTone, rowActions, rowActionsLabel, onRowClick, selectionLabels, leadingCell, trailingCell,
    onOpenMenu: openMenu, showPagination, paginationCount, page, rowsPerPage,
    hasServerPaged: Boolean(serverPaged), serverPageSizeOptions: serverPaged?.pageSizeOptions,
    onPageChange: handlePageChange, onRowsPerPageChange: handleRowsPerPageChange, label,
    menu, menuId, menuActions, onCloseMenu: closeMenu,
  };

  // The frame and toolbar stay mounted when the window crosses the phone width, so a menu, a
  // half-typed search or a running bulk action keeps its state.
  return (
    <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, overflow: "hidden" }}>
      <RegisterToolbarSection
        toolbar={toolbar}
        showSelection={showSelection}
        selection={selection}
        actions={allBulkActions}
        totalMatching={effectiveTotalMatching}
      />
      {isPhone ? (
        <RegisterPhoneView
          {...sharedProps}
          sortableColumns={displayedColumns.filter(isColumnSortable)}
          rowsLength={rows.length}
          sort={sort}
          onSetSort={setSort}
          isSelectable={isSelectable}
          renderPhoneDetails={renderPhoneDetails}
          renderPhoneCard={renderPhoneCard}
          phoneSortContainer={props.phoneSortContainer}
        />
      ) : (
        <RegisterDesktopView
          {...sharedProps}
          scrollElement={scrollElement}
          setScrollElement={setScrollElement}
          scrollableRegionLabel={scrollableRegionLabel}
          boundedBody={boundedBody}
          tableSize={tableSize}
          virtualised={virtualised}
          rowsLength={rows.length}
          expandable={expandable}
          selectablePagedIds={selectablePagedIds}
          allPageSelected={allPageSelected}
          somePageSelected={somePageSelected}
          hasRowActions={Boolean(rowActions)}
          sort={sort}
          isColumnSortable={isColumnSortable}
          onToggleSort={(key) => toggleSort(sort, key)}
          colSpan={colSpan}
          rowSx={rowSx}
          renderExpanded={renderExpanded}
          expandedIds={expandedIds}
          onRowKey={handleRowKey}
          renderRowCells={(row, rowId, isExpanded) => (
            <RegisterRowCells
              row={row} rowId={rowId} isExpanded={isExpanded} expandable={expandable}
              isExpandable={isExpandable} expandLabel={expandLabel} onToggleExpand={onToggleExpand}
              showSelection={showSelection} selection={selection} isSelectable={isSelectable}
              selectionLabels={selectionLabels} leadingCell={leadingCell} displayedColumns={displayedColumns}
              trailingCell={trailingCell} rowActions={rowActions} rowActionsLabel={rowActionsLabel} onOpenMenu={openMenu} cellPy={cellPy}
            />
          )}
          isAllPageSize={isAllPageSize}
        />
      )}
    </Paper>
  );
}
